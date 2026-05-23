const express = require('express');
const router = express.Router();
const Run = require('../models/Run');
const Report = require('../models/Report');
const { runReconciliation } = require('../services/reconciler');

/**
 * POST /reconcile
 * Trigger a new reconciliation run.
 * Optional body: { timestampToleranceSeconds, quantityTolerancePct }
 */
router.post('/reconcile', async (req, res, next) => {
  try {
    const overrides = {};
    if (req.body.timestampToleranceSeconds != null) {
      const val = Number(req.body.timestampToleranceSeconds);
      if (isNaN(val) || val < 0) {
        return res.status(400).json({ error: 'timestampToleranceSeconds must be a non-negative number' });
      }
      overrides.timestampToleranceSeconds = val;
    }
    if (req.body.quantityTolerancePct != null) {
      const val = Number(req.body.quantityTolerancePct);
      if (isNaN(val) || val < 0) {
        return res.status(400).json({ error: 'quantityTolerancePct must be a non-negative number' });
      }
      overrides.quantityTolerancePct = val;
    }

    const runId = await runReconciliation(overrides);
    const run = await Run.findOne({ runId }).lean();

    return res.status(201).json({
      message: 'Reconciliation completed',
      runId,
      status: run.status,
      summary: run.summary,
      config: run.config,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /report/:runId
 * Full reconciliation report (as JSON or CSV via ?format=csv).
 */
router.get('/report/:runId', async (req, res, next) => {
  try {
    const run = await Run.findOne({ runId: req.params.runId }).lean();
    if (!run) return res.status(404).json({ error: 'Run not found' });

    const entries = await Report.find({ runId: req.params.runId }).lean();

    if (req.query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="report-${run.runId}.csv"`);
      return res.send(entriesToCsv(entries));
    }

    return res.json({ runId: run.runId, config: run.config, summary: run.summary, entries });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /report/:runId/summary
 * Just the counts.
 */
router.get('/report/:runId/summary', async (req, res, next) => {
  try {
    const run = await Run.findOne({ runId: req.params.runId }).lean();
    if (!run) return res.status(404).json({ error: 'Run not found' });

    return res.json({
      runId: run.runId,
      status: run.status,
      config: run.config,
      summary: run.summary,
      completedAt: run.completedAt,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /report/:runId/unmatched
 * Only unmatched_user and unmatched_exchange entries.
 */
router.get('/report/:runId/unmatched', async (req, res, next) => {
  try {
    const run = await Run.findOne({ runId: req.params.runId }).lean();
    if (!run) return res.status(404).json({ error: 'Run not found' });

    const entries = await Report.find({
      runId: req.params.runId,
      category: { $in: ['unmatched_user', 'unmatched_exchange'] },
    }).lean();

    if (req.query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="unmatched-${run.runId}.csv"`
      );
      return res.send(entriesToCsv(entries));
    }

    return res.json({ runId: run.runId, unmatched: entries });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// CSV export helper
// ---------------------------------------------------------------------------

function flattenTx(prefix, tx) {
  if (!tx) {
    return {
      [`${prefix}_id`]: '',
      [`${prefix}_timestamp`]: '',
      [`${prefix}_type`]: '',
      [`${prefix}_asset`]: '',
      [`${prefix}_quantity`]: '',
      [`${prefix}_price_usd`]: '',
      [`${prefix}_fee`]: '',
      [`${prefix}_note`]: '',
      [`${prefix}_flagged`]: '',
      [`${prefix}_flag_reasons`]: '',
    };
  }
  return {
    [`${prefix}_id`]: tx.transactionId || '',
    [`${prefix}_timestamp`]: tx.timestamp ? new Date(tx.timestamp).toISOString() : '',
    [`${prefix}_type`]: tx.type || (tx.raw && tx.raw.type) || '',
    [`${prefix}_asset`]: tx.asset || (tx.raw && tx.raw.asset) || '',
    [`${prefix}_quantity`]: tx.quantity != null ? tx.quantity : (tx.raw && tx.raw.quantity) || '',
    [`${prefix}_price_usd`]: tx.priceUsd != null ? tx.priceUsd : (tx.raw && tx.raw.priceUsd) || '',
    [`${prefix}_fee`]: tx.fee != null ? tx.fee : (tx.raw && tx.raw.fee) || '',
    [`${prefix}_note`]: tx.note || '',
    [`${prefix}_flagged`]: tx.flagged ? 'true' : 'false',
    [`${prefix}_flag_reasons`]: tx.flagReasons ? tx.flagReasons.join(' | ') : '',
  };
}

function entriesToCsv(entries) {
  if (entries.length === 0) return '';

  const rows = entries.map((e) => ({
    category: e.category,
    reason: e.reason,
    discrepancies: (e.discrepancies || []).join(' | '),
    ...flattenTx('user', e.userTransaction),
    ...flattenTx('exchange', e.exchangeTransaction),
  }));

  const headers = Object.keys(rows[0]);
  const escape = (v) => {
    const s = String(v == null ? '' : v);
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const lines = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => escape(r[h])).join(',')),
  ];
  return lines.join('\n');
}

module.exports = router;
