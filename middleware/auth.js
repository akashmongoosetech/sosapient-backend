const jwt = require('jsonwebtoken');
const User = require('../models/User');

function getBearerToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

// Short-term in-memory cache for authenticated users to avoid a
// User.findById() DB round-trip on every API request. TTL is 30 seconds
// so role/password changes propagate quickly without hitting the DB
// repeatedly during a single browsing session.
const USER_CACHE_TTL_MS = 30_000;
const userCache = new Map(); // userId => { expiresAt, user }

function getCachedUser(userId) {
  const entry = userCache.get(userId);
  if (!entry || Date.now() > entry.expiresAt) {
    userCache.delete(userId);
    return null;
  }
  return entry.user;
}

function setCachedUser(userId, user) {
  userCache.set(userId, { expiresAt: Date.now() + USER_CACHE_TTL_MS, user });
}

function clearCachedUser(userId) {
  userCache.delete(userId);
}

// Authentication: valid JWT + user still exists. Attaches req.user. 401 otherwise.
async function authenticateUser(req, res, next) {
  try {
    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ success: false, message: 'Unauthorized: authentication required' });
    }
    const secret = process.env.JWT_SECRET;
    if (!secret || secret === 'your-jwt-secret-key-here') {
      return res.status(500).json({ success: false, message: 'Authentication is not configured' });
    }
    let payload;
    try {
      payload = jwt.verify(token, secret);
    } catch (e) {
      return res.status(401).json({ success: false, message: 'Unauthorized: invalid or expired token' });
    }
    const userId = payload.sub || payload.userId;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Unauthorized: invalid token' });
    }
    // Only access tokens may authenticate requests. Refresh tokens, and any
    // pre-rotation legacy token that lacks a `type`/`tv` claim, are rejected so
    // that revocation via tokenVersion can never be bypassed by an old token.
    if (payload.type !== 'access' || payload.tv === undefined) {
      return res.status(401).json({ success: false, message: 'Unauthorized: invalid token type' });
    }
    // Check short-term cache first to avoid a DB round-trip on every request.
    let user = getCachedUser(userId);
    if (!user) {
      user = await User.findById(userId).lean();
      if (!user) {
        return res.status(401).json({ success: false, message: 'Unauthorized: user not found' });
      }
      setCachedUser(userId, user);
    }
    // Token version check: bumped on password change / reuse detection.
    if ((user.tokenVersion || 0) !== payload.tv) {
      clearCachedUser(userId);
      return res.status(401).json({ success: false, message: 'Unauthorized: session revoked' });
    }
    req.user = user;
    req.auth = { userId: String(user._id), role: user.role };
    return next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Unauthorized: authentication required' });
  }
}

// Authorization: requires ADMIN role. Assumes authenticateUser ran first.
function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Unauthorized: authentication required' });
  }
  if (req.user.role !== 'ADMIN') {
    return res.status(403).json({ success: false, message: 'Forbidden: admin access required' });
  }
  return next();
}

// Optional authentication: attaches req.user/req.auth when a valid access token
// is present, but NEVER rejects the request. Used by public endpoints that still
// want to attribute the action to a signed-in user (e.g. blog comments).
async function optionalAuth(req, res, next) {
  const token = getBearerToken(req);
  if (!token) return next();
  try {
    const secret = process.env.JWT_SECRET;
    if (!secret || secret === 'your-jwt-secret-key-here') return next();
    const payload = jwt.verify(token, secret);
    if (payload.type !== 'access' || payload.tv === undefined) return next();
    const userId = payload.sub || payload.userId;
    if (!userId) return next();
    const user = await User.findById(userId).lean();
    if (!user) return next();
    if ((user.tokenVersion || 0) !== payload.tv) return next();
    req.user = user;
    req.auth = { userId: String(user._id), role: user.role };
  } catch {
    // Invalid/expired token → treat as anonymous; do not block the request.
  }
  return next();
}

module.exports = { authenticateUser, requireAdmin, optionalAuth };
