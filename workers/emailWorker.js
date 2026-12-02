// Email worker — polls the EmailJob collection and sends emails via Brevo.
//
// Runs as a setInterval poller inside the server process (single instance).
// For multi-instance deployments, each instance polls independently — pending
// jobs are claimed atomically via findOneAndUpdate so no job is processed twice.
//
// S3: Durable MongoDB outbox — no in-memory queue.
// Jobs are retried with exponential backoff; dead-lettered after maxAttempts.

const EmailJob = require('../models/EmailJob');
const { sendTransactionalEmail, EmailConfigError, EmailSendError } = require('../utils/brevo');
const emailTemplates = require('../utils/emailTemplates');

const POLL_INTERVAL_MS = parseInt(process.env.SYNC_POLL_INTERVAL_MS || '2000', 10);
const BATCH_SIZE = 10;

let pollerTimer = null;
let isProcessing = false;

// Build a Brevo message from a job payload.
function buildMessage(type, payload) {
  const sender = {
    email: String(process.env.BREVO_SENDER_EMAIL || '').trim(),
    name: String(process.env.BREVO_SENDER_NAME || 'SoSapient').trim()
  };

  if (type === 'contact') {
    const { contact, adminTo, visitorEmail } = payload;
    return emailTemplates.contactAdminEmail(contact, { mailbox: sender.email });
  }
  if (type === 'career') {
    const { career, adminTo } = payload;
    return emailTemplates.careerAdminEmail(career, { mailbox: sender.email });
  }
  if (type === 'enrollment') {
    const { enrollment, training } = payload;
    return emailTemplates.enrollmentAdminEmail(enrollment, training, sender.email);
  }
  return null;
}

// Send a single email job via Brevo.
async function sendJob(job) {
  const { type, payload } = job;
  const message = buildMessage(type, payload);
  if (!message) {
    throw new Error(`Unknown email job type: ${type}`);
  }

  const result = await sendTransactionalEmail({
    to: message.to || payload.to,
    toName: message.toName,
    subject: message.subject,
    html: message.html,
    text: message.text,
    replyTo: message.replyTo,
    sender: message.sender
  });
  return result;
}

// Process one pending email job.
async function processJob() {
  // Atomically claim the next pending job whose nextAttemptAt <= now.
  const job = await EmailJob.findOneAndUpdate(
    {
      status: 'pending',
      nextAttemptAt: { $lte: new Date() }
    },
    {
      $set: { status: 'processing' }
    },
    { sort: { nextAttemptAt: 1 }, new: true }
  );

  if (!job) return false; // no job to process

  try {
    await sendJob(job);
    job.status = 'sent';
    job.processedAt = new Date();
    await job.save();
    return true;
  } catch (error) {
    job.attempts = (job.attempts || 0) + 1;

    if (error instanceof EmailConfigError) {
      // Not configured — dead-letter immediately, no retry.
      job.status = 'dead';
      job.error = { code: error.code, message: error.message, at: new Date() };
      job.processedAt = new Date();
      await job.save();
      return true;
    }

    if (error instanceof EmailSendError && !error.retryable) {
      // Permanent failure — dead-letter.
      job.status = 'dead';
      job.error = { code: error.code, message: error.message, at: new Date() };
      job.processedAt = new Date();
      await job.save();
      return true;
    }

    // Retryable failure — schedule retry with exponential backoff.
    if (job.attempts >= job.maxAttempts) {
      job.status = 'dead';
      job.error = { code: error.code || 'send-failed', message: error.message, at: new Date() };
      job.processedAt = new Date();
    } else {
      job.status = 'pending';
      job.nextAttemptAt = nextAttemptAt(job.attempts);
      job.error = { code: error.code || 'send-failed', message: error.message, at: new Date() };
    }
    await job.save();
    return true;
  }
}

// Process a batch of pending jobs.
async function processBatch() {
  if (isProcessing) return;
  isProcessing = true;
  try {
    let processed = 0;
    do {
      processed = await processJob();
    } while (processed);
  } finally {
    isProcessing = false;
  }
}

// Start the poller. Safe to call multiple times — only one timer runs.
function startPoller() {
  if (pollerTimer) return;
  // Process immediately on start, then at the configured interval.
  void processBatch();
  pollerTimer = setInterval(() => {
    void processBatch();
  }, POLL_INTERVAL_MS);
  if (pollerTimer.unref) pollerTimer.unref();
}

function stopPoller() {
  if (pollerTimer) {
    clearInterval(pollerTimer);
    pollerTimer = null;
  }
}

function isPollerRunning() {
  return pollerTimer !== null;
}

module.exports = { startPoller, stopPoller, isPollerRunning, processBatch };
