const express = require('express');
const router = express.Router();
const reviewController = require('../../controllers/review.controller');
const { authenticate } = require('../../middleware/auth.middleware');
const { permit } = require('../../middleware/rbac.middleware');
const { resolveTenant } = require('../../middleware/tenantIsolation.middleware');

// Customer submits review (public)
router.post('/submit', reviewController.submitReview);

// Owner routes (authenticated)
router.get('/', authenticate, resolveTenant, permit('reviews.manage'), reviewController.getReviews);
router.post('/:id/reply', authenticate, resolveTenant, permit('reviews.manage'), reviewController.replyToReview);

module.exports = router;