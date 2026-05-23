const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema(
  {
    runId: { type: String, required: true, index: true },
    source: { type: String, enum: ['user', 'exchange'], required: true },

    // Raw fields as parsed from CSV
    raw: {
      transactionId: { type: String },
      timestamp: { type: String },
      type: { type: String },
      asset: { type: String },
      quantity: { type: String },
      priceUsd: { type: String },
      fee: { type: String },
      note: { type: String },
    },

    // Normalized / parsed fields used for matching
    transactionId: { type: String },
    timestamp: { type: Date },
    type: { type: String },          // normalized type
    asset: { type: String },         // normalized asset (e.g. BTC, ETH)
    quantity: { type: Number },
    priceUsd: { type: Number },
    fee: { type: Number },
    note: { type: String },

    // Data quality
    flagged: { type: Boolean, default: false },
    flagReasons: { type: [String], default: [] },

    // Duplicate detection
    isDuplicate: { type: Boolean, default: false },
  },
  { timestamps: true }
);

transactionSchema.index({ runId: 1, source: 1 });
transactionSchema.index({ runId: 1, flagged: 1 });

module.exports = mongoose.model('Transaction', transactionSchema);
