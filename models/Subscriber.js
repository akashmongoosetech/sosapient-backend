const mongoose = require('mongoose');

const subscriberSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true
  },
  subscribedAt: {
    type: Date,
    default: Date.now
  },
  status: {
    type: String,
    enum: ['active', 'unsubscribed'],
    default: 'active'
  }
});

module.exports = mongoose.model('Subscriber', subscriberSchema);

subscriberSchema.index({ subscribedAt: -1 });
subscriberSchema.index({ email: 1 }, { unique: true });
subscriberSchema.index({ status: 1, subscribedAt: -1 });