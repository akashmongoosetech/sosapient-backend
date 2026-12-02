const Career = require('../models/career.model');
const { isHoneypotFilled } = require('../utils/honeypot');
const { invalidateResource } = require('../middleware/cache');
const { enqueueEmailJob } = require('../utils/queue');

function errMsg(error, fallback) {
  return process.env.NODE_ENV === 'production' ? fallback : (error.message || fallback);
}
const CAREER_FIELDS = ['name', 'email', 'phone', 'position', 'experience', 'currentCompany', 'expectedSalary', 'noticePeriod', 'currentAddress', 'city', 'state', 'country', 'linkedinUrl', 'coverLetter'];
function pickCareer(body = {}) {
  const out = {};
  for (const k of CAREER_FIELDS) {
    if (body[k] !== undefined) out[k] = body[k];
  }
  return out;
}
function stripResume(doc) {
  const obj = doc && typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  // Delivery provider codes are operational detail and stay server-side; the
  // caller receives the status summary in `delivery` instead.
  delete obj.emailDelivery;
  return { ...obj, resume: obj.resume ? { filename: obj.resume.filename, contentType: obj.resume.contentType } : undefined };
}

// Create new career application
const createCareer = async (req, res) => {
  try {
    if (isHoneypotFilled(req.body)) {
      return res.status(201).json({ success: true });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Resume file is required' });
    }

    const careerData = {
      ...pickCareer(req.body),
      resume: {
        data: req.file.buffer,
        contentType: req.file.mimetype,
        filename: req.file.originalname
      },
      status: 'pending'
    };

    const career = await Career.create(careerData);

    // The application is stored. Email is delivered asynchronously via a
    // durable job — a delivery problem never undoes the saved application or
    // is reported as a submission failure.
    const idempotencyKey = `career-${career._id}`;
    await enqueueEmailJob({
      type: 'career',
      payload: { career },
      idempotencyKey,
      maxAttempts: 5
    });

    // Invalidate dashboard cache so next summary fetch returns fresh stats.
    void invalidateResource('dashboard');

    res.status(201).json({
      success: true,
      data: stripResume(career),
      delivery: { visitor: 'queued', admin: 'queued' }
    });
  } catch (error) {
    // A validation failure is the caller's fault; anything else (a dropped
    // connection, a storage error) is ours. Reporting both as 400 told clients
    // to fix their input when retrying was the right move.
    const invalid = error && error.name === 'ValidationError';
    res.status(invalid ? 400 : 500).json({
      success: false,
      message: invalid ? 'Please check the form and try again.' : errMsg(error, 'Error creating career application')
    });
  }
};

// Get all career applications
const getAllCareers = async (req, res) => {
  try {
    const page = Math.min(Math.max(parseInt(req.query.page, 10) || 1, 1), 1000);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    // Single aggregation: count + paginated fetch in one query. Returns plain
    // objects (no Mongoose hydration overhead), equivalent to .lean().
    const facetResult = await Career.aggregate([
      { $sort: { createdAt: -1 } },
      {
        $facet: {
          metadata: [{ $count: 'total' }],
          data: [
            { $skip: (page - 1) * limit },
            { $limit: limit },
            // Exclude binary resume buffer from list responses — only the
            // detail/download endpoints return it.
            { $project: { 'resume.data': 0 } }
          ],
        },
      },
    ]).allowDiskUse(true);
    const metadata = facetResult[0]?.metadata[0] || { total: 0 };
    const total = metadata.total;
    const careers = facetResult[0]?.data || [];
    res.status(200).json({
      success: true,
      data: careers,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: errMsg(error, 'Error fetching career applications')
    });
  }
};

// Get single career application
const getCareer = async (req, res) => {
  try {
    const career = await Career.findById(req.params.id).select('-resume.data').lean();
    if (!career) {
      return res.status(404).json({
        success: false,
        message: 'Career application not found'
      });
    }
    res.status(200).json({
      success: true,
      data: career
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: errMsg(error, 'Error fetching career application')
    });
  }
};

// Update career application status
const updateCareer = async (req, res) => {
  try {
    const allowed = ['pending', 'reviewed', 'shortlisted', 'rejected'];
    if (req.body.status && !allowed.includes(req.body.status)) {
      return res.status(400).json({ success: false, message: 'Invalid status value' });
    }
    const career = await Career.findByIdAndUpdate(
      req.params.id,
      { status: req.body.status },
      { new: true, runValidators: true }
    ).select('-resume.data');
    if (!career) {
      return res.status(404).json({
        success: false,
        message: 'Career application not found'
      });
    }
    // Invalidate dashboard cache so next summary fetch returns fresh stats.
    void invalidateResource('dashboard');
    res.status(200).json({
      success: true,
      data: career
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: errMsg(error, 'Error updating career application')
    });
  }
};

// Delete career application
const deleteCareer = async (req, res) => {
  try {
    const career = await Career.findByIdAndDelete(req.params.id);
    if (!career) {
      return res.status(404).json({
        success: false,
        message: 'Career application not found'
      });
    }
    // Invalidate dashboard cache so next summary fetch returns fresh stats.
    void invalidateResource('dashboard');
    res.status(200).json({
      success: true,
      message: 'Career application deleted successfully'
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: errMsg(error, 'Error deleting career application')
    });
  }
};

module.exports = {
  createCareer,
  getAllCareers,
  getCareer,
  updateCareer,
  deleteCareer
}; 