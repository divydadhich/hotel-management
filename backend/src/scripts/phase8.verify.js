/**
 * Isolated Phase 8 checks against the configured database.
 * Creates a temporary tenant + one 4-top, then tears down.
 *
 * Usage: node src/scripts/phase8.verify.js
 */
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

for (const file of fs.readdirSync(path.join(__dirname, '../models')).filter((x) => x.endsWith('.model.js'))) {
  require(path.join(__dirname, '../models', file));
}

const Tenant = require('../models/Tenant.model');
const Table = require('../models/Table.model');
const BusinessSettings = require('../models/BusinessSettings.model');
const Customer = require('../models/Customer.model');
const Reservation = require('../models/Reservation.model');
const ReservationHold = require('../models/ReservationHold.model');
const WaitlistEntry = require('../models/WaitlistEntry.model');
const TableSession = require('../models/TableSession.model');
const Order = require('../models/Order.model');
const Payment = require('../models/Payment.model');
const LoyaltyLedger = require('../models/LoyaltyLedger.model');
const Counter = require('../models/Counter.model');
const reservation = require('../services/reservation.service');
const loyalty = require('../services/loyalty.service');
const bill = require('../services/bill.service');
const { businessDateInTz } = require('../utils/timezone');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const slug = `phase8-${crypto.randomBytes(3).toString('hex')}`;
  const tenant = await Tenant.create({
    name: 'Phase 8 Verify Café',
    slug,
    email: `${slug}@example.com`,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    isActive: true,
  });
  const tenantId = tenant._id;
  await BusinessSettings.create({
    tenantId,
    enableReservations: true,
    enableWaitlist: true,
    enableLoyalty: true,
    bookingDurationMinutes: 90,
    reservationSlotMinutes: 30,
    loyaltyEarnPointsPerUnit: 1,
    loyaltyRedeemUnitPerPoint: 0.1,
    operatingHours: {
      monday: { isOpen: true, openTime: '09:00', closeTime: '23:00' },
      tuesday: { isOpen: true, openTime: '09:00', closeTime: '23:00' },
      wednesday: { isOpen: true, openTime: '09:00', closeTime: '23:00' },
      thursday: { isOpen: true, openTime: '09:00', closeTime: '23:00' },
      friday: { isOpen: true, openTime: '09:00', closeTime: '23:00' },
      saturday: { isOpen: true, openTime: '09:00', closeTime: '23:00' },
      sunday: { isOpen: true, openTime: '09:00', closeTime: '23:00' },
    },
  });
  const table = await Table.create({
    tenantId,
    number: 'T-01',
    capacity: 4,
    status: 'available',
  });

  const results = [];

  // 1) Concurrent last-table booking
  const date = businessDateInTz(new Date(Date.now() + 2 * 86400000), 'Asia/Kolkata');
  const avail = await reservation.availability(tenantId, { date, partySize: 4 });
  const slot = (avail.slots || []).find((s) => s.available);
  assert(slot, 'Need an available slot for concurrency test');
  const payload = {
    guestName: 'Guest A',
    guestPhone: '9000000001',
    partySize: 4,
    date,
    time: slot.time,
  };
  const payloadB = { ...payload, guestName: 'Guest B', guestPhone: '9000000002' };
  const settled = await Promise.allSettled([
    reservation.createReservation(tenantId, payload, { source: 'guest' }),
    reservation.createReservation(tenantId, payloadB, { source: 'guest' }),
  ]);
  const wins = settled.filter((s) => s.status === 'fulfilled');
  const losses = settled.filter((s) => s.status === 'rejected');
  assert(wins.length === 1, `Expected exactly one booking win, got ${wins.length}`);
  assert(losses.length === 1, `Expected exactly one booking loss, got ${losses.length}`);
  results.push('concurrent last 4-top: only one confirmed');

  // 2) Waitlist seat + double-click idempotency
  const wait = await reservation.joinWaitlist(tenantId, {
    guestName: 'Walk-in',
    guestPhone: '9000000003',
    partySize: 2,
  }, { source: 'staff' });
  const seat1 = await reservation.seatParty(tenantId, {
    waitlistId: wait.id,
    tableId: table._id,
    actor: null,
  });
  const seat2 = await reservation.seatParty(tenantId, {
    waitlistId: wait.id,
    tableId: table._id,
    actor: null,
  });
  assert(seat2.alreadySeated === true, 'Second seat click should be idempotent');
  assert(String(seat1.session._id) === String(seat2.session._id), 'Same session on double seat');
  const sessions = await TableSession.countDocuments({ tenantId, tableId: table._id, isActive: true });
  assert(sessions === 1, 'Exactly one active session');
  const waiting = await WaitlistEntry.countDocuments({ tenantId, status: 'waiting' });
  assert(waiting === 0, 'Waitlist cleared');
  results.push('waitlist seat double-click: one session, left queue');

  // Close empty session to free table for dine-in loyalty scenario
  await TableSession.updateOne({ _id: seat1.session._id }, { $set: { isActive: false, closedAt: new Date() } });
  await Table.updateOne({ _id: table._id }, { $set: { status: 'available' } });

  // 3) Enrolled guest multi-round visit → one visit, points once
  const enrolled = await loyalty.enroll(tenantId, {
    name: 'Loyal Guest',
    phone: '9000000004',
    confirmOptIn: true,
  });
  const session = await bill.ensureActiveSession(tenantId, table._id, { customerCount: 2 });
  session.guestName = 'Loyal Guest';
  session.guestPhone = '9000000004';
  await session.save();

  const order1 = await Order.create({
    tenantId,
    tableId: table._id,
    sessionId: session._id,
    orderNumber: 'P8-1',
    customerName: 'Loyal Guest',
    customerPhone: '9000000004',
    items: [{ lineId: '1', name: 'Lassi', quantity: 1, price: 154, subtotal: 154, prepStatus: 'served' }],
    subtotal: 154,
    grandTotal: 154,
    status: 'served',
    paymentStatus: 'pending',
    paymentMethod: 'cash',
    fulfillment: 'dine_in',
    source: 'waiter',
    roundNumber: 1,
  });
  const order2 = await Order.create({
    tenantId,
    tableId: table._id,
    sessionId: session._id,
    orderNumber: 'P8-2',
    customerName: 'Loyal Guest',
    customerPhone: '9000000004',
    items: [{ lineId: '2', name: 'Biryani', quantity: 1, price: 539, subtotal: 539, prepStatus: 'served' }],
    subtotal: 539,
    grandTotal: 539,
    status: 'served',
    paymentStatus: 'pending',
    paymentMethod: 'cash',
    fulfillment: 'dine_in',
    source: 'waiter',
    roundNumber: 2,
  });

  await bill.collectSessionPayment({
    tenantId,
    tableId: table._id,
    amount: 693,
    method: 'cash',
    tenderedAmount: 700,
    actor: null,
    idempotencyKey: crypto.randomUUID(),
  });
  await bill.closeSession(tenantId, table._id, null);

  const member = await Customer.findOne({ tenantId, phone: '9000000004' });
  assert(member.visitCount === 1, `Expected 1 visit, got ${member.visitCount}`);
  assert(member.eligibleSpend === 693, `Expected eligible spend 693, got ${member.eligibleSpend}`);
  assert(member.pointsBalance === 693, `Expected 693 points, got ${member.pointsBalance}`);
  const earnRows = await LoyaltyLedger.countDocuments({
    tenantId,
    customerId: member._id,
    type: 'earn',
  });
  assert(earnRows === 1, 'Points awarded once');
  results.push('multi-round dine-in: 1 visit, ₹693, points once');

  // 4) Decline loyalty — booking without profile
  const avail2 = await reservation.availability(tenantId, { date, partySize: 1 });
  const slot2 = (avail2.slots || []).find((s) => s.available);
  assert(slot2, 'Need a free slot for non-loyalty booking');
  await reservation.createReservation(tenantId, {
    guestName: 'No Loyalty',
    guestPhone: '9000000005',
    partySize: 1,
    date,
    time: slot2.time,
  }, { source: 'guest' });
  const noProfile = await Customer.findOne({ tenantId, phone: '9000000005', loyaltyOptIn: true });
  assert(!noProfile, 'Declined guest must not have loyalty profile');
  const anyCustomer = await Customer.findOne({ tenantId, phone: '9000000005' });
  assert(!anyCustomer || !anyCustomer.loyaltyOptIn, 'Booking alone must not enroll loyalty');
  results.push('guest without loyalty: booking ok, no loyalty profile');

  // 5) Refund adjusts points once; other tenant isolation
  const pay = await Payment.findOne({ tenantId, sessionId: session._id, status: 'captured', gateway: 'cash' });
  const refund1 = await Payment.create({
    tenantId,
    sessionId: session._id,
    orderId: order1._id,
    amount: 100,
    gateway: 'cash',
    status: 'refunded',
    method: 'cash_refund',
    metadata: { type: 'cash_refund', originalPaymentId: pay._id },
  });
  await loyalty.adjustForRefund(tenantId, refund1, pay);
  await loyalty.adjustForRefund(tenantId, refund1, pay);
  const after = await Customer.findById(member._id);
  assert(after.pointsBalance === 593, `Expected 593 points after ₹100 refund clawback, got ${after.pointsBalance}`);
  const clawbacks = await LoyaltyLedger.countDocuments({
    tenantId,
    customerId: member._id,
    type: 'refund_adjust',
  });
  assert(clawbacks === 1, 'Refund adjusts points once');

  const other = await Tenant.create({
    name: 'Other Restaurant',
    slug: `${slug}-other`,
    email: `${slug}-other@example.com`,
    timezone: 'Asia/Kolkata',
    currency: 'INR',
  });
  const foreign = await loyalty.listMembers(other._id);
  assert(foreign.length === 0, 'Other restaurant cannot see guest history');
  results.push('refund once + tenant isolation ok');

  // cleanup
  await Promise.all([
    Reservation.deleteMany({ tenantId }),
    ReservationHold.deleteMany({ tenantId }),
    WaitlistEntry.deleteMany({ tenantId }),
    TableSession.deleteMany({ tenantId }),
    Order.deleteMany({ tenantId }),
    Payment.deleteMany({ tenantId }),
    LoyaltyLedger.deleteMany({ tenantId }),
    Customer.deleteMany({ tenantId }),
    Table.deleteMany({ tenantId }),
    BusinessSettings.deleteMany({ tenantId }),
    Counter.deleteMany({ _id: { $regex: String(tenantId) } }),
    Tenant.deleteOne({ _id: other._id }),
    Tenant.deleteOne({ _id: tenantId }),
  ]);

  console.log('Phase 8 verify passed:');
  results.forEach((r) => console.log(' -', r));
}

main()
  .catch((err) => {
    console.error('Phase 8 verify failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
