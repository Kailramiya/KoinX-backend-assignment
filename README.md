# KoinX Transaction Reconciliation Engine

A production-grade Node.js service that ingests two CSV datasets (user-exported and exchange-exported crypto transactions), matches them using a configurable tolerance engine, and produces a structured reconciliation report.

---

## Tech Stack

| Layer | Choice |
|---|---|
| Runtime | Node.js (v18+) |
| Framework | Express |
| Database | MongoDB via Mongoose |
| CSV Parsing | csv-parse |
| ID generation | uuid |

---

## Setup

### Prerequisites

- Node.js ≥ 18
- MongoDB running locally (default port 27017) or any accessible MongoDB URI

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

Copy `.env.example` to `.env` and adjust values as needed:

```bash
cp .env.example .env
```

```env
PORT=3000
MONGODB_URI=mongodb://localhost:27017/koinx_reconciliation

TIMESTAMP_TOLERANCE_SECONDS=300   # ±5 minutes
QUANTITY_TOLERANCE_PCT=0.01       # ±0.01 %
```

### 3. Start the server

```bash
npm start          # production
npm run dev        # with nodemon (auto-reload)
```

---

## API Reference

### `POST /reconcile`

Triggers a reconciliation run. Optionally override tolerances per-request.

**Request body (all optional):**

```json
{
  "timestampToleranceSeconds": 300,
  "quantityTolerancePct": 0.01
}
```

**Response:**

```json
{
  "message": "Reconciliation completed",
  "runId": "uuid-...",
  "status": "completed",
  "summary": {
    "matched": 17,
    "conflicting": 1,
    "unmatchedUser": 5,
    "unmatchedExchange": 3,
    "flaggedUser": 4,
    "flaggedExchange": 0,
    "totalUser": 25,
    "totalExchange": 25
  },
  "config": { "timestampToleranceSeconds": 300, "quantityTolerancePct": 0.01 }
}
```

---

### `GET /report/:runId`

Full reconciliation report. Add `?format=csv` to download as CSV.

---

### `GET /report/:runId/summary`

Returns only the counts (matched, conflicting, unmatched).

---

### `GET /report/:runId/unmatched`

Returns only unmatched rows with the reason for each. Supports `?format=csv`.

---

## Project Structure

```
src/
├── app.js                  # Express entry point + MongoDB connection
├── config/index.js         # Env-driven configuration
├── models/
│   ├── Run.js              # Reconciliation run metadata
│   ├── Transaction.js      # Parsed + validated transactions
│   └── Report.js           # Per-entry reconciliation results
├── services/
│   ├── ingestion.js        # CSV parsing, validation, normalisation
│   ├── matcher.js          # Bipartite matching algorithm
│   └── reconciler.js       # Orchestration: ingest → match → report
├── routes/
│   └── reconcile.js        # REST API handlers + CSV export
└── utils/
    ├── assetNormalizer.js  # Canonical ticker mapping (bitcoin → BTC)
    └── csvExporter.js      # (stub, logic lives in routes)
data/
├── user_transactions.csv
└── exchange_transactions.csv
```

---

## Data Quality Issues Handled

The following data quality issues were intentionally embedded in the sample CSVs and are handled by the ingestion service. Affected rows are **never silently dropped** — they are stored with `flagged: true` and a `flagReasons` array, and appear in the report as `unmatched_user` / `unmatched_exchange` with an explanation.

| Row | Issue | Handling |
|---|---|---|
| USR-001 (row 17) | Duplicate `transaction_id` | Flagged: `Duplicate transaction_id: USR-001` |
| USR-018 | Malformed timestamp (`2024-03-09T`) | Flagged: `Malformed timestamp` |
| USR-019 | Negative quantity (`-0.1`) | Flagged: `Negative quantity` |
| USR-024 | Missing timestamp + missing type | Flagged: two reasons listed |
| USR-005 | Asset written as `bitcoin` | Normalised → `BTC` before matching |

---

## Matching Algorithm

The engine uses a **greedy bipartite matching** approach:

1. **Candidate generation** — for every valid user transaction, find all exchange transactions where:
   - Asset matches after normalisation (case-insensitive, alias-aware)
   - Type is compatible (same type, or `TRANSFER_OUT` ↔ `TRANSFER_IN` cross-perspective)
   - Timestamp is within `TIMESTAMP_TOLERANCE_SECONDS`

2. **Scoring** — each candidate pair is scored by relative quantity difference (%).

3. **Greedy assignment** — pairs are sorted by score ascending (best first). The algorithm assigns pairs greedily, ensuring each transaction is used at most once.

4. **Classification**:
   - Quantity difference ≤ `QUANTITY_TOLERANCE_PCT` → **matched**
   - Quantity difference > `QUANTITY_TOLERANCE_PCT` → **conflicting**
   - No candidate found → **unmatched_user** / **unmatched_exchange**

### Transfer perspective mapping

`TRANSFER_OUT` (user perspective) and `TRANSFER_IN` (exchange perspective) represent the *same* economic event. The engine maps them as compatible types automatically.

---

## Key Design Decisions

### Why MongoDB?

Transactions and report entries have a flexible schema (optional fields like `price_usd`, free-form `note`, variable-length `flagReasons`). MongoDB fits naturally. Each reconciliation run is isolated by `runId`, making it easy to query, re-run, and compare runs.

### Why greedy matching instead of optimal (Hungarian algorithm)?

For real-world crypto datasets the greedy approach is sufficient: transactions are largely unique by (timestamp, asset, quantity) and the number of ambiguous candidates is small. The greedy algorithm is O(n²) in the worst case vs O(n³) for optimal, and is far easier to audit and debug in production.

### Tolerance as request-body overrides

Matching tolerances can be changed per-request without restarting the server. This lets ops teams re-run reconciliation with tighter or looser tolerances without a deploy.

### Flagged rows stay in the report

Dropped rows are invisible and dangerous — they hide data quality issues. Every flagged row appears in the report as an unmatched entry with an explicit reason, making data problems visible to the reconciliation operator.

### CSV export

Both `/report/:runId` and `/report/:runId/unmatched` support `?format=csv`. The CSV flattens both sides of each pair into a single row, making it easy to open in Excel or feed into a downstream system.
