const express = require('express');
const authController = require('../controllers/authController');
const { authenticate } = require('../middleware/authMiddleware');

const router = express.Router();

router.post('/register', authController.registerCustomer);
router.post('/login', authController.login);
router.post('/refresh', authController.refresh);
router.post('/logout', authController.logout);
router.post('/change-password', authenticate, authController.changePassword);
router.post('/forgot-password/request-otp', authController.requestForgotPasswordOtp);
router.get('/me', authenticate, authController.me);

module.exports = router;
