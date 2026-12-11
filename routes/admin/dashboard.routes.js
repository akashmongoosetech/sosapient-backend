const express = require('express');
const router = express.Router();
const { authenticateUser } = require('../../middleware/auth');
const { cacheMiddleware } = require('../../middleware/cache');
const { getDashboardSummary } = require('../../controllers/admin/dashboard.controller');
const { getDashboardAnalytics } = require('../../controllers/admin/dashboardAnalytics.controller');

// GET /api/admin/dashboard/summary
// Cached 30-60s; key includes userId + role (S2).
router.get('/dashboard/summary', authenticateUser, cacheMiddleware({ ttl: 45 }), getDashboardSummary);

// GET /api/admin/dashboard/analytics?range=30  (or ?from=&to= custom range)
// Cache key includes the full originalUrl (range params) plus userId + role.
router.get('/dashboard/analytics', authenticateUser, cacheMiddleware({ ttl: 45 }), getDashboardAnalytics);

module.exports = router;
