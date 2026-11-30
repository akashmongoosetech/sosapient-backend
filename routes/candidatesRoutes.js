const express = require('express');
const router = express.Router();
const { listCandidates, getCandidateById } = require('../controllers/candidatesController');
const { authenticateUser, requireAdmin } = require('../middleware/auth');
const { requireSectionAccess } = require('../middleware/rbac');

// All candidates routes require admin authentication + ADMIN or Manager role (view only for Manager)
router.get('/', authenticateUser, requireSectionAccess('candidates', 'read'), listCandidates);
router.get('/:id', authenticateUser, requireSectionAccess('candidates', 'read'), getCandidateById);

module.exports = router;
