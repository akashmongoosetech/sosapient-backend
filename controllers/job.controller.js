const Job = require('../models/job.model');
const { generateUniqueSlug } = Job;
const { sanitizeRichField } = require('../utils/sanitizeRichHtml');
const { invalidateResource } = require('../middleware/cache');

// Rich-text job fields: sanitize untrusted editor HTML before persistence.
const RICH_FIELDS = ['description', 'requirements', 'responsibilities', 'benefits'];

function sanitizeJobFields(picked) {
  for (const key of RICH_FIELDS) {
    if (picked[key] !== undefined) picked[key] = sanitizeRichField(picked[key]);
  }
  return picked;
}

function errMessage(error, fallback) {
  return process.env.NODE_ENV === 'production' ? fallback : (error.message || fallback);
}

const JOB_FIELDS = ['title', 'department', 'location', 'type', 'experience', 'description', 'salary', 'requirements', 'responsibilities', 'benefits', 'status', 'slug'];
function pickJob(body = {}) {
  const out = {};
  for (const k of JOB_FIELDS) {
    if (body[k] !== undefined) out[k] = body[k];
  }
  return out;
}

// Create a new job posting
const createJob = async (req, res) => {
  try {
    const job = await Job.create(sanitizeJobFields(pickJob(req.body)));
    // Invalidate job cache so next GET returns fresh data.
    void invalidateResource('jobs');
    void invalidateResource('dashboard');
    res.status(201).json({ success: true, data: job });
  } catch (error) {
    res.status(400).json({ success: false, message: errMessage(error, 'Error creating job') });
  }
};

// Get all job postings
const getAllJobs = async (req, res) => {
  try {
    const { status } = req.query;
    const filter = {};
    if (status === 'open' || status === 'closed') filter.status = status;
    const page = Math.min(Math.max(parseInt(req.query.page, 10) || 1, 1), 1000);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    // List view excludes large rich-text arrays (description, requirements,
    // responsibilities, benefits) — detail endpoint returns the full document.
    const JOB_LIST_PROJ = 'title department location type salary experience status slug createdAt';
    const [jobs, total] = await Promise.all([
      Job.find(filter)
        .select(JOB_LIST_PROJ)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Job.countDocuments(filter)
    ]);
    res.json({ success: true, data: jobs, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    res.status(500).json({ success: false, message: errMessage(error, 'Error fetching jobs') });
  }
};

// Get single job (supports Mongo _id for backward compat + slug for SEO URLs)
const getJobById = async (req, res) => {
  try {
    const key = String(req.params.id || '').trim();
    let job = null;
    if (/^[0-9a-fA-F]{24}$/.test(key)) {
      job = await Job.findById(key);
    }
    if (!job) {
      job = await Job.findOne({ slug: key.toLowerCase() });
    }
    if (!job) return res.status(404).json({ success: false, message: 'Job not found' });
    res.json({ success: true, data: job });
  } catch (error) {
    res.status(500).json({ success: false, message: errMessage(error, 'Error fetching job') });
  }
};

// Update job
const updateJob = async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) return res.status(404).json({ success: false, message: 'Job not found' });

    const updated = sanitizeJobFields(pickJob(req.body));
    Object.assign(job, updated);

    // Regenerate slug if title changed, ensuring uniqueness
    if (updated.title && updated.title !== job.title) {
      job.slug = await generateUniqueSlug(Job, updated.title, job._id);
    }

    await job.save();
    // Invalidate job cache so next GET returns fresh data.
    void invalidateResource('jobs');
    void invalidateResource('dashboard');
    res.json({ success: true, data: job });
  } catch (error) {
    res.status(400).json({ success: false, message: errMessage(error, 'Error updating job') });
  }
};

// Delete job
const deleteJob = async (req, res) => {
  try {
    const job = await Job.findByIdAndDelete(req.params.id);
    if (!job) return res.status(404).json({ success: false, message: 'Job not found' });
    // Invalidate job cache so next GET returns fresh data.
    void invalidateResource('jobs');
    void invalidateResource('dashboard');
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, message: errMessage(error, 'Error deleting job') });
  }
};

module.exports = { createJob, getAllJobs, getJobById, updateJob, deleteJob };


