// Durable email job store (MongoDB-backed outbox).
//
// This is the durable queue for non-critical email delivery. Jobs are inserted
// into MongoDB BEFORE the API returns 201, so the API never reports success
// unless the job is durably recorded. A separate worker process polls this
// collection and sends emails via Brevo.
//
// S3: No in-memory queue fallback — MongoDB is the durable store.
// S4: No BullMQ — Upstash Free Tier is Redis REST, incompatible with BullMQ's
//     ioredis requirement.
//
// Schema fields:
//   jobId         - unique stable job id (uuidv4)
//   type          - 'contact' | 'career' | 'enrollment'
//   payload       - all data needed to send the email (recipient, template, etc.)
//   idempotencyKey - unique key to prevent duplicate email sends
//   status        - 'pending' | 'sent' | 'failed' | 'dead'
//   attempts      - number of delivery attempts
//   maxAttempts   - max attempts before dead-letter
//   nextAttemptAt - when to retry (for exponential backoff)
//   error         - last error code/message
//   createdAt     - job creation timestamp
//   processedAt   - when the job reached terminal state

const mongoose = require('mongoose');

const emailJobSchema = new mongoose.Schema({
  jobId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    maxlength: [128, 'Job ID is too long']
  },
  type: {
    type: String,
    enum: ['contact', 'career', 'enrollment'],
    required: true,
    index: true
  },
  payload: {
    type: mongoose.Schema.Types.Mixed,
    required: true
  },
  idempotencyKey: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    maxlength: [128, 'Idempotency key is too long'],
    index: true
  },
  status: {
    type: String,
    enum: ['pending', 'sent', 'failed', 'dead'],
    default: 'pending',
    index: true
  },
  attempts: {
    type: Number,
    default: 0,
    min: [0, 'Attempts cannot be negative']
  },
  maxAttempts: {
    type: Number,
    default: 5,
    min: [1, 'Max attempts must be at least 1']
  },
  nextAttemptAt: {
    type: Date,
    default: Date.now,
    index: true
  },
  error: {
    code: String,
    message: String,
    at: Date
  },
  createdAt: {
    type: Date,
    default: Date.now,
    immutable: true
  },
  processedAt: {
    type: Date
  }
}, { timestamps: false });

// Compound index for worker polling: pending jobs ordered by nextAttemptAt.
emailJobSchema.index({ status: 1, nextAttemptAt: 1 });
// Index for idempotency lookups.
emailJobSchema.index({ idempotencyKey: 1 }, { unique: true });

module.exports = mongoose.model('EmailJob', emailJobSchema);
