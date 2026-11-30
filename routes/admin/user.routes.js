const express = require('express');
const router = express.Router();
const { listUsers, getUser, createUser, updateUser, deleteUser } = require('../../controllers/admin/user.controller');
const { authenticateUser, requireAdmin } = require('../../middleware/auth');

// All user management routes require admin authentication + ADMIN role
router.get('/', authenticateUser, requireAdmin, listUsers);
router.get('/:id', authenticateUser, requireAdmin, getUser);
router.post('/', authenticateUser, requireAdmin, createUser);
router.put('/:id', authenticateUser, requireAdmin, updateUser);
router.delete('/:id', authenticateUser, requireAdmin, deleteUser);

module.exports = router;
