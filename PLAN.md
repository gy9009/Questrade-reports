# Questrade Portfolio Reports Plan

## Goal

Build a local-first reporting tool that connects to the Questrade REST API with read-only access, extracts portfolio positions across multiple accounts, and displays aggregated exposure reports. Version 1 runs locally in this repository, while keeping the architecture portable enough to move later to a cloud service with mobile access.

## Version 1 Priorities

1. Securely connect to Questrade with read-only API access.
2. Refresh and retain API credentials safely.
3. Fetch positions for multiple Questrade accounts.
4. Allow reports to include one account, several selected accounts, or all accounts.
5. Aggregate positions by underlying security.
6. Provide a Delta Exposure View for maintaining underlying-equivalent exposure across stocks and options.
7. For options, calculate equivalent underlying position and delta-adjusted market exposure, then combine that exposure with direct stock holdings.
8. Allow holdings to be assigned to custom categories such as industry, risk factor, strategy, geography, or any user-defined grouping.
9. Reserve report surfaces for P&L and portfolio growth analysis.

## Key Product Flows

### Authentication And Token Refresh

Questrade uses token-based authentication. The tool should treat the user-provided refresh token as a secret and never commit it to source control.

Local version:

- Store secrets in a local `.env` file or OS-backed secret store.
- Add `.env` to `.gitignore`.
- Load secrets at runtime only.
- Store refreshed access tokens only in memory when possible.
- If token persistence is required, store it outside the repository or encrypt it.
- Log authentication events without logging tokens.

Cloud-ready direction:

- Move secrets to a managed secret store.
- Use server-side token refresh jobs or refresh-on-demand.
- Keep all Questrade calls server-side.
- Never expose Questrade tokens to the browser or mobile client.
- Add per-user secret isolation if the tool ever supports more than one user.

Open questions:

- Confirm Questrade refresh token lifetime and rotation behavior.
- Decide whether local v1 should persist refreshed tokens or simply refresh when the app starts.
- Decide whether local v1 uses `.env` only or a platform secret manager.

### Account Selection

The app should fetch all accessible accounts and present account filters:

- All accounts.
- Single account.
- Multiple selected accounts.
- Optional grouping by account type if available from Questrade, such as TFSA, RRSP, margin, cash, or other labels returned by the API.

Reports should always show which accounts are included.

### Position Fetching

For each selected account:

- Fetch current positions.
- Normalize symbols, descriptions, quantities, average cost, market price, market value, currency, and security type.
- Preserve source account metadata so the same data can be shown per-account or aggregated.
- Cache API responses briefly during a session to avoid unnecessary repeated calls.

Potential normalized position fields:

```text
account_id
account_name
account_type
symbol
underlying_symbol
security_type
quantity
market_price
market_value
currency
is_option
option_type
option_expiry
option_strike
option_delta
delta_exposure_quantity
delta_exposure_market_value
source_payload
```

### Currency Normalization

Reports should support CAD or USD as the display currency.

Required behavior:

- Keep original position currency.
- Convert each position market value into the selected report currency.
- Use a reliable FX source.
- Clearly show the FX timestamp used.

Local v1 options:

- Use Questrade account/market data if available.
- Use a configurable external FX API.
- Use manually configured CAD/USD rates as an initial fallback.

Cloud-ready direction:

- Server-side FX refresh with cached rates.
- Store historical FX snapshots if later reports need point-in-time accuracy.

### Stock Exposure Aggregation

For direct equity positions:

```text
exposure_value = quantity * latest_stock_price
```

Use Questrade market value when it is available and trustworthy, but keep quantity and price so calculations can be audited.

Aggregation key:

- Prefer normalized underlying symbol.
- Include exchange or currency if needed to avoid symbol collisions.
- For Canadian interlisted securities, decide whether CAD and USD listings should be combined or shown separately.

### Holding Categorization

The tool should support user-defined category assignments so the same portfolio can be viewed through different lenses.

Examples:

- Industry: technology, financials, energy, health care.
- Risk factor: growth, value, dividend, defensive, high beta.
- Strategy: core holding, hedge, income, speculative, cash-like.
- Geography: Canada, United States, international, emerging markets.
- Asset class: individual stock, ETF, option delta exposure, cash.

Category rules should be flexible:

- Assign categories by symbol, such as `AAPL -> Technology`.
- Assign categories by ETF, such as `QQQ -> US Large Cap Growth`.
- Assign categories by underlying symbol, so AAPL stock and AAPL option delta exposure can share the same category.
- Support multiple category dimensions at once, such as both `industry` and `risk_factor`.
- Include an "Uncategorized" bucket for holdings without a rule.
- Allow category rules to be edited locally without changing code.

Local v1 storage options:

- A checked-in sample config file with fake examples.
- A real local config file ignored by Git, such as `categories.local.json`.
- Later, a database-backed category editor in the UI.

Category rule draft:

```text
symbol
underlying_symbol
category_dimension
category_name
priority
notes
```

Important details:

- Category assignment should happen after positions are normalized and option exposure is mapped to its underlying symbol.
- One holding may have different labels across category dimensions.
- Pie charts and growth charts should both use the same category mapping logic.
- ETFs can be treated either as a single ETF position or expanded into constituent exposure later if ETF look-through data is added.

### Option Delta Exposure

Options should be converted into equivalent underlying exposure before aggregation.

Formula:

```text
delta_exposure_quantity = option_delta * contract_count * contract_multiplier
delta_exposure_value = delta_exposure_quantity * underlying_stock_price
```

For standard equity options:

```text
contract_multiplier = 100
```

Example:

```text
10 AAPL call contracts, delta 0.3
delta_exposure_quantity = 0.3 * 10 * 100 = 300 AAPL-equivalent shares
delta_exposure_value = 300 * AAPL stock price
```

Then:

```text
total_AAPL_exposure = direct_AAPL_stock_value + AAPL_option_delta_exposure_value
```

Important details:

- Calls usually have positive delta.
- Puts usually have negative delta.
- Short options invert exposure through negative quantity or position direction.
- The system should preserve both raw option market value and delta exposure value, because they answer different reporting questions.
- If Questrade does not provide option Greeks, the first version needs a fallback plan before option exposure can be trusted.

Fallback options for missing delta:

- Show options in a separate "missing delta" bucket.
- Let the user manually enter delta values.
- Integrate a market data source that provides option Greeks.
- Estimate Greeks with a pricing model later, using underlying price, strike, expiry, rate, dividend yield, and implied volatility.

## Reports

The product should be organized around three report surfaces:

1. Delta Exposure View.
2. P&L Report.
3. Growth Report.

Every report surface should include both:

- A graph for high-level visual understanding.
- A table for auditable detail and drill-down.

The app should also include a separate Risk Label Management page so the user can define and maintain custom risk labels used by report category filters.

### Delta Exposure View

Purpose:

- Help maintain and rebalance underlying-equivalent exposure across direct stock holdings and option positions.
- Treat options as leveraged exposure to their underlying security rather than as standalone premium value.
- Answer: "How many equivalent shares do I effectively own or short for each underlying symbol?"

Primary aggregation grain:

- One row per underlying `Symbol`.
- Stock positions use their own ticker as the symbol.
- Option positions use their underlying ticker as the symbol.
- Multiple stock, call, and put positions on the same underlying roll up into the same symbol row.

Primary graph:

- Pie chart.
- Slice size is based on Delta Exposure View `Delta Nominal`, which is `Equivalent Position * Current Price`, converted into selected report currency.
- Pie grouping options:
  - `Symbol`: slice by underlying symbol.
  - `Industry`: slice by industry label from Questrade symbol metadata or local category rules.
  - `Risk Label`: slice by user-defined risk label maintained in the Risk Label Management page.
- Pie chart should support net exposure by default, with a later option to view gross exposure if short exposure makes net slices misleading.
- Hover or tap should show label, market value, percentage, equivalent position where applicable, and contributing accounts.

Primary table:

- One row per underlying symbol by default.
- Table rows should remain auditable even when the pie chart is grouped by Industry or Risk Label.

Core columns:

```text
Symbol
Equivalent Position
Current Price
Delta Nominal
```

Column definitions:

- `Symbol`: underlying exposure symbol.
  - For stock: stock ticker itself, such as `AAPL`.
  - For option: underlying ticker, such as `AAPL` for an AAPL call or put.
- `Equivalent Position`: underlying-equivalent share quantity.
  - For stock: share quantity.
  - For option: `option quantity * contract multiplier * option delta`.
  - Standard equity option multiplier defaults to `100`.
  - Signed quantities should be preserved, so short positions and negative deltas reduce or invert exposure.
- `Current Price`: current price of the underlying symbol, not the option premium.
- `Delta Nominal`: `Equivalent Position * Current Price`.

Example:

```text
100 AAPL shares
Equivalent Position = 100

5 AAPL call contracts, delta 0.40
Equivalent Position = 5 * 100 * 0.40 = 200

Total AAPL Equivalent Position = 300
Delta Nominal = 300 * AAPL current price
```

Important distinctions:

- This view shows delta-adjusted exposure, not liquidation value.
- Option premium market value should be preserved as supporting detail, but it is not the main exposure value.
- `Delta Nominal` in this view is delta-adjusted underlying notional exposure.
- Cash may be shown separately as cash exposure but should not be confused with equity delta exposure.

Required filters:

- Account selection: one, multiple, or all accounts.
- Report currency: USD or CAD for converted market value.
- Pie grouping mode: Symbol, Industry, or Risk Label.
- Include or exclude cash from totals.
- Show long, short, or net exposure.

Suggested interactions:

- Sort by absolute market value, net equivalent position, or symbol.
- Expand a symbol row to show contributing stock and option legs.
- Show option leg detail: contract symbol, expiry, strike, call/put, quantity, delta, multiplier, option premium market value.
- Highlight missing option delta values.
- Allow manual delta override until a reliable option Greeks source is integrated.

Data requirements:

- Stock quantity and current underlying price.
- Option quantity, contract multiplier, option delta, and underlying current price.
- Underlying symbol mapping for every option.
- Account metadata for account filtering.
- FX rates for converting exposure values into the selected report currency.

Data-quality rules:

- If option delta is missing, the option leg should not silently use premium value as delta exposure.
- Missing delta should be displayed as a warning and excluded from equivalent-position totals unless the user provides an override.
- If underlying price is missing, equivalent position can still be shown but market value should be marked incomplete.

### P&L Report

Purpose:

- Show current market value, open P&L, and closed P&L across selected accounts.
- Keep stock and option rows auditable while allowing chart aggregation by underlying symbol.
- Include cash so the report's total market value matches the selected accounts' total account value as closely as Questrade data allows.

Primary graph: Market Value Allocation Pie

- Pie chart.
- Pie chart total market value should equal the total market value of all selected accounts, including cash.
- Slice size is based on market value, not P&L.
- For stocks, market value means `current price * share quantity`, converted into selected report currency.
- For options, market value should use Questrade `currentMarketValue` when available. If calculated manually, use `current option premium * option contract quantity * contract multiplier`.
- Cash should appear as cash slices, such as `CASH-USD` and `CASH-CAD`, unless the user excludes cash.
- Pie grouping options:
  - `Symbol`.
  - `Industry`.
  - `Risk Label`.
  - Account or strategy can be added later.
- Symbol grouping must support both:
  - Instrument mode: stock positions and option contracts remain separate slices or rows.
  - Underlying Symbol mode: stock and option market values roll up under the underlying symbol, such as combining AAPL stock and AAPL options into one AAPL slice.
- P&L metrics should be available in the table and tooltip, but they should not drive the default pie size.
- The UI should avoid labeling this graph as a "P&L pie" because the slice size is market value allocation, not profit/loss.

Primary table: P&L Detail Table

Core columns:

```text
Symbol
Option Details
Quantity
Average Price
Current Price
Market Value
Open P&L
Closed P&L
```

Column definitions:

- `Symbol`: underlying symbol.
  - For stock: stock ticker itself.
  - For option: option underlying ticker.
- `Option Details`: option-specific detail; blank for stocks and cash.
  - Should include maturity and strike.
  - Can later include call/put and full contract symbol.
- `Quantity`: actual stock share quantity or option contract quantity.
- `Average Price`: Questrade average entry price or calculated cost basis per unit.
- `Current Price`: current stock price or option premium price, depending on the row.
- `Market Value`: current position market value.
  - For stocks, calculate as `Current Price * Quantity` or use Questrade `currentMarketValue`.
  - For options, use Questrade `currentMarketValue` when available. If calculating manually, use `Current Option Premium * Quantity * Contract Multiplier`.
  - This is different from Delta Exposure View, where option market value is based on underlying-equivalent exposure.
- `Open P&L`: unrealized/open P&L from current holdings.
- `Closed P&L`: realized/closed P&L from closed quantity or account activity data.

Cash rows:

- Cash should be included.
- Cash symbol should be `CASH-USD`, `CASH-CAD`, or equivalent.
- Cash option details should be blank.
- Cash quantity can equal cash amount.
- Cash current price can be `1`.
- Cash market value equals cash amount in its original currency before report-currency conversion.
- Cash open and closed P&L should normally be blank or `0` unless FX P&L is explicitly calculated later.

Required filters and controls:

- Account selection: one, multiple, or all accounts.
- Report currency: USD or CAD.
- Include or exclude cash.
- Pie grouping: Symbol, Industry, or Risk Label.
- Symbol aggregation mode:
  - Instrument.
  - Underlying Symbol.

Initial questions:

- Whether `Closed P&L` should initially use Questrade position `closedPnl` or be rebuilt from account activities.
- How should dividends and interest be attributed?
- Should CAD/USD FX movement be separated from security performance?
- How to represent negative market values or short positions in a pie chart without misleading the user.

Storage notes:

- Current P&L can start from Questrade positions fields such as current market value, average entry price, open P&L, and closed P&L.
- More complete closed P&L, dividends, interest, fees, commissions, and FX attribution may require saving or backfilling account activities and executions.
- A lightweight SQLite database should eventually store fetched activities/executions so P&L can be audited and recalculated without repeatedly hitting Questrade.

### Growth Report

Purpose:

- Show portfolio accounting market value growth over time.
- Show how portfolio composition changes over time.
- Preserve cash as part of total portfolio value, so closed positions disappear from their position area and appear as increased cash area when proceeds remain in the account.
- Use persisted snapshots instead of recalculating old dates with current prices or current FX rates.

Primary graph: Portfolio Market Value Stacked Area Trend

- X-axis: date or timestamp.
- Y-axis: total accounting market value in selected report currency.
- Visual type: stacked area chart.
- Total stack height equals total selected-account market value, including positions and cash.
- Each area represents the selected grouping's market value contribution.
- If a position is closed, its area should disappear from future snapshots and the resulting cash should appear in the cash area.
- Short exposure is not expected to be uncovered. If short exposure exists, it should offset the corresponding long stock or underlying market value rather than being shown as a separate uncovered short area.

Grouping options:

- `Underlying Symbol`: group stock and related options by underlying symbol.
- `Instrument / Contract`: show stock instruments and option contracts separately.
- `Industry`: group by industry category.
- `Risk Label`: group by user-defined risk label.
- Cash should always be represented as one or more cash groups unless excluded.

Value basis:

- Use accounting market value, not delta exposure.
- Stock value should use current stock market value.
- Option value should use option premium market value.
- Cash value should use account cash balances.
- Delta-adjusted exposure belongs in Delta Exposure View, not Growth Report.

Questrade historical data limitations:

- Questrade positions and balances endpoints provide current snapshots.
- Questrade activities and executions can help reconstruct past trades and cash movements, but they are not a direct historical portfolio valuation endpoint.
- Therefore Growth Report should not depend on Questrade returning historical account valuation directly.
- Local snapshots are required for reliable Growth Report history from the date the app starts tracking.
- Backfilling history from activities/executions and historical market prices can be considered later, but it is more complex and may be incomplete, especially for historical option premiums and FX.

Primary table: Snapshot Summary Table

Purpose:

- Help read the overall trend chart and distinguish investment performance from cash flows.

Columns:

```text
Date
Total Market Value
Cash Market Value
Invested Market Value
Period Change $
Period Change %
Cumulative Change $
Cumulative Change %
Net Deposit / Withdrawal
Accounts Included
Snapshot Warnings
```

Secondary table: Group Breakdown Table

Purpose:

- Match the selected stacked-area grouping and explain each area's contribution.

Columns:

```text
Date
Group
Market Value
Portfolio %
Period Change $
Period Change %
Account(s)
```

Optional table: Movement / Lifecycle Table

Purpose:

- Explain why areas appear, disappear, or move into cash.

Columns:

```text
Date
Symbol / Contract
Action
Quantity Change
Market Value Change
Cash Change
Reason
```

Possible reasons:

```text
Buy
Sell
Closed
Expired
Assignment
Dividend
Deposit
Withdrawal
FX
Price Change
```

Snapshot persistence:

- Use SQLite for local v1.
- Save normalized fact data whenever the user manually refreshes live data.
- Keep only one snapshot per local calendar date.
- If the user refreshes multiple times on the same day, replace that day's snapshot with the newest copy.
- Later, add scheduled daily snapshot capture while the app is running.
- Store normalized positions, cash balances, account totals, FX rates, category labels, risk labels, and warnings for each daily snapshot.
- Do not store Delta Exposure, P&L, or Growth report rows as the source of truth; compute report views from stored facts.
- Historical category/risk-label handling must be explicit: either store labels as they were at snapshot time or recalculate old snapshots with current labels and communicate that choice in the UI.

### Risk Label Management Page

Purpose:

- Let the user define custom risk labels for each position or underlying symbol directly in the UI.
- Make user-defined risk labels available as a category option in Delta Exposure View, P&L Report, and Growth Report.

Primary table/editor:

- One row per underlying symbol or position.
- Show symbol, description, security type, current accounts, industry, and current risk label.
- Allow editing the risk label from a dropdown or free-text field.
- Allow creating new risk labels without editing code.

Data model:

```text
symbol
underlying_symbol
risk_label
notes
updated_at
```

Rules:

- For stock, risk label can be assigned by stock ticker.
- For option, risk label should default to the underlying symbol's risk label.
- If multiple positions share the same underlying, they should share the same default risk label unless explicitly overridden later.
- Unlabeled holdings should appear as `Unlabeled` or `Uncategorized`.

Persistence:

- Local v1 should store labels in SQLite with the rest of the local report data.
- Later versions can add change history and cloud sync if needed.

### Supporting Tables

Position table:

- Raw positions by account.
- Original currency and market value.
- Converted market value.
- Option delta data when applicable.

Aggregated exposure table:

- Underlying symbol.
- Direct stock exposure.
- Option delta exposure.
- Total exposure.
- Percent of portfolio.
- Currency conversion used.

Data quality table:

- Missing prices.
- Missing option deltas.
- Unknown currencies.
- Unrecognized option metadata.
- Failed account fetches.
- Uncategorized holdings.
- Missing historical snapshots.

Category assignment table:

- Symbol or underlying symbol.
- Category dimension.
- Category name.
- Rule source.
- Last updated date.

Growth snapshot summary table:

- Snapshot date.
- Account filter.
- Report currency.
- Total market value.
- Cash market value.
- Invested market value.
- Period change.
- Cumulative change.
- Net deposit or withdrawal.
- Snapshot warnings.

Growth group breakdown table:

- Snapshot date.
- Selected group.
- Group market value.
- Percent of total portfolio market value.
- Period change.
- FX rate timestamp.

Growth movement table:

- Snapshot date.
- Symbol or contract.
- Action or inferred reason.
- Quantity change.
- Market value change.
- Cash change.

## Architecture Direction

### Local V1

Recommended shape:

- Backend service handles Questrade API, token refresh, normalization, and aggregation.
- Frontend displays filters, charts, tables, and data-quality warnings.
- Secrets remain server-side.
- Local config comes from `.env`.
- SQLite stores risk labels, snapshots, snapshot holdings, cash balances, and optional fetched activities/executions.
- SQLite stores facts only. Report outputs are computed views over facts, filters, and grouping options.
- Daily snapshots are upserted by local snapshot date, so only the newest snapshot for each date is retained.

Possible stack:

- Backend: Python FastAPI or Node/Express.
- Frontend: React with a chart library.
- Storage: SQLite is recommended for local v1. In-memory cache can still be used for short-lived API responses.

### Cloud Migration

Keep these boundaries from the beginning:

- Browser/mobile client never talks directly to Questrade.
- Backend owns all Questrade API calls and token refresh.
- Secrets live in environment variables or managed secrets.
- Add authentication before exposing the app outside localhost.
- Add HTTPS-only deployment.
- Add rate-limit handling and retry policies.

Cloud candidates:

- Google Cloud Run.
- Fly.io.
- Render.
- Railway.
- A small VPS.

## Security Requirements

Must have:

- Read-only Questrade token scope.
- `.env` ignored by Git.
- No tokens in logs.
- No tokens in browser local storage.
- No tokens in frontend bundle.
- No committed sample token values.
- Clear token rotation instructions.

Should have:

- Secret validation at startup.
- Explicit warning if running in cloud mode without authentication.
- Minimal API response logging.
- Redaction helper for any accidental secret-like values.

Later:

- User login for mobile/cloud access.
- Session timeout.
- Audit log for refresh and data fetch events.
- Encrypted persistent token storage if needed.

## Data Model Draft

The detailed SQLite design is maintained in `docs/database-design.md`. This section summarizes the same direction at the product-plan level.

### Account

```text
id
name
type
currency
is_active
raw
```

### Position

```text
account_id
symbol
description
security_type
quantity
average_price
market_price
market_value
currency
underlying_symbol
contract_multiplier
option_type
option_expiry
option_strike
option_delta
raw
```

### Exposure

```text
underlying_symbol
report_currency
direct_quantity
direct_market_value
option_delta_quantity
option_delta_market_value
total_exposure_value
portfolio_percent
source_accounts
warnings
```

### CategoryRule

```text
id
match_type
match_value
category_dimension
category_name
priority
notes
created_at
updated_at
```

### PortfolioSnapshot

```text
id
snapshot_date
snapshot_at
report_currency
fx_rates
accounts_included
total_market_value
cash_market_value
invested_market_value
net_deposit_withdrawal
data_quality_warnings
created_at
updated_at
```

Persistence rule:

- `snapshot_date` is the local calendar date for deduplication.
- SQLite should enforce one `PortfolioSnapshot` per `snapshot_date`.
- Refreshing live data multiple times on the same date should replace that date's snapshot facts with the latest copy.
- Deleting and reinserting dependent `AccountSnapshot` and `SnapshotHolding` rows for that date is acceptable for local v1.

### AccountSnapshot

```text
snapshot_id
account_id
account_type
report_currency
total_market_value
cash_market_value
invested_market_value
currency_breakdown
warnings
```

### SnapshotHolding

```text
snapshot_id
account_id
symbol
underlying_symbol
instrument_symbol
security_type
quantity
average_price
current_price
market_value_original
currency_original
market_value_report_currency
open_pnl
closed_pnl
direct_market_value
option_delta_market_value
total_exposure_value
industry
risk_label
option_type
option_expiry
option_strike
warnings
```

### RiskLabel

```text
underlying_symbol
risk_label
notes
updated_at
```

### AccountActivityCache

```text
account_id
trade_date
transaction_date
settlement_date
symbol
symbol_id
description
currency
quantity
price
gross_amount
commission
net_amount
type
raw
```

### ExecutionCache

```text
account_id
execution_id
symbol
symbol_id
quantity
side
price
timestamp
total_cost
commission
raw
```

## Implementation Milestones

### Milestone 1: Project Foundation

- Choose backend/frontend stack.
- Add `.gitignore`.
- Add local configuration template without real secrets.
- Add Questrade API client skeleton.
- Add secret loading and redacted logging.

### Milestone 2: Questrade Data Fetch

- Implement token refresh.
- Fetch accounts.
- Fetch positions per account.
- Fetch balances per account for cash exposure.
- Normalize positions into internal models.
- Add basic error handling and API rate-limit handling.

### Milestone 3: Delta Exposure Engine

- Add account selection.
- Convert delta-adjusted exposure values into USD or CAD.
- Aggregate direct stock equivalent position.
- Parse option positions.
- Add equivalent-position calculation: `option quantity * multiplier * delta`.
- Use underlying current price for option exposure value.
- Preserve option premium market value as supporting detail.
- Add category rule loading and assignment.
- Support graph grouping by Symbol, Industry, or Risk Label.
- Track data-quality warnings.

### Milestone 4: Delta Exposure UI

- Add account selector.
- Add currency selector.
- Add pie grouping selector: Symbol, Industry, or Risk Label.
- Add include/exclude cash toggle.
- Add long/short/net exposure display controls.
- Add Delta Exposure pie chart.
- Add Delta Exposure View table.
- Add expandable symbol rows showing contributing stock and option legs.
- Add raw positions table.
- Add missing delta warning and manual delta override workflow.
- Add data-quality warnings.

### Milestone 4.1: Risk Label Management UI

- Add Risk Label Management page.
- List current symbols, descriptions, account presence, and current risk labels.
- Allow creating and editing custom risk labels.
- Store local risk label assignments in SQLite.
- Make Risk Label available as a grouping option in every report.

### Milestone 4.5: P&L Report

- Define realized, unrealized, and total P&L rules.
- Fetch or derive account activities and executions where needed.
- Add P&L Report Market Value Allocation Pie.
- Support P&L pie grouping by Symbol, Industry, or Risk Label.
- Add symbol aggregation mode: Instrument or Underlying Symbol.
- Include cash rows and include/exclude cash control.
- Add P&L table with Symbol, Option Details, Quantity, Average Price, Current Price, Market Value, Open P&L, and Closed P&L.
- Separate dividends, interest, fees, commissions, and FX effects where possible.

### Milestone 4.6: Growth Report

- Define portfolio growth snapshot model.
- Add SQLite persistence for snapshots.
- Store normalized facts only; compute report rows on demand.
- Enforce one latest snapshot per local calendar date.
- Add manual portfolio snapshot capture.
- Add portfolio market value stacked area trend chart.
- Support breakdown by account, Underlying Symbol, Instrument / Contract, Industry, or Risk Label.
- Add date range filtering.
- Add snapshot summary table.
- Add group breakdown table.
- Add movement/lifecycle table if enough data is available.

### Milestone 5: Cloud Readiness

- Move config behind environment profiles.
- Add authentication gate for non-local deployment.
- Document deployment steps.
- Confirm secret storage strategy.
- Add health check endpoint.
- Add scheduled snapshot job design for cloud deployment.

## First Build Decisions To Make

1. Backend language and framework.
2. Frontend framework and charting library.
3. SQLite schema and snapshot cadence for local v1.
4. How to source option deltas.
5. How to source CAD/USD FX rates.
6. Whether interlisted CAD/USD symbols should be combined.
7. Whether short positions should appear as negative pie slices, separate liability slices, or absolute exposure with sign shown in details.
8. Which category dimensions to include first.
9. Whether category rules should be edited in a local JSON file first or directly in the UI.
10. Whether historical charts should use category labels as they existed at snapshot time or recalculate using current category rules.
11. How often local snapshots should be captured.

## Immediate Next Step

Create the project foundation, then implement a small secure Questrade client that can refresh a token and list accounts without exposing credentials to the frontend or logs.
