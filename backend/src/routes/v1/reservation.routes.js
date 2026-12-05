const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const ctrl = require('../../controllers/reservation.controller');

router.use(authenticate, resolveTenant);

router.get('/availability', permit('reservations.manage'), ctrl.staffAvailability);
router.get('/', permit('reservations.manage'), ctrl.listReservations);
router.post('/', permit('reservations.manage'), ctrl.createReservation);
router.patch('/:id/reschedule', permit('reservations.manage'), ctrl.rescheduleReservation);
router.patch('/:id/status', permit('reservations.manage'), ctrl.updateReservationStatus);

router.get('/waitlist/queue', permit('reservations.manage'), ctrl.listWaitlist);
router.post('/waitlist', permit('reservations.manage'), ctrl.joinWaitlist);
router.post('/waitlist/:id/cancel', permit('reservations.manage'), ctrl.cancelWaitlist);

router.post('/seat', permit('reservations.manage'), ctrl.seatParty);

module.exports = router;
