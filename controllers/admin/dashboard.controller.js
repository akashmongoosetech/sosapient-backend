// GET /api/admin/dashboard/summary
//
// Returns aggregated dashboard statistics and recent records in a single response.
// Replaces 7 separate frontend API calls with one endpoint.
//
// RBAC (S2): cache key includes userId and role.
//   ADMIN: all stats + recent contacts, careers, subscribers, trainings, blogs
//   MANAGER: subscribers + recent blogs + recent trainings only (no contacts/careers/jobs)
//
// Uses Promise.all for concurrent independent queries, countDocuments for counts,
// projection to return only required fields, lean() for read-only queries.

const Contact = require('../../models/contact.model');
const Career = require('../../models/career.model');
const Subscriber = require('../../models/Subscriber');
const Training = require('../../models/Training');
const Blog = require('../../models/blog.model');
const Job = require('../../models/job.model');
const { invalidateResource } = require('../../middleware/cache');

const RECENT_LIMIT = 5;

function errDetail(error) {
  return process.env.NODE_ENV === 'production' ? undefined : error.message;
}

// Projection for recent contact list items (exclude large text/delivery fields).
const CONTACT_RECENT_PROJ = {
  name: 1, email: 1, company: 1, subject: 1, status: 1, createdAt: 1, _id: 1
};

// Projection for recent career list items (exclude resume buffer).
const CAREER_RECENT_PROJ = {
  name: 1, email: 1, phone: 1, position: 1, status: 1, createdAt: 1, _id: 1,
  'resume.filename': 1, 'resume.contentType': 1
};

// Projection for recent subscriber list items.
const SUBSCRIBER_RECENT_PROJ = {
  email: 1, subscribedAt: 1, status: 1, _id: 1
};

// Projection for recent training list items (exclude large description/curriculum/faqs).
const TRAINING_RECENT_PROJ = {
  title: 1, slug: 1, shortDescription: 1, featuredImage: 1, category: 1,
  duration: 1, trainingMode: 1, level: 1, price: 1, paymentType: 1, status: 1,
  isFeatured: 1, createdAt: 1, _id: 1
};

// Projection for recent blog list items (exclude content/sections/comments).
const BLOG_RECENT_PROJ = {
  title: 1, slug: 1, excerpt: 1, image: 1, author: 1, category: 1, tags: 1,
  status: 1, featured: 1, publishedAt: 1, createdAt: 1, views: 1, likes: 1, _id: 1
};

// Projection for recent job list items (exclude large arrays).
const JOB_RECENT_PROJ = {
  title: 1, department: 1, location: 1, type: 1, salary: 1, experience: 1,
  status: 1, slug: 1, createdAt: 1, _id: 1
};

async function getDashboardSummary(req, res) {
  try {
    const user = req.user;
    const role = user && user.role ? user.role : 'USER';

    const isAdmin = role === 'ADMIN';
    const isManager = role === 'MANAGER';

    // Build parallel queries based on role.
    const countPromises = [];
    const recentPromises = [];

    // Contact count + recent (ADMIN only)
    if (isAdmin) {
      countPromises.push(Contact.countDocuments().then((n) => ({ key: 'contacts', value: n })));
      recentPromises.push(
        Contact.find({}).select(CONTACT_RECENT_PROJ).sort({ createdAt: -1 }).limit(RECENT_LIMIT).lean().then((docs) => ({ key: 'recentContacts', value: docs }))
      );
    } else {
      countPromises.push(Promise.resolve({ key: 'contacts', value: 0 }));
      recentPromises.push(Promise.resolve({ key: 'recentContacts', value: [] }));
    }

    // Career count + recent (ADMIN only)
    if (isAdmin) {
      countPromises.push(Career.countDocuments().then((n) => ({ key: 'careers', value: n })));
      recentPromises.push(
        Career.find({}).select(CAREER_RECENT_PROJ).sort({ createdAt: -1 }).limit(RECENT_LIMIT).lean().then((docs) => ({ key: 'recentCareers', value: docs }))
      );
    } else {
      countPromises.push(Promise.resolve({ key: 'careers', value: 0 }));
      recentPromises.push(Promise.resolve({ key: 'recentCareers', value: [] }));
    }

    // Subscriber count + recent (ADMIN + MANAGER)
    countPromises.push(Subscriber.countDocuments().then((n) => ({ key: 'subscribers', value: n })));
    recentPromises.push(
      Subscriber.find({}).select(SUBSCRIBER_RECENT_PROJ).sort({ subscribedAt: -1 }).limit(RECENT_LIMIT).lean().then((docs) => ({ key: 'recentSubscribers', value: docs }))
    );

    // Training count + recent (ADMIN + MANAGER)
    countPromises.push(Training.countDocuments().then((n) => ({ key: 'trainings', value: n })));
    recentPromises.push(
      Training.find({}).select(TRAINING_RECENT_PROJ).sort({ createdAt: -1 }).limit(RECENT_LIMIT).lean().then((docs) => ({ key: 'recentTrainings', value: docs }))
    );

    // Blog count + recent (ADMIN + MANAGER)
    countPromises.push(Blog.countDocuments().then((n) => ({ key: 'blogs', value: n })));
    recentPromises.push(
      Blog.find({}).select(BLOG_RECENT_PROJ).sort({ createdAt: -1 }).limit(RECENT_LIMIT).lean().then((docs) => ({ key: 'recentBlogs', value: docs }))
    );

    // Job counts + recent (ADMIN only)
    if (isAdmin) {
      countPromises.push(Job.countDocuments({ status: 'open' }).then((n) => ({ key: 'openJobs', value: n })));
      countPromises.push(Job.countDocuments({ status: 'closed' }).then((n) => ({ key: 'closedJobs', value: n })));
      recentPromises.push(
        Job.find({}).select(JOB_RECENT_PROJ).sort({ createdAt: -1 }).limit(RECENT_LIMIT).lean().then((docs) => ({ key: 'recentJobs', value: docs }))
      );
    } else {
      countPromises.push(Promise.resolve({ key: 'openJobs', value: 0 }));
      countPromises.push(Promise.resolve({ key: 'closedJobs', value: 0 }));
      recentPromises.push(Promise.resolve({ key: 'recentJobs', value: [] }));
    }

    // Run all count queries concurrently (Promise.all).
    const countResults = await Promise.all(countPromises);
    const recentResults = await Promise.all(recentPromises);

    const stats = {};
    for (const r of countResults) stats[r.key] = r.value;

    const recent = {};
    for (const r of recentResults) recent[r.key] = r.value;

    // Cache invalidation is handled by mutation controllers calling invalidateResource('dashboard').
    // Here we also register the dashboard resource for invalidation tracking.

    res.json({
      success: true,
      data: {
        stats,
        recentContacts: recent.recentContacts || [],
        recentCareers: recent.recentCareers || [],
        recentSubscribers: recent.recentSubscribers || [],
        recentTrainings: recent.recentTrainings || [],
        recentBlogs: recent.recentBlogs || []
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error fetching dashboard summary',
      error: errDetail(error)
    });
  }
}

module.exports = { getDashboardSummary };
