// Upstash Redis REST client with graceful fallback.
//
// Never throws: every method returns null/false/[] on failure so callers
// fall back to MongoDB. Redis is a caching layer only, never a source of truth.
//
// Configuration: REDIS_REST_URL and REDIS_REST_TOKEN environment variables.
// When unset, all operations are no-ops (graceful degradation).

function getConfig() {
  const url = process.env.REDIS_REST_URL;
  const token = process.env.REDIS_REST_TOKEN;
  if (!url || !token) return null;
  const base = url.replace(/\/+$/, '');
  return { base, token };
}

function headers(extra = {}) {
  const config = getConfig();
  if (!config) return {};
  return { Authorization: `Bearer ${config.token}`, ...extra };
}

async function json(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

// GET a key. Returns the cached value or null on miss/failure.
async function redisGet(key) {
  const config = getConfig();
  if (!config) return null;
  try {
    const res = await fetch(`${config.base}/get/${encodeURIComponent(key)}`, {
      headers: headers()
    });
    if (!res.ok) return null;
    const data = await json(res);
    if (!data || data.result === undefined) return null;
    return JSON.parse(data.result);
  } catch {
    return null;
  }
}

// SET a key with optional TTL in seconds. Returns true on success.
//
// IMPORTANT: the Upstash REST API stores the request BODY itself as the value.
// The payload must therefore be the raw JSON value, never a { value, ex }
// wrapper — a wrapper gets stored literally and every later cache HIT would
// return { value, ex } instead of the cached response (this previously broke
// every cached endpoint, including the admin dashboard). TTL is passed as a
// query parameter instead: /set/<key>?ex=<seconds>.
async function redisSet(key, value, ttlSeconds) {
  const config = getConfig();
  if (!config) return false;
  try {
    const qs = ttlSeconds && Number.isFinite(ttlSeconds) ? `?ex=${Math.floor(ttlSeconds)}` : '';
    const res = await fetch(`${config.base}/set/${encodeURIComponent(key)}${qs}`, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(value ?? null)
    });
    return res.ok;
  } catch {
    return false;
  }
}

// DEL a specific key. Returns true on success. No wildcard/SCAN usage.
async function redisDel(key) {
  const config = getConfig();
  if (!config) return false;
  try {
    const res = await fetch(`${config.base}/del/${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: headers()
    });
    return res.ok;
  } catch {
    return false;
  }
}

// SADD a member to a tracking set (used for namespaced invalidation).
async function redisSAdd(setKey, member) {
  const config = getConfig();
  if (!config) return false;
  try {
    const res = await fetch(`${config.base}/sadd/${encodeURIComponent(setKey)}`, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ value: [member] })
    });
    return res.ok;
  } catch {
    return false;
  }
}

// SMEMBERS of a tracking set. Returns array of members.
async function redisSMembers(setKey) {
  const config = getConfig();
  if (!config) return [];
  try {
    const res = await fetch(`${config.base}/smembers/${encodeURIComponent(setKey)}`, {
      headers: headers()
    });
    if (!res.ok) return [];
    const data = await json(res);
    return Array.isArray(data && data.result) ? data.result : [];
  } catch {
    return [];
  }
}

// SREM a member from a tracking set.
async function redisSRem(setKey, member) {
  const config = getConfig();
  if (!config) return false;
  try {
    const res = await fetch(`${config.base}/srem/${encodeURIComponent(setKey)}`, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ value: [member] })
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Invalidate all keys tracked under a namespace set (S1: no wildcard DEL).
// Reads members of the tracking set, DELs each specific key, then clears the set.
async function invalidateNamespace(setKey) {
  const members = await redisSMembers(setKey);
  if (members.length === 0) return;
  await Promise.all(members.map((m) => redisDel(m)));
  await redisDel(setKey);
}

// Add a key to a namespace tracking set for future invalidation.
async function trackKey(setKey, key) {
  await redisSAdd(setKey, key);
}

function isConfigured() {
  return Boolean(getConfig());
}

module.exports = {
  redisGet,
  redisSet,
  redisDel,
  redisSAdd,
  redisSMembers,
  redisSRem,
  invalidateNamespace,
  trackKey,
  isConfigured
};
