const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveRange, buildBuckets, bucketize, pctChange, periodMetric,
} = require('../controllers/admin/dashboardAnalytics.controller');

test('resolveRange presets produce equal previous period', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  const r = resolveRange({ range: '30' }, now);
  assert.equal(r.days, 30);
  assert.equal(r.granularity, 'day');
  assert.equal(r.start.toISOString().slice(0, 10), '2026-05-17');
  assert.equal(r.prevStart.toISOString().slice(0, 10), '2026-04-17');
  assert.equal(r.prevEnd.getTime(), r.start.getTime());
});

test('resolveRange defaults invalid range to 30 and rejects bad custom dates', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  assert.equal(resolveRange({ range: '999' }, now).days, 30);
  assert.equal(resolveRange({ from: 'not-a-date', to: '2026-01-01' }, now), null);
  assert.equal(resolveRange({ range: 'custom' }, now), null);
});

test('resolveRange custom swaps reversed bounds and caps at 365 days', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  const swapped = resolveRange({ from: '2026-01-10', to: '2026-01-01' }, now);
  assert.equal(swapped.days, 10);
  const capped = resolveRange({ from: '2024-01-01', to: '2026-01-01' }, now);
  assert.equal(capped.days, 365);
});

test('granularity thresholds: day / week / month', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  assert.equal(resolveRange({ range: '7' }, now).granularity, 'day');
  assert.equal(resolveRange({ range: '90' }, now).granularity, 'week');
  assert.equal(resolveRange({ range: '365' }, now).granularity, 'month');
});

test('bucketize daily assigns counts and zero-fills missing days', () => {
  const start = new Date('2026-01-01T00:00:00Z');
  const buckets = buildBuckets(start, 7, 'day');
  assert.equal(buckets.length, 7);
  const out = bucketize({ '2026-01-01': 2, '2026-01-07': 3, '2025-12-31': 9 }, start, 7, 'day', buckets);
  assert.deepEqual(out, [2, 0, 0, 0, 0, 0, 3]);
});

test('bucketize weekly groups 7-day chunks', () => {
  const start = new Date('2026-01-01T00:00:00Z');
  const buckets = buildBuckets(start, 14, 'week');
  assert.equal(buckets.length, 2);
  const out = bucketize({ '2026-01-07': 1, '2026-01-08': 4 }, start, 14, 'week', buckets);
  assert.deepEqual(out, [1, 4]);
});

test('bucketize monthly aligns to calendar months', () => {
  const start = new Date('2026-01-15T00:00:00Z');
  const buckets = buildBuckets(start, 60, 'month');
  assert.ok(buckets.length >= 2);
  const out = bucketize({ '2026-01-20': 2, '2026-02-01': 5 }, start, 60, 'month', buckets);
  assert.equal(out[0], 2);
  assert.equal(out[1], 5);
});

test('pctChange handles empty previous period honestly', () => {
  assert.equal(pctChange(0, 0), 0);
  assert.equal(pctChange(5, 0), null);
  assert.equal(pctChange(150, 100), 50);
  assert.equal(pctChange(50, 100), -50);
  assert.deepEqual(periodMetric(12, 10), { current: 12, previous: 10, changePct: 20 });
});
