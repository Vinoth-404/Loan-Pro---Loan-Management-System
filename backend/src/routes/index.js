const express = require('express');
const accountRoutes = require('./accountRoutes');
const accountDeletionRequestRoutes = require('./accountDeletionRequestRoutes');
const authRoutes = require('./authRoutes');
const collectionRoutes = require('./collectionRoutes');
const companyClosureRoutes = require('./companyClosureRoutes');
const customerRoutes = require('./customerRoutes');
const dashboardRoutes = require('./dashboardRoutes');
const healthRoutes = require('./healthRoutes');
const loanRoutes = require('./loanRoutes');
const masterDataRoutes = require('./masterDataRoutes');
const notificationRoutes = require('./notificationRoutes');
const reportRoutes = require('./reportRoutes');
const settingsRoutes = require('./settingsRoutes');
const setupRoutes = require('./setupRoutes');
const staffRoutes = require('./staffRoutes');
const superAdminRoutes = require('./superAdminRoutes');

const router = express.Router();

router.use('/health', healthRoutes);
router.use('/setup', setupRoutes);
router.use('/accounts', accountRoutes);
router.use('/account-deletion-requests', accountDeletionRequestRoutes);
router.use('/auth', authRoutes);
router.use('/collections', collectionRoutes);
router.use('/company-closure', companyClosureRoutes);
router.use('/customers', customerRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/loans', loanRoutes);
router.use('/master-data', masterDataRoutes);
router.use('/notifications', notificationRoutes);
router.use('/reports', reportRoutes);
router.use('/settings', settingsRoutes);
router.use('/staff', staffRoutes);
router.use('/super-admin', superAdminRoutes);

module.exports = router;
