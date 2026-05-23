const { v4: uuidv4 } = require('uuid');
const Run = require('../models/Run');
const Report = require('../models/Report');
const { ingest } = require('./ingestion');
const { match } = require('./matcher');
const config = require('../config');

/**
 * Serialize a Mongoose / lean transaction document into a plain object
 * suitable for embedding in a report entry.
 */
function serializeTx(tx) {
  if (!tx) return null;
  return {
    _id: tx._id,
    transactionId: tx.transactionId,
    timestamp: tx.timestamp,
    type: tx.type,
    asset: tx.asset,
    quantity: tx.quantity,
    priceUsd: tx.priceUsd,
    fee: tx.fee,
    note: tx.note,
    flagged: tx.flagged,
    flagReasons: tx.flagReasons,
    raw: tx.raw,
  };
}

/**
 * Run the full reconciliation pipeline.
 *
 * @param {object} overrides - optional tolerance overrides from the request body
 * @returns {string} runId
 */
async function runReconciliation(overrides = {}) {
  const runId = uuidv4();

  const tolerances = {
    timestampToleranceSeconds:
      overrides.timestampToleranceSeconds ?? config.defaults.timestampToleranceSeconds,
    quantityTolerancePct:
      overrides.quantityTolerancePct ?? config.defaults.quantityTolerancePct,
  };

  // Create the run record
  await Run.create({
    runId,
    status: 'running',
    config: tolerances,
  });

  try {
    // 1. Ingest both CSVs
    const { userTransactions, exchangeTransactions } = await ingest(runId);

    // 2. Separate valid from flagged transactions
    const validUser = userTransactions.filter((t) => !t.flagged);
    const validExchange = exchangeTransactions.filter((t) => !t.flagged);
    const flaggedUser = userTransactions.filter((t) => t.flagged);
    const flaggedExchange = exchangeTransactions.filter((t) => t.flagged);

    // 3. Run the matching engine
    const { pairs, unmatchedUser, unmatchedExchange } = match(validUser, validExchange, tolerances);

    // 4. Build report documents
    const reportDocs = [];

    // Matched & conflicting pairs
    for (const pair of pairs) {
      reportDocs.push({
        runId,
        category: pair.category,
        reason: pair.reason,
        userTransaction: serializeTx(pair.user),
        exchangeTransaction: serializeTx(pair.exch),
        discrepancies: pair.discrepancies,
      });
    }

    // Unmatched user-only
    for (const tx of unmatchedUser) {
      reportDocs.push({
        runId,
        category: 'unmatched_user',
        reason: 'No matching exchange transaction found within the configured tolerances',
        userTransaction: serializeTx(tx),
        exchangeTransaction: null,
        discrepancies: [],
      });
    }

    // Unmatched exchange-only
    for (const tx of unmatchedExchange) {
      reportDocs.push({
        runId,
        category: 'unmatched_exchange',
        reason: 'No matching user transaction found within the configured tolerances',
        userTransaction: null,
        exchangeTransaction: serializeTx(tx),
        discrepancies: [],
      });
    }

    // Flagged user transactions (cannot participate in matching)
    for (const tx of flaggedUser) {
      reportDocs.push({
        runId,
        category: 'unmatched_user',
        reason: `Flagged during ingestion — excluded from matching. Issues: ${tx.flagReasons.join('; ')}`,
        userTransaction: serializeTx(tx),
        exchangeTransaction: null,
        discrepancies: [],
      });
    }

    // Flagged exchange transactions
    for (const tx of flaggedExchange) {
      reportDocs.push({
        runId,
        category: 'unmatched_exchange',
        reason: `Flagged during ingestion — excluded from matching. Issues: ${tx.flagReasons.join('; ')}`,
        userTransaction: null,
        exchangeTransaction: serializeTx(tx),
        discrepancies: [],
      });
    }

    await Report.insertMany(reportDocs);

    // 5. Compute summary
    const summary = {
      matched: pairs.filter((p) => p.category === 'matched').length,
      conflicting: pairs.filter((p) => p.category === 'conflicting').length,
      unmatchedUser: unmatchedUser.length + flaggedUser.length,
      unmatchedExchange: unmatchedExchange.length + flaggedExchange.length,
      flaggedUser: flaggedUser.length,
      flaggedExchange: flaggedExchange.length,
      totalUser: userTransactions.length,
      totalExchange: exchangeTransactions.length,
    };

    await Run.updateOne(
      { runId },
      { status: 'completed', summary, completedAt: new Date() }
    );
  } catch (err) {
    await Run.updateOne(
      { runId },
      { status: 'failed', errorMessage: err.message, completedAt: new Date() }
    );
    throw err;
  }

  return runId;
}

module.exports = { runReconciliation };
