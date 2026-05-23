const mongoose = require('mongoose');

const runSchema = new mongoose.Schema(
  {
    runId: { type: String, required: true, unique: true, index: true },
    status: {
      type: String,
      enum: ['pending', 'running', 'completed', 'failed'],
      default: 'pending',
    },
    config: {
      timestampToleranceSeconds: { type: Number, required: true },
      quantityTolerancePct: { type: Number, required: true },
    },
    summary: {
      matched: { type: Number, default: 0 },
      conflicting: { type: Number, default: 0 },
      unmatchedUser: { type: Number, default: 0 },
      unmatchedExchange: { type: Number, default: 0 },
      flaggedUser: { type: Number, default: 0 },
      flaggedExchange: { type: Number, default: 0 },
      totalUser: { type: Number, default: 0 },
      totalExchange: { type: Number, default: 0 },
    },
    errorMessage: { type: String },
    completedAt: { type: Date },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Run', runSchema);
