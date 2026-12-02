// Response cache middleware for GET endpoints only.
//
// Flow on cacheable GET:
//   1. Generate cache key from {namespace}:{resource}:{originalUrl}
//   2. Check Redis -> on hit, return cached JSON immediately
//   3. On miss, call next(), intercept res.json, cache the payload
//
// Never caches 4xx/5xx responses, never caches non-GET methods.
// Redis failures are swallowed; the request falls through to MongoDB.
//
// S1: No wildcard DEL. Invalidation uses per-resource tracking sets:
//   {namespace}:{resource}:keys tracks all keys for that resource.
//   On invalidation: read members, DEL each key, clear the set.

const { redisGet, redisSet, trackKey, invalidateNamespace } = require('../utils/redisClient');

// Extract resource name from the request path.
// e.g. /api/blogs -> blogs, /api/trainings/public -> trainings, /api/jobs -> jobs
// Admin paths use the segment after /api/admin/ so each admin resource gets its
// own tracking set (e.g. /api/admin/dashboard/summary -> dashboard), instead of
// every admin endpoint sharing a single 'admin' bucket.
function resourceFromPath(req) {
  const path = req.originalUrl || req.url;
  const adminMatch = path.match(/^\/api\/admin\/([a-zA-Z]+)/);
  if (adminMatch) return adminMatch[1].toLowerCase();
  const match = path.match(/^\/api\/([a-zA-Z]+)/);
  return match ? match[1].toLowerCase() : 'api';
}

function namespaceFromReq(req) {
  const path = req.originalUrl || req.url;
  return path.startsWith('/api/admin') || path.includes('/admin') ? 'admin' : 'public';
}

function cacheKeyFromReq(req) {
  const namespace = namespaceFromReq(req);
  const resource = resourceFromPath(req);
  let key = `v2:${namespace}:${resource}:req:${encodeURIComponent(req.originalUrl)}`;
  // Admin responses are user/role scoped (RBAC): an ADMIN and a MANAGER must
  // never share a cached payload — the controller returns different data per
  // role (MANAGER gets zeros for contacts/careers/jobs). authenticateUser runs
  // before this middleware, so req.user is available.
  if (namespace === 'admin' && req.user) {
    key += `:u:${req.user._id}:r:${req.user.role}`;
  }
  return key;
}

function trackingSetForResource(namespace, resource) {
  return `${namespace}:${resource}:keys`;
}

function cacheMiddleware({ ttl = 60 } = {}) {
  return function (req, res, next) {
    if (req.method !== 'GET') return next();

    const key = cacheKeyFromReq(req);
    const namespace = namespaceFromReq(req);
    const resource = resourceFromPath(req);
    const setKey = trackingSetForResource(namespace, resource);

    redisGet(key).then((cached) => {
      if (cached !== null) {
        res.set('X-Cache', 'HIT');
        return res.json(cached);
      }
      res.set('X-Cache', 'MISS');
      next();
    }).catch(() => {
      next();
    });

    const originalJson = res.json.bind(res);
    res.json = function (data) {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        redisSet(key, data, ttl).then(() => {
          trackKey(setKey, key).catch(() => {});
        }).catch(() => {});
      }
      return originalJson(data);
    };
  };
}

// Invalidate all cached keys for a specific resource (e.g. 'blogs', 'trainings', 'jobs').
// S1: reads the tracking set members, DELs each key individually, no wildcard DEL.
//
// Clears the requested namespace AND the other one: dashboard summaries are
// cached under the 'admin' namespace while mutation controllers call this with
// the default 'public' namespace (e.g. invalidateResource('dashboard')).
// Clearing a namespace that has no tracking set is a harmless no-op.
async function invalidateResource(resource, namespace = 'public') {
  const other = namespace === 'admin' ? 'public' : 'admin';
  await invalidateNamespace(trackingSetForResource(namespace, resource));
  await invalidateNamespace(trackingSetForResource(other, resource));
}

module.exports = { cacheMiddleware, invalidateResource };
