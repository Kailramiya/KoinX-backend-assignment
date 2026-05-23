const mongoose = require('mongoose');

// Embeds the original transaction data alongside matching metadata
const reportSchema = new mongoose.Schema(
  {
    runId: { type: String, required: true, index: true },

    category: {
      type: String,
      enum: ['matched', 'conflicting', 'unmatched_user', 'unmatched_exchange'],
      required: true,
      index: true,
    },

    reason: { type: String, required: true },

    // Snapshot of the user transaction (null for exchange-only rows)
    userTransaction: { type: mongoose.Schema.Types.Mixed, default: null },

    // Snapshot of the exchange transaction (null for user-only rows)
    exchangeTransaction: { type: mongoose.Schema.Types.Mixed, default: null },

    // Field-level discrepancies found between the two sides
    discrepancies: { type: [String], default: [] },
  },
  { timestamps: true }
);

reportSchema.index({ runId: 1, category: 1 });

module.exports = mongoose.model('Report', reportSchema);
