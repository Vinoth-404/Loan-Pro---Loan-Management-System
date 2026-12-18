const express = require('express');
const masterDataController = require('../controllers/masterDataController');
const rolePermissionRoutes = require('./rolePermissionRoutes');
const { authenticate } = require('../middleware/authMiddleware');
const { authorizeRoles } = require('../middleware/roleMiddleware');

const router = express.Router();

// Admin-only Role & Permission Management routes (must precede /:category)
router.use('/roles', rolePermissionRoutes);

// Master Data APIs are strictly restricted to authenticated Admin users
router.use(authenticate, authorizeRoles('Admin'));

router.get('/categories', masterDataController.getCategories);
router.get('/:category', masterDataController.listRecords);
router.post('/:category', masterDataController.createRecord);
router.put('/:category/:id', masterDataController.updateRecord);
router.patch('/:category/:id/status', masterDataController.updateRecordStatus);

module.exports = router;
