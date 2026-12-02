const express = require('express');
const router = express.Router();
const { authenticateUser } = require('../../middleware/auth');
const { cacheMiddleware } = require('../../middleware/cache');
const { getDashboardSummary } = require('../../controllers/admin/dashboard.controller');

// GET /api/admin/dashboard/summary
// Cached 30-60s; key includes userId + role (S2).
router.get('/dashboard/summary', authenticateUser, cacheMiddleware({ ttl: 45 }), getDashboardSummary);

module.exports = router;
