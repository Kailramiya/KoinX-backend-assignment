/**
 * Matching Engine
 *
 * Strategy:
 *  1. Normalise types: TRANSFER_OUT (user) ↔ TRANSFER_IN (exchange) are the
 *     same economic event seen from opposite perspectives — they are treated as
 *     compatible during matching.
 *  2. Build candidate pairs: for every valid user transaction find every valid
 *     exchange transaction whose timestamp is within the configured window AND
 *     whose (normalised) type and asset agree.
 *  3. Score candidates by absolute quantity difference (lower = better).
 *  4. Greedily assign the best pair first, ensuring each transaction is used
 *     at most once (similar to a greedy bipartite matching).
 *  5. Classify each assigned pair:
 *       - quantity within tolerance  → matched
 *       - quantity beyond tolerance  → conflicting
 *  6. Remaining unassigned transactions → unmatched_user / unmatched_exchange.
 */

// Types that are the same event seen from different sides of a transfer
const TRANSFER_PAIRS = new Map([
  ['TRANSFER_OUT', 'TRANSFER_IN'],
  ['TRANSFER_IN', 'TRANSFER_OUT'],
]);

/**
 * Returns true if the two transaction types are compatible for matching.
 */
function typesCompatible(userType, exchType) {
  if (!userType || !exchType) return false;
  if (userType === exchType) return true;
  // Cross-perspective transfer: user TRANSFER_OUT ↔ exchange TRANSFER_IN
  return TRANSFER_PAIRS.get(userType) === exchType;
}

/**
 * Build a human-readable list of discrepancies between a matched pair.
 */
function findDiscrepancies(user, exch, timestampToleranceSeconds, quantityTolerancePct) {
  const notes = [];

  // Quantity diff
  const qDiff = Math.abs(user.quantity - exch.quantity);
  const qPct = user.quantity !== 0 ? (qDiff / user.quantity) * 100 : 0;
  if (qDiff > 0) {
    notes.push(
      `Quantity differs: user=${user.quantity} exchange=${exch.quantity} (${qPct.toFixed(4)}%)`
    );
  }

  // Timestamp diff
  const tDiffSec = Math.abs((user.timestamp - exch.timestamp) / 1000);
  if (tDiffSec > 0) {
    notes.push(`Timestamp offset: ${tDiffSec.toFixed(0)}s`);
  }

  // Type diff (cross-perspective transfer)
  if (user.type !== exch.type) {
    notes.push(`Type perspective: user=${user.type} exchange=${exch.type} (cross-perspective transfer)`);
  }

  // Price diff
  if (user.priceUsd != null && exch.priceUsd != null && user.priceUsd !== exch.priceUsd) {
    notes.push(`Price differs: user=${user.priceUsd} exchange=${exch.priceUsd}`);
  }

  // Fee diff
  if (user.fee != null && exch.fee != null && user.fee !== exch.fee) {
    notes.push(`Fee differs: user=${user.fee} exchange=${exch.fee}`);
  }

  return notes;
}

/**
 * Core matching function.
 *
 * @param {object[]} userTransactions    - valid (non-flagged) user docs
 * @param {object[]} exchTransactions    - valid (non-flagged) exchange docs
 * @param {object}   tolerances          - { timestampToleranceSeconds, quantityTolerancePct }
 * @returns {{ pairs: object[], unmatchedUser: object[], unmatchedExchange: object[] }}
 */
function match(userTransactions, exchTransactions, tolerances) {
  const { timestampToleranceSeconds, quantityTolerancePct } = tolerances;
  const tWindowMs = timestampToleranceSeconds * 1000;

  // Build all candidate pairs sorted by quantity closeness (ascending)
  const candidates = [];

  for (const u of userTransactions) {
    for (const e of exchTransactions) {
      if (!typesCompatible(u.type, e.type)) continue;
      if (u.asset !== e.asset) continue;

      const timeDiffMs = Math.abs(new Date(u.timestamp) - new Date(e.timestamp));
      if (timeDiffMs > tWindowMs) continue;

      const qDiff = Math.abs(u.quantity - e.quantity);
      // Use relative diff; if both are 0, treat as 0
      const qPct = u.quantity !== 0 ? (qDiff / u.quantity) * 100 : (e.quantity !== 0 ? 100 : 0);

      candidates.push({
        user: u,
        exch: e,
        timeDiffMs,
        qDiff,
        qPct,
        // Primary sort: within-tolerance pairs first, then by quantity closeness
        score: qPct,
      });
    }
  }

  // Sort by score ascending (best match first)
  candidates.sort((a, b) => a.score - b.score);

  const usedUser = new Set();
  const usedExch = new Set();
  const pairs = [];

  for (const candidate of candidates) {
    const uid = candidate.user._id.toString();
    const eid = candidate.exch._id.toString();

    if (usedUser.has(uid) || usedExch.has(eid)) continue;

    usedUser.add(uid);
    usedExch.add(eid);

    const withinQuantityTolerance = candidate.qPct <= quantityTolerancePct;
    const category = withinQuantityTolerance ? 'matched' : 'conflicting';

    const discrepancies = findDiscrepancies(
      { ...candidate.user, timestamp: new Date(candidate.user.timestamp) },
      { ...candidate.exch, timestamp: new Date(candidate.exch.timestamp) },
      timestampToleranceSeconds,
      quantityTolerancePct
    );

    let reason;
    if (category === 'matched') {
      reason =
        discrepancies.length === 0
          ? 'All key fields match within tolerance'
          : `Matched within tolerance. Minor discrepancies: ${discrepancies.join('; ')}`;
    } else {
      reason = `Quantity difference ${candidate.qPct.toFixed(4)}% exceeds tolerance ${quantityTolerancePct}%. Discrepancies: ${discrepancies.join('; ')}`;
    }

    pairs.push({ user: candidate.user, exch: candidate.exch, category, reason, discrepancies });
  }

  const unmatchedUser = userTransactions.filter((u) => !usedUser.has(u._id.toString()));
  const unmatchedExchange = exchTransactions.filter((e) => !usedExch.has(e._id.toString()));

  return { pairs, unmatchedUser, unmatchedExchange };
}

module.exports = { match };
