const express = require('express');
const router = express.Router();
const {
  createTraining,
  getTrainings,
  getPublishedTrainings,
  getPublishedCategories,
  getPublishedTrainingBySlug,
  getPublishedTrainingById,
  getTrainingById,
  updateTraining,
  deleteTraining,
  updateTrainingStatus
} = require('../controllers/trainingController');
const { authenticateUser, requireAdmin } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { cacheMiddleware } = require('../middleware/cache');
const { requireSectionAccess, validateOwnership, setCreatedByFromAuth, stripCreatedBy } = require('../middleware/rbac');
const Training = require('../models/Training');

// Public read-only endpoints (published === true enforced in controller)
router.get('/public', cacheMiddleware({ ttl: 180 }), getPublishedTrainings);
router.get('/public/categories', cacheMiddleware({ ttl: 600 }), getPublishedCategories);
router.get('/public/id/:id', cacheMiddleware({ ttl: 180 }), getPublishedTrainingById);
router.get('/public/:slug', cacheMiddleware({ ttl: 180 }), getPublishedTrainingBySlug);

// Admin and Manager CRUD
router.post('/', authenticateUser, requireSectionAccess('training', 'create'), setCreatedByFromAuth, rateLimit({ windowMs: 60000, max: 20 }), createTraining);
router.get('/', authenticateUser, requireSectionAccess('training', 'read'), getTrainings);
router.get('/:id', authenticateUser, requireSectionAccess('training', 'read'), getTrainingById);
router.put('/:id', authenticateUser, requireSectionAccess('training', 'update_own'), stripCreatedBy, validateOwnership(Training), rateLimit({ windowMs: 60000, max: 20 }), updateTraining);
router.delete('/:id', authenticateUser, requireSectionAccess('training', 'delete_own'), validateOwnership(Training), deleteTraining);
router.patch('/:id/status', authenticateUser, requireSectionAccess('training', 'update_own'), validateOwnership(Training), updateTrainingStatus);

module.exports = router;
