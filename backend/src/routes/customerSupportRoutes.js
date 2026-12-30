const express = require('express');
const customerSupportController = require('../controllers/customerSupportController');
const { authenticate } = require('../middleware/authMiddleware');

const router = express.Router();

router.use(authenticate);

router.get('/', customerSupportController.listSupportRequests);
router.post('/', customerSupportController.createSupportRequest);
router.get('/:id', customerSupportController.getSupportRequestDetails);
router.patch('/:id', customerSupportController.updateSupportRequest);

module.exports = router;
