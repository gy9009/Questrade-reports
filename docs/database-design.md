# SQLite Database Design

This document defines the local SQLite storage design for Questrade Reports.

The database is a local fact store. Reports are computed views over stored facts, user settings, filters, and grouping options.

## Goals

- Persist portfolio facts for Delta Exposure, P&L, and Growth reports.
- Keep enough history to draw the Growth stacked area trend chart.
- Store user-defined risk labels.
- Keep the implementation local-first and lightweight.
- Avoid storing Questrade tokens or secrets.
- Avoid storing report output as the source of truth.

## Design Principles

### Store Facts, Not Report Rows

SQLite stores normalized facts:

- Accounts
- Daily portfolio snapshots
- Snapshot holdings
- Cash balances
- Risk labels
- Optional activities and executions cache

Reports are computed from facts:

- Delta Exposure View
- P&L Report
- Growth Report
- Market value allocation pies
- Stacked area chart series
- Report tables

This keeps report grouping flexible. For example, changing from `Symbol` to `Industry` or `Risk Label` should not require saving a new copy of the same data.

### One Snapshot Per Day

The app keeps only one snapshot per local calendar date.

Rules:

- `portfolio_snapshots.snapshot_date` is unique.
- If live data is refreshed multiple times on the same date, replace that date's snapshot with the newest copy.
- Local v1 can delete and recreate dependent snapshot rows for that date.
- Growth Report history starts from the first saved snapshot date.

### Local-Only Data

The SQLite database is local application data and should not be committed.

Recommended default path:

```text
data/questrade-reports.sqlite
```

The existing `.gitignore` already ignores `*.sqlite` and `*.sqlite3`.

## Tables

### accounts

Stores sanitized account metadata.

```sql
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  name TEXT,
  type TEXT,
  currency TEXT,
  status TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  is_manual INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  raw_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

Notes:

- `id` is the Questrade account number.
- Manual accounts, such as Questwealth accounts not returned by `/accounts`, should set `is_manual = 1`.
- `raw_json` should not include secrets.

### portfolio_snapshots

One row per local snapshot date.

```sql
CREATE TABLE portfolio_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_date TEXT NOT NULL UNIQUE,
  snapshot_at TEXT NOT NULL,
  report_currency TEXT NOT NULL,
  fx_rates_json TEXT,
  accounts_included_json TEXT NOT NULL,
  total_market_value REAL NOT NULL DEFAULT 0,
  cash_market_value REAL NOT NULL DEFAULT 0,
  invested_market_value REAL NOT NULL DEFAULT 0,
  net_deposit_withdrawal REAL,
  data_quality_warnings_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

Notes:

- `snapshot_date` should be the local date, such as `2026-05-10`.
- `snapshot_at` should be the precise timestamp.
- `net_deposit_withdrawal` may be null until activity/cash-flow logic is implemented.

### account_snapshots

Per-account totals for each snapshot.

```sql
CREATE TABLE account_snapshots (
  snapshot_id INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  account_type TEXT,
  report_currency TEXT NOT NULL,
  total_market_value REAL NOT NULL DEFAULT 0,
  cash_market_value REAL NOT NULL DEFAULT 0,
  invested_market_value REAL NOT NULL DEFAULT 0,
  currency_breakdown_json TEXT,
  warnings_json TEXT,
  PRIMARY KEY (snapshot_id, account_id),
  FOREIGN KEY (snapshot_id) REFERENCES portfolio_snapshots(id) ON DELETE CASCADE,
  FOREIGN KEY (account_id) REFERENCES accounts(id)
);
```

### snapshot_holdings

Normalized holdings and cash facts for a snapshot.

```sql
CREATE TABLE snapshot_holdings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  underlying_symbol TEXT,
  instrument_symbol TEXT,
  description TEXT,
  security_type TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 0,
  average_price REAL,
  current_price REAL,
  market_value_original REAL NOT NULL DEFAULT 0,
  currency_original TEXT NOT NULL,
  market_value_report_currency REAL NOT NULL DEFAULT 0,
  open_pnl REAL,
  closed_pnl REAL,
  direct_market_value REAL,
  option_delta_market_value REAL,
  total_exposure_value REAL,
  industry TEXT,
  risk_label TEXT,
  option_type TEXT,
  option_expiry TEXT,
  option_strike REAL,
  contract_multiplier REAL,
  option_delta REAL,
  warnings_json TEXT,
  raw_json TEXT,
  FOREIGN KEY (snapshot_id) REFERENCES portfolio_snapshots(id) ON DELETE CASCADE,
  FOREIGN KEY (account_id) REFERENCES accounts(id)
);
```

Notes:

- Stocks, options, ETFs, and cash all live in this table.
- Cash rows should use symbols like `CASH-USD` and `CASH-CAD`.
- For P&L Report, option `market_value_original` should represent option premium market value.
- For Delta Exposure View, option delta fields support derived equivalent-position calculations.
- Report rows should be computed from this table, not stored here.

Recommended indexes:

```sql
CREATE INDEX idx_snapshot_holdings_snapshot ON snapshot_holdings(snapshot_id);
CREATE INDEX idx_snapshot_holdings_symbol ON snapshot_holdings(symbol);
CREATE INDEX idx_snapshot_holdings_underlying ON snapshot_holdings(underlying_symbol);
CREATE INDEX idx_snapshot_holdings_security_type ON snapshot_holdings(security_type);
CREATE INDEX idx_snapshot_holdings_risk_label ON snapshot_holdings(risk_label);
```

### risk_labels

User-defined risk labels by underlying symbol.

```sql
CREATE TABLE risk_labels (
  underlying_symbol TEXT PRIMARY KEY,
  risk_label TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

Rules:

- Stock positions use their own ticker as `underlying_symbol`.
- Option positions default to the risk label of their underlying symbol.
- Unlabeled holdings should render as `Unlabeled` or `Uncategorized`.

### account_activity_cache

Optional cache for Questrade activities.

```sql
CREATE TABLE account_activity_cache (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL,
  trade_date TEXT,
  transaction_date TEXT,
  settlement_date TEXT,
  symbol TEXT,
  symbol_id INTEGER,
  description TEXT,
  currency TEXT,
  quantity REAL,
  price REAL,
  gross_amount REAL,
  commission REAL,
  net_amount REAL,
  type TEXT,
  raw_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES accounts(id)
);
```

Use cases:

- More complete closed P&L attribution.
- Dividends, interest, fees, commissions, deposits, withdrawals.
- Movement / lifecycle table for Growth Report.

Recommended indexes:

```sql
CREATE INDEX idx_activity_account_date ON account_activity_cache(account_id, transaction_date);
CREATE INDEX idx_activity_symbol ON account_activity_cache(symbol);
CREATE INDEX idx_activity_type ON account_activity_cache(type);
```

### execution_cache

Optional cache for Questrade executions.

```sql
CREATE TABLE execution_cache (
  execution_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  symbol TEXT,
  symbol_id INTEGER,
  quantity REAL,
  side TEXT,
  price REAL,
  timestamp TEXT,
  total_cost REAL,
  commission REAL,
  raw_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES accounts(id)
);
```

Use cases:

- Trade-level audit.
- Rebuilding cost basis or realized P&L.
- Explaining Growth Report changes.

## Snapshot Upsert Flow

When the user refreshes live data:

1. Fetch accounts.
2. Fetch positions and balances for selected or known accounts.
3. Normalize stocks, options, ETFs, and cash into fact rows.
4. Apply current risk labels.
5. Convert market values using the selected or configured FX rates.
6. Compute snapshot totals.
7. Start a SQLite transaction.
8. Find an existing `portfolio_snapshots` row for today's `snapshot_date`.
9. If one exists, delete dependent `account_snapshots` and `snapshot_holdings` rows.
10. Insert or update the `portfolio_snapshots` row.
11. Insert fresh `account_snapshots`.
12. Insert fresh `snapshot_holdings`.
13. Commit.

Local v1 can use delete-and-reinsert for dependent rows because only one copy per day is retained.

## Report Computation

### Delta Exposure View

Computed from:

- latest `snapshot_holdings`
- `risk_labels`
- selected accounts
- grouping option
- report currency

Do not store Delta Exposure report rows.

### P&L Report

Computed from:

- latest `snapshot_holdings`
- optional `account_activity_cache`
- optional `execution_cache`
- `risk_labels`
- selected accounts
- instrument/underlying aggregation mode
- grouping option

Do not store P&L report rows.

### Growth Report

Computed from:

- historical `portfolio_snapshots`
- `account_snapshots`
- `snapshot_holdings`
- `risk_labels` depending on historical-label strategy

Do not store chart series as source data.

## Open Decisions

- Whether historical Growth grouping should use labels frozen at snapshot time or current risk labels reapplied to old facts.
- Whether activities and executions should be cached immediately or only when P&L attribution needs them.
- Whether snapshot currency should always be one configured report currency or store both CAD and USD converted values.
- Whether short positions should be represented as negative market value in Growth Report or netted into related long exposure.
- Exact migration tool or in-house schema version table.

## Migration Strategy

Start simple:

```text
src/db/schema.sql
src/db/migrations/001_initial.sql
```

Add a schema version table when the first migration is implemented:

```sql
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);
```

For local v1, migrations can run automatically at startup before the web server accepts requests.
