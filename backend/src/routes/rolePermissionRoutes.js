const express = require('express');
const rolePermissionController = require('../controllers/rolePermissionController');
const { authenticate } = require('../middleware/authMiddleware');
const { authorizeRoles } = require('../middleware/roleMiddleware');

const router = express.Router();

// Strictly Admin-only: Manager, Collector, Customer, and custom roles cannot view or alter roles/permissions
router.use(authenticate, authorizeRoles('Admin'));

router.get('/users', rolePermissionController.listUsers);
router.patch('/users/:userId', rolePermissionController.assignUserRole);

router.get('/', rolePermissionController.getRoles);
router.post('/', rolePermissionController.createCustomRole);
router.put('/:roleName', rolePermissionController.updateCustomRole);
router.patch('/:roleName/status', rolePermissionController.updateCustomRoleStatus);
router.delete('/:roleName', rolePermissionController.deleteCustomRole);

router.get('/:roleName/permissions', rolePermissionController.getRolePermissions);
router.put(
  '/:roleName/permissions',
  rolePermissionController.updateRolePermissions
);
router.post(
  '/:roleName/permissions/restore',
  rolePermissionController.restoreDefaultPermissions
);

module.exports = router;
