const express = require('express');
const router = express.Router();
const {
  createCertificate,
  getCertificates,
  getCertificateById,
  updateCertificate,
  deleteCertificate,
  setCertificateStatus,
  verifyCertificate
} = require('../controllers/certificate.controller');
const { authenticateUser, requireAdmin } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { requireSectionAccess, validateOwnership, setCreatedByFromAuth, stripCreatedBy } = require('../middleware/rbac');
const Certificate = require('../models/certificate.model');

// Public verification (no auth) — read-only, safe projection only
router.get('/verify/:certificateId', verifyCertificate);

// Admin and Manager CRUD + status control
router.post('/', authenticateUser, requireSectionAccess('certificates', 'create'), setCreatedByFromAuth, rateLimit({ windowMs: 60000, max: 20 }), createCertificate);
router.get('/', authenticateUser, requireSectionAccess('certificates', 'read'), getCertificates);
router.get('/:certificateId', authenticateUser, requireSectionAccess('certificates', 'read'), getCertificateById);
router.put('/:certificateId', authenticateUser, requireSectionAccess('certificates', 'update_own'), stripCreatedBy, validateOwnership(Certificate), rateLimit({ windowMs: 60000, max: 20 }), updateCertificate);
router.patch('/:certificateId/revoke', authenticateUser, requireSectionAccess('certificates', 'update_own'), validateOwnership(Certificate), setCertificateStatus);
router.delete('/:certificateId', authenticateUser, requireSectionAccess('certificates', 'delete_own'), validateOwnership(Certificate), deleteCertificate);

module.exports = router;
