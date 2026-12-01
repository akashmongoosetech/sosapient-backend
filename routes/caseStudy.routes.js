const express = require('express');
const router = express.Router();
const {
  createCaseStudy,
  getCaseStudies,
  getCaseStudyCategories,
  getPublishedCaseStudies,
  getPublishedCategories,
  getPublishedCaseStudyBySlug,
  getCaseStudyById,
  updateCaseStudy,
  deleteCaseStudy
} = require('../controllers/caseStudy.controller');
const { authenticateUser, requireAdmin } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { requireSectionAccess, validateOwnership, setCreatedByFromAuth, stripCreatedBy } = require('../middleware/rbac');
const CaseStudy = require('../models/caseStudy.model');

// Public read-only endpoints (published === true enforced in controller)
router.get('/public', getPublishedCaseStudies);
router.get('/public/categories', getPublishedCategories);
router.get('/public/:slug', getPublishedCaseStudyBySlug);

// Admin and Manager CRUD
router.post('/', authenticateUser, requireSectionAccess('caseStudies', 'create'), setCreatedByFromAuth, rateLimit({ windowMs: 60000, max: 20 }), createCaseStudy);
router.get('/categories', authenticateUser, requireSectionAccess('caseStudies', 'read'), getCaseStudyCategories);
router.get('/', authenticateUser, requireSectionAccess('caseStudies', 'read'), getCaseStudies);
router.get('/:id', authenticateUser, requireSectionAccess('caseStudies', 'read'), getCaseStudyById);
router.put('/:id', authenticateUser, requireSectionAccess('caseStudies', 'update_own'), stripCreatedBy, validateOwnership(CaseStudy), rateLimit({ windowMs: 60000, max: 20 }), updateCaseStudy);
router.delete('/:id', authenticateUser, requireSectionAccess('caseStudies', 'delete_own'), validateOwnership(CaseStudy), deleteCaseStudy);

module.exports = router;
