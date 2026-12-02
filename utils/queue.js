// Durable email job queue (MongoDB-backed outbox).
//
// enqueueEmailJob inserts a job record into MongoDB BEFORE the API returns.
// The API never reports success unless the job is durably recorded.
//
// No Redis dependency. No in-memory queue fallback. BullMQ is NOT used because
// Upstash Free Tier is Redis REST (HTTP), incompatible with BullMQ's ioredis.

const crypto = require('crypto');
const EmailJob = require('../models/EmailJob');

// Exponential backoff delays (ms): 5s, 15s, 45s, 2min, 6min
const BACKOFF_DELAYS_MS = [5000, 15000, 45000, 120000, 360000];

function nextAttemptAt(attempts) {
  const delay = attempts < BACKOFF_DELAYS_MS.length
    ? BACKOFF_DELAYS_MS[attempts]
    : BACKOFF_DELAYS_MS[BACKOFF_DELAYS_MS.length - 1];
  return new Date(Date.now() + delay);
}

// Enqueue a durable email job. Returns the job record.
// Throws if the job could not be durably recorded (caller should return 500).
async function enqueueEmailJob({ type, payload, idempotencyKey, maxAttempts = 5 }) {
  const jobId = crypto.randomUUID();
  const job = new EmailJob({
    jobId,
    type,
    payload,
    idempotencyKey,
    status: 'pending',
    attempts: 0,
    maxAttempts,
    nextAttemptAt: new Date(),
    createdAt: new Date()
  });
  await job.save();
  return job;
}

module.exports = { enqueueEmailJob, EmailJob };
