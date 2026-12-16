const crypto = require('node:crypto');
const Tenant = require('../models/Tenant.model');
const Table = require('../models/Table.model');
const TableSession = require('../models/TableSession.model');
const BusinessSettings = require('../models/BusinessSettings.model');
const Reservation = require('../models/Reservation.model');
const ReservationHold = require('../models/ReservationHold.model');
const WaitlistEntry = require('../models/WaitlistEntry.model');
const Counter = require('../models/Counter.model');
const { transaction, fail } = require('../utils/transaction');
const { businessDateInTz, dayBoundsInTz } = require('../utils/timezone');
const { normalizePhone } = require('../utils/phone');
const { logAction } = require('../utils/auditLog');

const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const ACTIVE_RESERVATION = ['confirmed', 'arrived'];

function accessToken() {
  return crypto.randomBytes(24).toString('hex');
}

async function loadContext(tenantId) {
  const [tenant, settings, tables] = await Promise.all([
    Tenant.findById(tenantId).lean(),
    BusinessSettings.findOne({ tenantId }),
    Table.find({ tenantId, isActive: true }).sort({ capacity: 1, number: 1 }),
  ]);
  if (!tenant) fail(404, 'Restaurant not found');
  return {
    tenant,
    settings: settings || new BusinessSettings({ tenantId }),
    tables,
    timeZone: tenant.timezone || 'Asia/Kolkata',
    duration: settings?.bookingDurationMinutes || 90,
    slotMinutes: settings?.reservationSlotMinutes || 30,
  };
}

function localParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]));
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    weekday: weekdayMap[parts.weekday],
    hour: Number(parts.hour === '24' ? 0 : parts.hour),
    minute: Number(parts.minute),
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

function parseLocalDateTime(dateStr, timeStr, timeZone) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  // Probe UTC noon then adjust to local midnight offset
  const { start } = dayBoundsInTz(dateStr, timeZone);
  return new Date(start.getTime() + ((hh * 60) + mm) * 60000);
}

function withinOperatingHours(startsAt, durationMinutes, settings, timeZone) {
  const start = localParts(startsAt, timeZone);
  const endsAt = new Date(startsAt.getTime() + durationMinutes * 60000);
  const end = localParts(endsAt, timeZone);
  const dayKey = DAY_KEYS[start.weekday];
  const schedule = settings.operatingHours?.[dayKey] || { isOpen: true, openTime: '09:00', closeTime: '22:00' };
  if (schedule.isOpen === false) return false;
  const [openH, openM] = String(schedule.openTime || '09:00').split(':').map(Number);
  const [closeH, closeM] = String(schedule.closeTime || '22:00').split(':').map(Number);
  const openMin = openH * 60 + openM;
  const closeMin = closeH * 60 + closeM;
  const startMin = start.hour * 60 + start.minute;
  const endMin = end.dateStr === start.dateStr
    ? end.hour * 60 + end.minute
    : end.hour * 60 + end.minute + 24 * 60;
  if (startMin < openMin) return false;
  if (endMin > closeMin && end.dateStr === start.dateStr) return false;
  // Cross-midnight close not supported in simple schedule — end must stay same calendar day
  if (end.dateStr !== start.dateStr) return false;
  const holidays = (settings.holidays || []).map((h) => businessDateInTz(new Date(h), timeZone));
  if (holidays.includes(start.dateStr)) return false;
  return true;
}

function slotStarts(startsAt, endsAt, slotMinutes) {
  const slots = [];
  const step = slotMinutes * 60000;
  const startMs = Math.floor(startsAt.getTime() / step) * step;
  for (let t = startMs; t < endsAt.getTime(); t += step) {
    slots.push(new Date(t));
  }
  return slots;
}

async function freeTablesForWindow(tenantId, tables, partySize, startsAt, endsAt, { excludeReservationId } = {}) {
  const candidates = tables.filter((t) => t.capacity >= partySize);
  if (!candidates.length) return [];
  const overlapping = await Reservation.find({
    tenantId,
    status: { $in: ACTIVE_RESERVATION },
    startsAt: { $lt: endsAt },
    endsAt: { $gt: startsAt },
    ...(excludeReservationId ? { _id: { $ne: excludeReservationId } } : {}),
  }).lean();
  const held = new Set(overlapping.filter((r) => r.tableId).map((r) => String(r.tableId)));
  return candidates.filter((t) => !held.has(String(t._id)));
}

async function createHolds(tenantId, tableId, reservationId, startsAt, endsAt, slotMinutes) {
  // Conflict with a simultaneous table retirement before committing a booking.
  const locked = await Table.updateOne({ _id:tableId, tenantId, isActive:true }, { $inc:{ __v:1 } });
  if (!locked.matchedCount) fail(409, 'Table no longer available');
  const slots = slotStarts(startsAt, endsAt, Math.min(slotMinutes, 15));
  try {
    await ReservationHold.insertMany(
      slots.map((slotStart) => ({ tenantId, tableId, slotStart, reservationId })),
      { ordered: true }
    );
  } catch (err) {
    if (err.code === 11000) fail(409, 'That time is no longer available');
    throw err;
  }
}

async function clearHolds(reservationId) {
  await ReservationHold.deleteMany({ reservationId });
}

async function nextReference(tenantId) {
  const counter = await Counter.findOneAndUpdate(
    { _id: `reservations:${tenantId}` },
    { $inc: { sequence: 1 } },
    { new: true, upsert: true }
  );
  return `R-${String(counter.sequence).padStart(4, '0')}`;
}

function publicReservation(doc, { includeToken = false } = {}) {
  if (!doc) return null;
  const row = doc.toObject ? doc.toObject() : { ...doc };
  const out = {
    id: row._id,
    reference: row.reference,
    guestName: row.guestName,
    guestPhone: row.guestPhone,
    partySize: row.partySize,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    status: row.status,
    tableId: row.tableId,
    sessionId: row.sessionId,
    source: row.source,
    notes: row.notes,
    seatedAt: row.seatedAt,
    createdAt: row.createdAt,
  };
  if (includeToken) out.guestAccessToken = row.guestAccessToken;
  return out;
}

async function availability(tenantId, { date, partySize, timeZone: tzOverride } = {}) {
  const ctx = await loadContext(tenantId);
  if (ctx.settings.enableReservations === false) fail(403, 'Reservations are not enabled');
  const size = Number(partySize) || 2;
  if (size < 1 || size > 50) fail(422, 'Party size must be between 1 and 50');
  const dateStr = date || businessDateInTz(new Date(), ctx.timeZone);
  const timeZone = tzOverride || ctx.timeZone;
  const localProbe = parseLocalDateTime(dateStr, '12:00', timeZone);
  const localDay = DAY_KEYS[localParts(localProbe, timeZone).weekday];
  const schedule = ctx.settings.operatingHours?.[localDay] || { isOpen: true, openTime: '09:00', closeTime: '22:00' };
  if (schedule.isOpen === false) {
    return { date: dateStr, timeZone, slots: [], bookingDurationMinutes: ctx.duration, message: ctx.settings.closedMessage };
  }
  const [openH, openM] = String(schedule.openTime || '09:00').split(':').map(Number);
  const [closeH, closeM] = String(schedule.closeTime || '22:00').split(':').map(Number);
  const openMin = openH * 60 + openM;
  const closeMin = closeH * 60 + closeM;
  const slots = [];
  const now = Date.now();
  for (let minutes = openMin; minutes + ctx.duration <= closeMin; minutes += ctx.slotMinutes) {
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    const startsAt = parseLocalDateTime(dateStr, `${hh}:${mm}`, timeZone);
    if (startsAt.getTime() < now + 15 * 60000) continue;
    const endsAt = new Date(startsAt.getTime() + ctx.duration * 60000);
    const free = await freeTablesForWindow(tenantId, ctx.tables, size, startsAt, endsAt);
    slots.push({
      time: `${hh}:${mm}`,
      startsAt,
      endsAt,
      available: free.length > 0,
      tablesAvailable: free.length,
    });
  }
  return {
    date: dateStr,
    timeZone,
    partySize: size,
    bookingDurationMinutes: ctx.duration,
    slotMinutes: ctx.slotMinutes,
    slots,
  };
}

async function createReservation(tenantId, payload, { actor = null, source = 'guest' } = {}) {
  const ctx = await loadContext(tenantId);
  if (ctx.settings.enableReservations === false) fail(403, 'Reservations are not enabled');
  const guestName = String(payload.guestName || '').trim();
  const guestPhone = normalizePhone(payload.guestPhone);
  const partySize = Number(payload.partySize);
  if (!guestName) fail(422, 'Guest name is required');
  if (!guestPhone || guestPhone.length < 8) fail(422, 'A valid contact number is required');
  if (!(partySize >= 1 && partySize <= 50)) fail(422, 'Party size must be between 1 and 50');

  let startsAt;
  if (payload.startsAt) startsAt = new Date(payload.startsAt);
  else if (payload.date && payload.time) startsAt = parseLocalDateTime(payload.date, payload.time, ctx.timeZone);
  else fail(422, 'Date and time are required');
  if (Number.isNaN(startsAt.getTime())) fail(422, 'Invalid reservation time');
  if (startsAt.getTime() < Date.now() - 60000) fail(422, 'Choose a future time');

  const endsAt = new Date(startsAt.getTime() + ctx.duration * 60000);
  if (!withinOperatingHours(startsAt, ctx.duration, ctx.settings, ctx.timeZone)) {
    fail(422, 'Outside opening hours');
  }

  try {
    return await transaction(async () => {
      const free = await freeTablesForWindow(tenantId, ctx.tables, partySize, startsAt, endsAt);
      if (!free.length) fail(409, 'No table is available for that party size and time');
      const table = free[0];
      const reference = await nextReference(tenantId);
      const token = accessToken();
      const reservation = await Reservation.create({
        tenantId,
        reference,
        guestName,
        guestPhone,
        partySize,
        startsAt,
        endsAt,
        status: 'confirmed',
        tableId: table._id,
        source,
        notes: payload.notes || undefined,
        createdBy: actor || undefined,
        guestAccessToken: token,
      });
      await createHolds(tenantId, table._id, reservation._id, startsAt, endsAt, ctx.slotMinutes);
      if (actor) {
        await logAction({
          tenantId,
          userId: actor,
          action: 'reservation.create',
          resource: 'reservation',
          resourceId: reservation._id,
          newValues: { reference, startsAt, partySize, tableId: table._id },
        });
      }
      const lean = reservation.toObject();
      lean.guestAccessToken = token;
      return publicReservation(lean, { includeToken: true });
    });
  } catch (err) {
    if (err.code === 11000) fail(409, 'No table is available for that party size and time');
    throw err;
  }
}

async function rescheduleReservation(tenantId, reservationId, payload, actor) {
  const ctx = await loadContext(tenantId);
  const reservation = await Reservation.findOne({ _id: reservationId, tenantId });
  if (!reservation) fail(404, 'Reservation not found');
  if (!ACTIVE_RESERVATION.includes(reservation.status) && reservation.status !== 'arrived') {
    fail(409, 'Only confirmed or arrived reservations can be rescheduled');
  }

  let startsAt;
  if (payload.startsAt) startsAt = new Date(payload.startsAt);
  else if (payload.date && payload.time) startsAt = parseLocalDateTime(payload.date, payload.time, ctx.timeZone);
  else fail(422, 'Date and time are required');
  if (Number.isNaN(startsAt.getTime())) fail(422, 'Invalid reservation time');
  const endsAt = new Date(startsAt.getTime() + ctx.duration * 60000);
  if (!withinOperatingHours(startsAt, ctx.duration, ctx.settings, ctx.timeZone)) {
    fail(422, 'Outside opening hours');
  }

  const previous = {
    startsAt: reservation.startsAt,
    endsAt: reservation.endsAt,
    tableId: reservation.tableId,
  };

  try {
    return await transaction(async () => {
      const free = await freeTablesForWindow(
        tenantId,
        ctx.tables,
        reservation.partySize,
        startsAt,
        endsAt,
        { excludeReservationId: reservation._id }
      );
      if (!free.length) fail(409, 'New slot unavailable — original booking kept');

      await clearHolds(reservation._id);
      const table = free.find((t) => String(t._id) === String(previous.tableId)) || free[0];
      reservation.startsAt = startsAt;
      reservation.endsAt = endsAt;
      reservation.tableId = table._id;
      if (reservation.status === 'arrived') reservation.status = 'confirmed';
      await reservation.save();
      await createHolds(tenantId, table._id, reservation._id, startsAt, endsAt, ctx.slotMinutes);
      await logAction({
        tenantId,
        userId: actor,
        action: 'reservation.reschedule',
        resource: 'reservation',
        resourceId: reservation._id,
        oldValues: previous,
        newValues: { startsAt, endsAt, tableId: table._id },
      });
      return publicReservation(reservation);
    });
  } catch (err) {
    // Restore holds for original slot if we cleared then failed
    if (err.statusCode === 409 || err.code === 11000) {
      const still = await Reservation.findOne({ _id: reservationId, tenantId });
      if (still && ACTIVE_RESERVATION.includes(still.status)) {
        const hasHolds = await ReservationHold.countDocuments({ reservationId: still._id });
        if (!hasHolds && still.tableId) {
          try {
            await createHolds(tenantId, still.tableId, still._id, still.startsAt, still.endsAt, ctx.slotMinutes);
          } catch { /* best-effort restore */ }
        }
      }
      fail(409, 'New slot unavailable — original booking kept');
    }
    throw err;
  }
}

async function updateReservationStatus(tenantId, reservationId, status, actor) {
  const allowed = ['arrived', 'cancelled', 'no_show'];
  if (!allowed.includes(status)) fail(422, 'Unsupported status');
  return transaction(async () => {
    const reservation = await Reservation.findOne({ _id: reservationId, tenantId });
    if (!reservation) fail(404, 'Reservation not found');
    if (reservation.status === 'seated') fail(409, 'Party is already seated');
    if (reservation.status === 'cancelled' || reservation.status === 'no_show') {
      fail(409, `Reservation is already ${reservation.status}`);
    }
    reservation.status = status;
    if (status === 'arrived') reservation.seatedAt = undefined;
    if (status === 'cancelled') {
      reservation.cancelledAt = new Date();
      await clearHolds(reservation._id);
    }
    if (status === 'no_show') {
      reservation.noShowAt = new Date();
      await clearHolds(reservation._id);
    }
    await reservation.save();
    await logAction({
      tenantId,
      userId: actor,
      action: `reservation.${status}`,
      resource: 'reservation',
      resourceId: reservation._id,
    });
    return publicReservation(reservation);
  });
}

async function listReservations(tenantId, { date, status } = {}) {
  const ctx = await loadContext(tenantId);
  const filter = { tenantId };
  if (status) filter.status = status;
  if (date) {
    const { start, end } = dayBoundsInTz(date, ctx.timeZone);
    filter.startsAt = { $gte: start, $lt: end };
  } else {
    const today = businessDateInTz(new Date(), ctx.timeZone);
    const { start } = dayBoundsInTz(today, ctx.timeZone);
    filter.startsAt = { $gte: new Date(start.getTime() - 24 * 3600000) };
  }
  const rows = await Reservation.find(filter).sort({ startsAt: 1 }).lean();
  const tableMap = Object.fromEntries(ctx.tables.map((t) => [String(t._id), t]));
  return rows.map((r) => ({
    ...publicReservation(r),
    table: r.tableId ? { id: r.tableId, number: tableMap[String(r.tableId)]?.number, capacity: tableMap[String(r.tableId)]?.capacity } : null,
  }));
}

async function joinWaitlist(tenantId, payload, { actor = null, source = 'guest' } = {}) {
  const ctx = await loadContext(tenantId);
  if (ctx.settings.enableWaitlist === false) fail(403, 'Waitlist is not enabled');
  const guestName = String(payload.guestName || '').trim();
  const guestPhone = normalizePhone(payload.guestPhone || '');
  const partySize = Number(payload.partySize);
  if (!guestName) fail(422, 'Guest name is required');
  if (!(partySize >= 1 && partySize <= 50)) fail(422, 'Party size must be between 1 and 50');
  const token = accessToken();
  const entry = await WaitlistEntry.create({
    tenantId,
    guestName,
    guestPhone: guestPhone || undefined,
    partySize,
    source,
    notes: payload.notes || undefined,
    createdBy: actor || undefined,
    guestAccessToken: token,
  });
  const lean = entry.toObject();
  lean.guestAccessToken = token;
  return {
    id: lean._id,
    guestName: lean.guestName,
    guestPhone: lean.guestPhone,
    partySize: lean.partySize,
    joinedAt: lean.joinedAt,
    status: lean.status,
    source: lean.source,
    guestAccessToken: token,
  };
}

async function listWaitlist(tenantId, { status = 'waiting' } = {}) {
  const filter = { tenantId };
  if (status) filter.status = status;
  const rows = await WaitlistEntry.find(filter).sort({ joinedAt: 1 }).lean();
  const now = Date.now();
  return rows.map((r) => ({
    id: r._id,
    guestName: r.guestName,
    guestPhone: r.guestPhone,
    partySize: r.partySize,
    joinedAt: r.joinedAt,
    waitedMinutes: Math.max(0, Math.floor((now - new Date(r.joinedAt).getTime()) / 60000)),
    status: r.status,
    source: r.source,
    tableId: r.tableId,
    sessionId: r.sessionId,
    notes: r.notes,
  }));
}

async function cancelWaitlist(tenantId, entryId, actor) {
  const entry = await WaitlistEntry.findOne({ _id: entryId, tenantId });
  if (!entry) fail(404, 'Waitlist entry not found');
  if (entry.status === 'seated') fail(409, 'Party is already seated');
  if (entry.status !== 'waiting') fail(409, `Entry is already ${entry.status}`);
  entry.status = 'cancelled';
  await entry.save();
  if (actor) {
    await logAction({
      tenantId,
      userId: actor,
      action: 'waitlist.cancel',
      resource: 'waitlist',
      resourceId: entry._id,
    });
  }
  return { id: entry._id, status: entry.status };
}

/**
 * Seat a reservation or waitlist party onto a table in one action.
 * Idempotent: repeated clicks return the existing session (unique active-session index).
 */
async function seatParty(tenantId, { reservationId, waitlistId, tableId, actor }) {
  if (!reservationId && !waitlistId) fail(422, 'Provide a reservation or waitlist entry');
  if (!tableId) fail(422, 'Choose a table');

  const bill = require('./bill.service');
  const ctx = await loadContext(tenantId);

  const table = await Table.findOne({ _id: tableId, tenantId, isActive: true });
  if (!table) fail(404, 'Table not found');

  let reservation = null;
  let waitlist = null;
  let partySize = 1;
  let guestName;
  let guestPhone;

  if (reservationId) {
    reservation = await Reservation.findOne({ _id: reservationId, tenantId });
    if (!reservation) fail(404, 'Reservation not found');
      if (reservation.status === 'seated' && reservation.sessionId) {
        const existing = await TableSession.findOne({ _id: reservation.sessionId, tenantId });
        if (existing?.isActive) {
          return { session: existing, reservation: publicReservation(reservation), alreadySeated: true };
        }
      }
    if (!['confirmed', 'arrived'].includes(reservation.status)) {
      fail(409, `Cannot seat a ${reservation.status} reservation`);
    }
    partySize = reservation.partySize;
    guestName = reservation.guestName;
    guestPhone = reservation.guestPhone;
  }

  if (waitlistId) {
    waitlist = await WaitlistEntry.findOne({ _id: waitlistId, tenantId });
    if (!waitlist) fail(404, 'Waitlist entry not found');
      if (waitlist.status === 'seated' && waitlist.sessionId) {
        const existing = await TableSession.findOne({ _id: waitlist.sessionId, tenantId });
        if (existing?.isActive) {
          return { session: existing, waitlist: { id: waitlist._id, status: waitlist.status }, alreadySeated: true };
        }
      }
    if (waitlist.status !== 'waiting') fail(409, `Cannot seat a ${waitlist.status} waitlist entry`);
    partySize = waitlist.partySize;
    guestName = waitlist.guestName;
    guestPhone = waitlist.guestPhone;
  }

  if (table.capacity < partySize) {
    fail(409, `Table seats ${table.capacity}; party size is ${partySize}`);
  }

  const active = await TableSession.findOne({ tenantId, tableId, isActive: true });
  if (active) {
    if (reservation && String(active.reservationId) === String(reservation._id)) {
      return { session: active, reservation: publicReservation(reservation), alreadySeated: true };
    }
    if (waitlist && String(active.waitlistId) === String(waitlist._id)) {
      return { session: active, waitlist: { id: waitlist._id, status: 'seated' }, alreadySeated: true };
    }
    fail(409, 'Table already has an active session');
  }

  const horizon = new Date(Date.now() + ctx.duration * 60000);
  const conflict = await Reservation.findOne({
    tenantId,
    tableId,
    status: { $in: ACTIVE_RESERVATION },
    startsAt: { $lt: horizon },
    endsAt: { $gt: new Date() },
    ...(reservation ? { _id: { $ne: reservation._id } } : {}),
  });
  if (conflict) {
    fail(409, `Table is reserved for ${conflict.guestName} (${conflict.reference})`);
  }

  const session = await bill.ensureActiveSession(tenantId, tableId, { customerCount: partySize, actor });

  // Another concurrent seat may have won the table for a different party.
  if (session.reservationId && reservation && String(session.reservationId) !== String(reservation._id)) {
    fail(409, 'Table already has an active session');
  }
  if (session.waitlistId && waitlist && String(session.waitlistId) !== String(waitlist._id)) {
    fail(409, 'Table already has an active session');
  }
  if ((session.reservationId || session.waitlistId) && !reservation && !waitlist) {
    fail(409, 'Table already has an active session');
  }

  session.guestName = guestName;
  session.guestPhone = guestPhone;
  session.customerCount = partySize;

  if (reservation) {
    session.reservationId = reservation._id;
    const seated = await Reservation.findOneAndUpdate(
      { _id: reservation._id, tenantId, status: { $in: ['confirmed', 'arrived'] } },
      {
        $set: {
          status: 'seated',
          seatedAt: new Date(),
          sessionId: session._id,
          tableId: table._id,
        },
      },
      { new: true }
    );
    if (!seated) {
      const again = await Reservation.findOne({ _id: reservation._id, tenantId });
      if (again?.status === 'seated' && again.sessionId) {
        const existing = await TableSession.findOne({ _id: again.sessionId, tenantId });
        if (existing?.isActive) {
          return { session: existing, reservation: publicReservation(again), alreadySeated: true };
        }
      }
      fail(409, `Cannot seat a ${again?.status || 'unknown'} reservation`);
    }
    await clearHolds(reservation._id);
    reservation = seated;
  }

  if (waitlist) {
    session.waitlistId = waitlist._id;
    const seated = await WaitlistEntry.findOneAndUpdate(
      { _id: waitlist._id, tenantId, status: 'waiting' },
      {
        $set: {
          status: 'seated',
          seatedAt: new Date(),
          sessionId: session._id,
          tableId: table._id,
        },
      },
      { new: true }
    );
    if (!seated) {
      const again = await WaitlistEntry.findOne({ _id: waitlist._id, tenantId });
      if (again?.status === 'seated' && again.sessionId) {
        const existing = await TableSession.findOne({ _id: again.sessionId, tenantId });
        if (existing?.isActive) {
          return { session: existing, waitlist: { id: again._id, status: again.status }, alreadySeated: true };
        }
      }
      fail(409, `Cannot seat a ${again?.status || 'unknown'} waitlist entry`);
    }
    waitlist = seated;
  }

  await session.save();

  await logAction({
    tenantId,
    userId: actor,
    action: 'party.seat',
    resource: 'table_session',
    resourceId: session._id,
    newValues: {
      tableId,
      partySize,
      reservationId: reservation?._id,
      waitlistId: waitlist?._id,
    },
  });

  return {
    session,
    reservation: reservation ? publicReservation(reservation) : null,
    waitlist: waitlist ? { id: waitlist._id, status: waitlist.status, sessionId: waitlist.sessionId } : null,
    alreadySeated: false,
  };
}

module.exports = {
  availability,
  createReservation,
  rescheduleReservation,
  updateReservationStatus,
  listReservations,
  joinWaitlist,
  listWaitlist,
  cancelWaitlist,
  seatParty,
  publicReservation,
  parseLocalDateTime,
  withinOperatingHours,
  freeTablesForWindow,
  slotStarts,
};









































































