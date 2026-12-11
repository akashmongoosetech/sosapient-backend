// GET /api/admin/dashboard/analytics?range=30 | ?from=YYYY-MM-DD&to=YYYY-MM-DD
//
// Real-data analytics for the admin dashboard. Every number is computed from
// actual MongoDB records via aggregation pipelines — no mocks, no estimates.
//
// RBAC mirrors controllers/admin/dashboard.controller.js (S2):
//   ADMIN:   applications, contacts, users, jobs + blogs/trainings/subscribers/case studies
//   MANAGER: blogs/trainings/subscribers/case studies only (admin-only series zeroed)
//
// Lifetime `totals` are kept separate from the date-filtered `period` metrics so
// administrators never confuse "all-time" with "in selected range". `changePct`
// compares the selected period against the immediately preceding equal-length
// period (null when the previous period was empty and the current is not).

const Contact = require('../../models/contact.model');
const Career = require('../../models/career.model');
const Subscriber = require('../../models/Subscriber');
const Training = require('../../models/Training');
const Blog = require('../../models/blog.model');
const Job = require('../../models/job.model');
const CaseStudy = require('../../models/caseStudy.model');
const User = require('../../models/User');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 365;
const CAREER_STATUSES = ['pending', 'reviewed', 'shortlisted', 'rejected'];
const BLOG_STATUSES = ['published', 'draft', 'archived'];
const CONTACT_STATUSES = ['new', 'read', 'replied', 'archived'];
const TRAINING_STATUSES = ['published', 'draft', 'inactive'];

function errDetail(error) {
  return process.env.NODE_ENV === 'production' ? undefined : error.message;
}

function startOfUTCDay(date) {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

function isoDay(date) {
  return startOfUTCDay(date).toISOString().slice(0, 10);
}

function parseDayParam(value) {
  if (!value || typeof value !== 'string') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : startOfUTCDay(d);
}

// Resolve ?range=7|30|90|180|365 or custom ?from=&to= into period bounds.
// Returns null for invalid input so the handler can answer 400.
function resolveRange(query = {}, now = new Date()) {
  const today = startOfUTCDay(now);
  let startDay;
  let days;
  let preset = null;

  if (query.from || query.to || query.range === 'custom') {
    let from = parseDayParam(query.from);
    let to = parseDayParam(query.to);
    if (!from || !to) return null;
    if (from > to) { const t = from; from = to; to = t; }
    days = Math.round((to - from) / DAY_MS) + 1;
    if (days > MAX_DAYS) { from = new Date(to.getTime() - (MAX_DAYS - 1) * DAY_MS); days = MAX_DAYS; }
    startDay = from;
    preset = 'custom';
  } else {
    const allowed = [7, 30, 90, 180, 365];
    const parsed = parseInt(String(query.range || '30'), 10);
    days = allowed.includes(parsed) ? parsed : 30;
    preset = String(days);
    startDay = new Date(today.getTime() - (days - 1) * DAY_MS);
  }

  const endExclusive = new Date(startDay.getTime() + days * DAY_MS);
  const prevStart = new Date(startDay.getTime() - days * DAY_MS);
  const granularity = days <= 31 ? 'day' : days <= 183 ? 'week' : 'month';
  return { preset, days, granularity, start: startDay, endExclusive, prevStart, prevEnd: startDay };
}

// Ordered time buckets covering [start, start + days). Monthly buckets align to
// calendar months; day/week buckets are fixed offsets from the period start.
function buildBuckets(start, days, granularity) {
  const buckets = [];
  if (granularity === 'month') {
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    const last = new Date(start.getTime() + (days - 1) * DAY_MS);
    while (cursor <= last) {
      buckets.push({
        key: `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`,
        label: cursor.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }),
        start: new Date(cursor),
      });
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    return buckets;
  }
  const stepDays = granularity === 'week' ? 7 : 1;
  for (let offset = 0; offset < days; offset += stepDays) {
    const d = new Date(start.getTime() + offset * DAY_MS);
    buckets.push({
      key: isoDay(d),
      label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      start: d,
    });
  }
  return buckets;
}

function bucketIndexFor(dayKey, start, days, granularity, buckets) {
  if (granularity === 'month') {
    const idx = buckets.findIndex((b) => b.key === dayKey.slice(0, 7));
    return idx;
  }
  const diff = Math.round((Date.parse(`${dayKey}T00:00:00Z`) - start.getTime()) / DAY_MS);
  if (diff < 0 || diff >= days) return -1;
  return granularity === 'week' ? Math.floor(diff / 7) : diff;
}

// Sum a daily-count map ({'2026-01-05': n}) into the bucket structure.
function bucketize(dailyMap, start, days, granularity, buckets) {
  const out = buckets.map(() => 0);
  for (const [dayKey, count] of Object.entries(dailyMap)) {
    const idx = bucketIndexFor(dayKey, start, days, granularity, buckets);
    if (idx >= 0 && idx < out.length) out[idx] += count;
  }
  return out;
}

function sumMap(map) {
  return Object.values(map).reduce((a, b) => a + b, 0);
}

// null = no meaningful comparison (previous period empty). 0 = both empty.
function pctChange(current, previous) {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function periodMetric(current, previous) {
  return { current, previous, changePct: pctChange(current, previous) };
}

// Daily counts via aggregation, keyed by UTC day string. Records without the
// date field are excluded by the $match (missing dates are not guessed).
async function dailyCounts(Model, dateField, start, endExclusive, match = {}) {
  const rows = await Model.aggregate([
    { $match: { ...match, [dateField]: { $gte: start, $lt: endExclusive } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: `$${dateField}` } }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]);
  const map = {};
  for (const r of rows) if (r._id) map[r._id] = r.count;
  return map;
}

// Daily counts pivoted by a status field: {'2026-01-05': {pending: n, ...}}
async function dailyCountsByStatus(Model, dateField, start, endExclusive, statuses) {
  const rows = await Model.aggregate([
    { $match: { [dateField]: { $gte: start, $lt: endExclusive } } },
    {
      $group: {
        _id: {
          day: { $dateToString: { format: '%Y-%m-%d', date: `$${dateField}` } },
          status: '$status',
        },
        count: { $sum: 1 },
      },
    },
  ]);
  const map = {};
  for (const r of rows) {
    if (!r._id.day) continue;
    if (!map[r._id.day]) map[r._id.day] = Object.fromEntries(statuses.map((s) => [s, 0]));
    if (statuses.includes(r._id.status)) map[r._id.day][r._id.status] += r.count;
  }
  return map;
}

// Lifetime breakdown: [{name, value}] ordered by the canonical enum order,
// with any unexpected legacy values appended (never silently dropped).
async function breakdown(Model, field, canonical) {
  const rows = await Model.aggregate([
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
    { $sort: { count: -1 } },
  ]);
  const byName = new Map(rows.map((r) => [String(r._id ?? 'unknown'), r.count]));
  const out = canonical.map((name) => ({ name, value: byName.get(name) || 0 }));
  for (const [name, value] of byName) {
    if (!canonical.includes(name)) out.push({ name, value });
  }
  return out;
}

async function getDashboardAnalytics(req, res) {
  try {
    const range = resolveRange(req.query);
    if (!range) {
      return res.status(400).json({ success: false, message: 'Invalid date range: provide valid from/to dates' });
    }
    const role = req.user && req.user.role ? req.user.role : 'USER';
    const isAdmin = role === 'ADMIN';
    const { start, endExclusive, prevStart, prevEnd, days, granularity } = range;
    const buckets = buildBuckets(start, days, granularity);
    const zero = async () => ({});

    const [
      careerCur, careerPrev, careerStatusDaily,
      contactCur, contactPrev,
      blogCur, blogPrev,
      trainingCur, trainingPrev,
      subscriberCur, subscriberPrev,
      jobCur, jobPrev,
      caseStudyCur, caseStudyPrev,
      userCur, userPrev,
      totalsCount, blogViewsAgg,
      careerByStatus, blogByStatus, contactByStatus, contactBySource, blogByCategory, trainingByStatus,
      blogCategories, trainingCategories, topBlogs,
    ] = await Promise.all([
      isAdmin ? dailyCounts(Career, 'createdAt', start, endExclusive) : zero(),
      isAdmin ? dailyCounts(Career, 'createdAt', prevStart, prevEnd) : zero(),
      isAdmin ? dailyCountsByStatus(Career, 'createdAt', start, endExclusive, CAREER_STATUSES) : zero(),
      isAdmin ? dailyCounts(Contact, 'createdAt', start, endExclusive) : zero(),
      isAdmin ? dailyCounts(Contact, 'createdAt', prevStart, prevEnd) : zero(),
      dailyCounts(Blog, 'createdAt', start, endExclusive),
      dailyCounts(Blog, 'createdAt', prevStart, prevEnd),
      dailyCounts(Training, 'createdAt', start, endExclusive),
      dailyCounts(Training, 'createdAt', prevStart, prevEnd),
      dailyCounts(Subscriber, 'subscribedAt', start, endExclusive),
      dailyCounts(Subscriber, 'subscribedAt', prevStart, prevEnd),
      isAdmin ? dailyCounts(Job, 'createdAt', start, endExclusive) : zero(),
      isAdmin ? dailyCounts(Job, 'createdAt', prevStart, prevEnd) : zero(),
      dailyCounts(CaseStudy, 'createdAt', start, endExclusive),
      dailyCounts(CaseStudy, 'createdAt', prevStart, prevEnd),
      isAdmin ? dailyCounts(User, 'createdAt', start, endExclusive) : zero(),
      isAdmin ? dailyCounts(User, 'createdAt', prevStart, prevEnd) : zero(),
      Promise.all([
        isAdmin ? Career.countDocuments() : 0,
        isAdmin ? Contact.countDocuments() : 0,
        isAdmin ? User.countDocuments() : 0,
        Subscriber.countDocuments(),
        Blog.countDocuments(),
        Blog.countDocuments({ status: 'published' }),
        Training.countDocuments(),
        Training.countDocuments({ status: 'published' }),
        isAdmin ? Job.countDocuments({ status: 'open' }) : 0,
        isAdmin ? Job.countDocuments({ status: 'closed' }) : 0,
        CaseStudy.countDocuments(),
        CaseStudy.countDocuments({ published: true }),
      ]),
      Blog.aggregate([{ $group: { _id: null, views: { $sum: { $ifNull: ['$views', 0] } }, likes: { $sum: { $ifNull: ['$likes', 0] } } } }]),
      isAdmin ? breakdown(Career, 'status', CAREER_STATUSES) : CAREER_STATUSES.map((name) => ({ name, value: 0 })),
      breakdown(Blog, 'status', BLOG_STATUSES),
      isAdmin ? breakdown(Contact, 'status', CONTACT_STATUSES) : CONTACT_STATUSES.map((name) => ({ name, value: 0 })),
      isAdmin
        ? Contact.aggregate([
            { $group: { _id: { $ifNull: ['$source', 'general'] }, count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 8 },
          ]).then((rows) => rows.map((r) => ({ name: String(r._id || 'general'), value: r.count })))
        : [],
      Blog.aggregate([
        { $group: { _id: '$category', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 8 },
      ]).then((rows) => rows.map((r) => ({ name: String(r._id || 'Uncategorized'), value: r.count }))),
      breakdown(Training, 'status', TRAINING_STATUSES),
      Blog.distinct('category'),
      Training.distinct('category'),
      Blog.find({ views: { $gt: 0 } })
        .select({ title: 1, slug: 1, views: 1, likes: 1, status: 1, category: 1, publishedAt: 1, createdAt: 1 })
        .sort({ views: -1 })
        .limit(5)
        .lean(),
    ]);

    const [
      applicationsTotal, contactsTotal, usersTotal, subscribersTotal,
      blogsTotal, blogsPublished, trainingsTotal, trainingsPublished,
      jobsOpen, jobsClosed, caseStudiesTotal, caseStudiesPublished,
    ] = totalsCount;

    const apps = bucketize(careerCur, start, days, granularity, buckets);
    const appsPrev = bucketize(careerPrev, prevStart, days, granularity, buckets);
    const contacts = bucketize(contactCur, start, days, granularity, buckets);
    const contactsPrev = bucketize(contactPrev, prevStart, days, granularity, buckets);
    const blogs = bucketize(blogCur, start, days, granularity, buckets);
    const trainings = bucketize(trainingCur, start, days, granularity, buckets);
    const subscribers = bucketize(subscriberCur, start, days, granularity, buckets);
    const jobs = bucketize(jobCur, start, days, granularity, buckets);
    const caseStudies = bucketize(caseStudyCur, start, days, granularity, buckets);
    const users = bucketize(userCur, start, days, granularity, buckets);

    const statusBuckets = Object.fromEntries(
      CAREER_STATUSES.map((s) => [
        s,
        bucketize(
          Object.fromEntries(Object.entries(careerStatusDaily).map(([d, v]) => [d, v[s] || 0])),
          start, days, granularity, buckets,
        ),
      ]),
    );

    const series = buckets.map((b, i) => ({
      key: b.key,
      label: b.label,
      applications: apps[i],
      applicationsPrevious: appsPrev[i],
      pending: statusBuckets.pending[i],
      reviewed: statusBuckets.reviewed[i],
      shortlisted: statusBuckets.shortlisted[i],
      rejected: statusBuckets.rejected[i],
      contacts: contacts[i],
      contactsPrevious: contactsPrev[i],
      blogs: blogs[i],
      trainings: trainings[i],
      subscribers: subscribers[i],
      jobs: jobs[i],
      users: users[i],
      caseStudies: caseStudies[i],
      contentTotal: blogs[i] + trainings[i] + caseStudies[i],
    }));

    const blogStatusMap = Object.fromEntries(blogByStatus.map((r) => [r.name, r.value]));

    return res.json({
      success: true,
      data: {
        range: {
          preset: range.preset,
          days,
          granularity,
          from: isoDay(start),
          to: isoDay(new Date(endExclusive.getTime() - DAY_MS)),
          previousFrom: isoDay(prevStart),
          previousTo: isoDay(new Date(prevEnd.getTime() - DAY_MS)),
        },
        totals: {
          applications: applicationsTotal,
          contacts: contactsTotal,
          users: usersTotal,
          subscribers: subscribersTotal,
          blogs: {
            total: blogsTotal,
            published: blogsPublished,
            draft: blogStatusMap.draft || 0,
            archived: blogStatusMap.archived || 0,
          },
          trainings: { total: trainingsTotal, published: trainingsPublished },
          jobs: { open: jobsOpen, closed: jobsClosed, total: jobsOpen + jobsClosed },
          caseStudies: { total: caseStudiesTotal, published: caseStudiesPublished },
          blogViews: blogViewsAgg[0] ? blogViewsAgg[0].views : 0,
          blogLikes: blogViewsAgg[0] ? blogViewsAgg[0].likes : 0,
          blogCategories: blogCategories.filter(Boolean).sort(),
          trainingCategories: trainingCategories.filter(Boolean).sort(),
        },
        period: {
          applications: periodMetric(sumMap(careerCur), sumMap(careerPrev)),
          contacts: periodMetric(sumMap(contactCur), sumMap(contactPrev)),
          users: periodMetric(sumMap(userCur), sumMap(userPrev)),
          blogs: periodMetric(sumMap(blogCur), sumMap(blogPrev)),
          trainings: periodMetric(sumMap(trainingCur), sumMap(trainingPrev)),
          subscribers: periodMetric(sumMap(subscriberCur), sumMap(subscriberPrev)),
          jobs: periodMetric(sumMap(jobCur), sumMap(jobPrev)),
          caseStudies: periodMetric(sumMap(caseStudyCur), sumMap(caseStudyPrev)),
        },
        series,
        breakdowns: {
          careerByStatus,
          blogByStatus,
          contactByStatus,
          contactBySource,
          blogByCategory,
          trainingByStatus,
        },
        topBlogs,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching dashboard analytics',
      error: errDetail(error),
    });
  }
}

module.exports = {
  getDashboardAnalytics,
  resolveRange,
  buildBuckets,
  bucketize,
  pctChange,
  periodMetric,
};
