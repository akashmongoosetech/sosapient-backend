const User = require('../models/User');

const MANAGER_OWN_ACTIONS = ['update', 'create', 'delete_own'];

const PERMITTED_MANAGER_SECTIONS = {
  subscribers: ['read'],
  blogs: ['read', 'create', 'update_own', 'delete_own'],
  caseStudies: ['read', 'create', 'update_own', 'delete_own'],
  certificates: ['read', 'create', 'update_own', 'delete_own'],
  training: ['read', 'create', 'update_own', 'delete_own'],
  candidates: ['read']
};

const PERMITTED_ADMIN_SECTIONS = {
  subscribers: ['read', 'create', 'update', 'delete'],
  blogs: ['read', 'create', 'update', 'delete'],
  caseStudies: ['read', 'create', 'update', 'delete'],
  certificates: ['read', 'create', 'update', 'delete'],
  training: ['read', 'create', 'update', 'delete'],
  candidates: ['read', 'create', 'update', 'delete'],
  userManagement: ['read', 'create', 'update', 'delete']
};

function sectionAllowedFor(section, action, role) {
  if (role === 'ADMIN') {
    return PERMITTED_ADMIN_SECTIONS[section] && PERMITTED_ADMIN_SECTIONS[section].includes(action);
  }
  if (role === 'MANAGER') {
    return PERMITTED_MANAGER_SECTIONS[section] && PERMITTED_MANAGER_SECTIONS[section].includes(action);
  }
  return false;
}

function requireSectionAccess(section, action) {
  return function (req, res, next) {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized: authentication required' });
    }
    const role = req.user.role;
    // Admin has unrestricted access to all sections/actions; ownership is
    // enforced separately by validateOwnership (which bypasses for Admin).
    if (role === 'ADMIN') return next();
    if (!sectionAllowedFor(section, action, role)) {
      return res.status(403).json({ success: false, message: `Forbidden: ${role} access required for ${section} ${action}` });
    }
    return next();
  };
}

function validateOwnership(model, idParam = 'id', ownerField = 'createdBy') {
  return async function (req, res, next) {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized: authentication required' });
    }
    const role = req.user.role;
    if (role === 'ADMIN') return next();

    const recordId = req.params[idParam];
    if (!recordId) {
      return res.status(400).json({ success: false, message: 'Missing record ID' });
    }

    try {
      const record = await model.findById(recordId).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: 'Record not found' });
      }
      const ownerId = record[ownerField];
      if (!ownerId || String(ownerId) !== String(req.user._id)) {
        return res.status(403).json({ success: false, message: 'Forbidden: you can only modify records you created' });
      }
      return next();
    } catch (error) {
      if (error.name === 'CastError') {
        return res.status(404).json({ success: false, message: 'Record not found' });
      }
      return res.status(500).json({ success: false, message: 'Error validating ownership' });
    }
  };
}

module.exports = {
  requireSectionAccess,
  validateOwnership,
  sectionAllowedFor,
  PERMITTED_MANAGER_SECTIONS,
  PERMITTED_ADMIN_SECTIONS,
  MANAGER_OWN_ACTIONS,
  setCreatedByFromAuth,
  stripCreatedBy
};

function setCreatedByFromAuth(req, res, next) {
  if (req.body && typeof req.body === 'object') {
    delete req.body.createdBy;
  }
  if (req.user && req.user._id) {
    req.body.createdBy = req.user._id;
  }
  return next();
}

function stripCreatedBy(req, res, next) {
  if (req.body && typeof req.body === 'object') {
    delete req.body.createdBy;
  }
  return next();
}
