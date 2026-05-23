const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse');
const Transaction = require('../models/Transaction');
const { normalizeAsset } = require('../utils/assetNormalizer');

const VALID_TYPES = new Set(['BUY', 'SELL', 'TRANSFER_IN', 'TRANSFER_OUT']);

const USER_CSV = path.resolve(__dirname, '../../data/user_transactions.csv');
const EXCHANGE_CSV = path.resolve(__dirname, '../../data/exchange_transactions.csv');

/**
 * Parse a CSV file into raw row objects.
 */
function parseCsv(filePath) {
  return new Promise((resolve, reject) => {
    const rows = [];
    fs.createReadStream(filePath)
      .pipe(
        parse({
          columns: true,
          skip_empty_lines: true,
          trim: true,
          relax_column_count: true,
        })
      )
      .on('data', (row) => rows.push(row))
      .on('error', reject)
      .on('end', () => resolve(rows));
  });
}

/**
 * Validate and normalise a raw CSV row. Returns { doc, flagReasons }.
 */
function validateRow(raw, seenIds, source) {
  const flagReasons = [];

  const transactionId = raw['transaction_id'] || raw['transactionId'] || '';
  const rawTimestamp = raw['timestamp'] || '';
  const rawType = (raw['type'] || '').trim().toUpperCase();
  const rawAsset = (raw['asset'] || '').trim();
  const rawQuantity = raw['quantity'] || '';
  const rawPriceUsd = raw['price_usd'] || raw['priceUsd'] || '';
  const rawFee = raw['fee'] || '';
  const note = raw['note'] || '';

  // --- transaction_id ---
  if (!transactionId) {
    flagReasons.push('Missing transaction_id');
  }

  // --- duplicate detection ---
  if (transactionId && seenIds.has(transactionId)) {
    flagReasons.push(`Duplicate transaction_id: ${transactionId}`);
  } else if (transactionId) {
    seenIds.add(transactionId);
  }

  // --- timestamp ---
  let timestamp = null;
  if (!rawTimestamp) {
    flagReasons.push('Missing timestamp');
  } else {
    const parsed = new Date(rawTimestamp);
    if (isNaN(parsed.getTime())) {
      flagReasons.push(`Malformed timestamp: "${rawTimestamp}"`);
    } else {
      timestamp = parsed;
    }
  }

  // --- type ---
  if (!rawType) {
    flagReasons.push('Missing transaction type');
  } else if (!VALID_TYPES.has(rawType)) {
    flagReasons.push(`Unknown transaction type: "${rawType}"`);
  }

  // --- asset ---
  const asset = normalizeAsset(rawAsset);
  if (!rawAsset) {
    flagReasons.push('Missing asset');
  }

  // --- quantity ---
  let quantity = null;
  if (rawQuantity === '' || rawQuantity === null || rawQuantity === undefined) {
    flagReasons.push('Missing quantity');
  } else {
    const q = parseFloat(rawQuantity);
    if (isNaN(q)) {
      flagReasons.push(`Non-numeric quantity: "${rawQuantity}"`);
    } else if (q < 0) {
      flagReasons.push(`Negative quantity: ${q}`);
    } else {
      quantity = q;
    }
  }

  // --- price_usd (optional but warn if missing) ---
  let priceUsd = null;
  if (rawPriceUsd !== '') {
    const p = parseFloat(rawPriceUsd);
    if (!isNaN(p)) priceUsd = p;
  }

  // --- fee ---
  let fee = null;
  if (rawFee !== '') {
    const f = parseFloat(rawFee);
    if (!isNaN(f)) fee = f;
  }

  const flagged = flagReasons.length > 0;

  const doc = {
    transactionId,
    timestamp,
    type: VALID_TYPES.has(rawType) ? rawType : null,
    asset,
    quantity,
    priceUsd,
    fee,
    note,
    raw: {
      transactionId,
      timestamp: rawTimestamp,
      type: raw['type'] || '',
      asset: rawAsset,
      quantity: rawQuantity,
      priceUsd: rawPriceUsd,
      fee: rawFee,
      note,
    },
    flagged,
    flagReasons,
    isDuplicate: flagReasons.some((r) => r.startsWith('Duplicate')),
  };

  return doc;
}

/**
 * Ingest both CSVs into MongoDB for a given runId.
 * Returns { userDocs, exchangeDocs } — the saved Mongoose documents.
 */
async function ingest(runId) {
  const [userRows, exchangeRows] = await Promise.all([
    parseCsv(USER_CSV),
    parseCsv(EXCHANGE_CSV),
  ]);

  const seenUserIds = new Set();
  const seenExchangeIds = new Set();

  const userDocs = userRows.map((row) => ({
    runId,
    source: 'user',
    ...validateRow(row, seenUserIds, 'user'),
  }));

  const exchangeDocs = exchangeRows.map((row) => ({
    runId,
    source: 'exchange',
    ...validateRow(row, seenExchangeIds, 'exchange'),
  }));

  await Transaction.insertMany([...userDocs, ...exchangeDocs]);

  const saved = await Transaction.find({ runId }).lean();
  const userTransactions = saved.filter((t) => t.source === 'user');
  const exchangeTransactions = saved.filter((t) => t.source === 'exchange');

  return { userTransactions, exchangeTransactions };
}

module.exports = { ingest };
