const express = require('express');
const companyClosureController = require('../controllers/companyClosureController');
const { authenticate } = require('../middleware/authMiddleware');
const { authorizeRoles } = require('../middleware/roleMiddleware');

const router = express.Router();

router.use(authenticate, authorizeRoles('Admin'));

router.get('/', companyClosureController.getWorkspace);
router.post('/', companyClosureController.submitRequest);
router.post('/:id/withdraw', companyClosureController.withdrawRequest);
router.post(
  '/:id/acknowledge-rejection',
  companyClosureController.acknowledgeRejection
);
router.get('/export', companyClosureController.downloadCompanyExport);

module.exports = router;
