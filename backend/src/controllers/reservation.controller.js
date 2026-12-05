const asyncHandler = require('../middleware/asyncHandler');
const ApiResponse = require('../utils/apiResponse');
const reservation = require('../services/reservation.service');
const Tenant = require('../models/Tenant.model');

async function tenantBySlug(slug) {
  const tenant = await Tenant.findOne({ slug, isActive: true, isSuspended: false }).lean();
  if (!tenant) {
    const err = Object.assign(new Error('Restaurant not found'), { statusCode: 404 });
    throw err;
  }
  return tenant;
}

const publicAvailability = asyncHandler(async (req, res) => {
  const tenant = await tenantBySlug(req.params.slug);
  const data = await reservation.availability(tenant._id, {
    date: req.query.date,
    partySize: req.query.partySize,
  });
  return ApiResponse.success(res, data, 'Availability');
});

const publicCreateReservation = asyncHandler(async (req, res) => {
  const tenant = await tenantBySlug(req.params.slug);
  const data = await reservation.createReservation(tenant._id, req.body, { source: 'guest' });
  return ApiResponse.success(res, data, 'Reservation confirmed', 201);
});

const publicJoinWaitlist = asyncHandler(async (req, res) => {
  const tenant = await tenantBySlug(req.params.slug);
  const data = await reservation.joinWaitlist(tenant._id, req.body, { source: 'guest' });
  return ApiResponse.success(res, data, 'Added to waitlist', 201);
});

const staffAvailability = asyncHandler(async (req, res) => {
  const data = await reservation.availability(req.tenantId, {
    date: req.query.date,
    partySize: req.query.partySize,
  });
  return ApiResponse.success(res, data, 'Availability');
});

const listReservations = asyncHandler(async (req, res) => {
  const data = await reservation.listReservations(req.tenantId, {
    date: req.query.date,
    status: req.query.status,
  });
  return ApiResponse.success(res, data, 'Reservations');
});

const createReservation = asyncHandler(async (req, res) => {
  const data = await reservation.createReservation(req.tenantId, req.body, {
    actor: req.user.userId,
    source: req.body.source === 'guest' ? 'guest' : 'phone',
  });
  return ApiResponse.success(res, data, 'Reservation created', 201);
});

const rescheduleReservation = asyncHandler(async (req, res) => {
  const data = await reservation.rescheduleReservation(
    req.tenantId,
    req.params.id,
    req.body,
    req.user.userId
  );
  return ApiResponse.success(res, data, 'Reservation rescheduled');
});

const updateReservationStatus = asyncHandler(async (req, res) => {
  const data = await reservation.updateReservationStatus(
    req.tenantId,
    req.params.id,
    req.body.status,
    req.user.userId
  );
  return ApiResponse.success(res, data, 'Reservation updated');
});

const listWaitlist = asyncHandler(async (req, res) => {
  const data = await reservation.listWaitlist(req.tenantId, { status: req.query.status || 'waiting' });
  return ApiResponse.success(res, data, 'Waitlist');
});

const joinWaitlist = asyncHandler(async (req, res) => {
  const data = await reservation.joinWaitlist(req.tenantId, req.body, {
    actor: req.user.userId,
    source: 'staff',
  });
  return ApiResponse.success(res, data, 'Added to waitlist', 201);
});

const cancelWaitlist = asyncHandler(async (req, res) => {
  const data = await reservation.cancelWaitlist(req.tenantId, req.params.id, req.user.userId);
  return ApiResponse.success(res, data, 'Removed from waitlist');
});

const seatParty = asyncHandler(async (req, res) => {
  const data = await reservation.seatParty(req.tenantId, {
    reservationId: req.body.reservationId,
    waitlistId: req.body.waitlistId,
    tableId: req.body.tableId,
    actor: req.user.userId,
  });
  return ApiResponse.success(res, data, data.alreadySeated ? 'Already seated' : 'Party seated');
});

module.exports = {
  publicAvailability,
  publicCreateReservation,
  publicJoinWaitlist,
  staffAvailability,
  listReservations,
  createReservation,
  rescheduleReservation,
  updateReservationStatus,
  listWaitlist,
  joinWaitlist,
  cancelWaitlist,
  seatParty,
};
