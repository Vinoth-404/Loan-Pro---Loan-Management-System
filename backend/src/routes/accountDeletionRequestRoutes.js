const express = require('express');
const accountDeletionRequestController = require('../controllers/accountDeletionRequestController');
const { authenticate } = require('../middleware/authMiddleware');
const { createRateLimiter } = require('../middleware/rateLimitMiddleware');
const { authorizeRoles } = require('../middleware/roleMiddleware');

const router = express.Router();

const deletionRequestSubmitLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message:
    'Too many account deletion request attempts. Please wait a few minutes and try again.',
  keyGenerator: (req) => `admin-del-req:${req.auth?.userId || req.ip}`,
});

router.use(authenticate, authorizeRoles('Admin'));

router.get('/my-request', accountDeletionRequestController.getMyRequest);
router.post(
  '/',
  deletionRequestSubmitLimiter,
  accountDeletionRequestController.submitRequest
);
router.post('/:id/cancel', accountDeletionRequestController.cancelRequest);

module.exports = router;
