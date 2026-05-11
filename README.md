<<<<<<< HEAD
# Questrade Reports

Local-first Questrade portfolio reporting and visualization for account exposure, category breakdowns, and portfolio snapshots.

This project connects to the Questrade API with read-only credentials, fetches account positions and cash balances, normalizes them into report rows, and serves a local web UI so you can inspect your portfolio without pasting JSON into the terminal.

## Features

- Local web dashboard at `http://localhost:4173`
- Live Questrade account connection using `QUESTRADE_REFRESH_TOKEN`
- Demo mode with sample positions for development and UI testing
- Delta Exposure View with pie chart and detail table
- P&L Report with market value allocation pie and P&L detail table
- Growth Report with stacked area trend chart
- Risk Label Management page
- SQLite fact storage with one latest snapshot per day
- Grouping by symbol or category
- Account multi-select for live reports
- USD/CAD report currency conversion
- Cash balances included from Questrade account balances
- Direct stock/ETF exposure aggregation
- Option position handling with market-value fallback when delta is unavailable
- Token refresh rotation written back to local `.env`
- Zero third-party runtime dependencies

## Current Status

This is an early local-first reporting tool. The core report calculations, Questrade account/position fetch, and browser UI are implemented.

Some features are intentionally simple in this version:

- Live growth currently shows the latest Questrade snapshot only. A real historical growth curve requires saving daily snapshots or rebuilding history from activities.
- Option Greeks are not returned by the Questrade positions endpoint, so live option exposure uses option market value as a fallback and shows a warning.
- Category mapping is currently derived from Questrade symbol metadata and simple local rules. A user-editable category config is a natural next step.
- FX rates are configured manually through `.env`.

## Requirements

- Node.js `>=20`
- A Questrade account with API access enabled
- A Questrade manual authorization refresh token

No `npm install` is required for the current project because it does not use external packages.

## Quick Start

Clone or open the repository, then start the local web UI:

```bash
npm run web
```

Open:

```text
http://localhost:4173
```

The UI defaults to `Live` mode. If your `.env` is not configured yet, switch the UI to `Demo` mode to preview the charts with sample data.

## Questrade Setup

Create a Questrade refresh token from the Questrade API Centre:

1. Log in to Questrade.
2. Open API Centre.
3. Register a personal app if you do not already have one.
4. Create a new manual authorization.
5. Generate and copy the refresh token.

Copy `.env.example` to `.env`:

```bash
copy .env.example .env
```

On macOS/Linux:

```bash
cp .env.example .env
```

Fill in `.env`:

```env
QUESTRADE_REFRESH_TOKEN=your_refresh_token_here
QUESTRADE_LOGIN_BASE=https://login.questrade.com
REPORT_CURRENCY=USD
CAD_TO_USD=0.73
USD_TO_CAD=1.37
QUESTRADE_EXTRA_ACCOUNT_NUMBERS=
```

Never commit `.env`. It contains your real token and is ignored by Git.

## Running The App

Start the local web server:

```bash
npm run web
```

Then open:

```text
http://localhost:4173
```

The dashboard includes:

- `Live` / `Demo` data source
- `Delta Exposure` / `P&L` / `Growth` / `Risk Labels` pages
- `Symbol` / `Category` grouping
- `Industry` / `Risk Label` category dimension
- `Instrument` / `Underlying Symbol` aggregation mode
- `USD` / `CAD` report currency
- Include/exclude cash toggle
- Account selector for live data

## CLI Usage

Run the demo report in the terminal:

```bash
npm run seed:demo
npm run demo
```

Equivalent command:

```bash
node src/seedDemoDatabase.mjs
node src/cli.mjs demo --report delta --group-by category --category industry --currency USD
```

Run a growth demo:

```bash
node src/cli.mjs demo --report growth --group-by category --category industry --currency USD
```

The demo seed writes `data/demo-questrade-reports.sqlite`. It contains sanitized Margin, TFSA, and RRSP accounts plus stock, option, ETF, and cash positions shaped after the app's target reporting workflows.

Test your Questrade account connection:

```bash
node src/cli.mjs accounts
```

This prints a sanitized account list and updates `QUESTRADE_REFRESH_TOKEN` in `.env` with the rotated token returned by Questrade.

## API Endpoints

The local web server exposes these endpoints:

```text
GET /api/accounts
GET /api/live?report=delta&groupBy=category&category=industry&currency=USD
GET /api/demo?report=delta&groupBy=category&category=industry&currency=USD
```

Supported query parameters:

- `report`: `delta`, `pnl`, or `growth`
- `groupBy`: `symbol` or `category`
- `category`: `industry` or `risk_factor`
- `currency`: `USD` or `CAD`
- `aggregationMode`: `underlying` or `instrument`
- `includeCash`: `true` or `false`
- `accounts`: comma-separated Questrade account numbers for live reports

## Project Structure

```text
.
|-- src/
|   |-- aggregation.mjs      # Exposure aggregation, option handling, rounding
|   |-- categories.mjs       # Category matching and symbol normalization helpers
|   |-- cli.mjs              # Terminal entry point
|   |-- demoReport.mjs       # Demo report builder backed by demo SQLite data
|   |-- env.mjs              # .env loading and refresh-token update helpers
|   |-- fx.mjs               # Simple report-currency converter
|   |-- liveReport.mjs       # Live Questrade report builder
|   |-- questradeClient.mjs  # Questrade OAuth/API client
|   |-- reports.mjs          # Snapshot and growth report utilities
|   |-- sampleData.mjs       # Legacy small sample positions and category rules
|   `-- seedDemoDatabase.mjs # Builds the local demo SQLite database
|-- web/
|   |-- app.js               # Browser UI logic and canvas charts
|   |-- index.html           # Web dashboard markup
|   `-- styles.css           # Web dashboard styles
|-- test/
|   |-- aggregation.test.mjs
|   `-- reports.test.mjs
|-- .env.example
|-- package.json
`-- PLAN.md
```

## Configuration

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `QUESTRADE_REFRESH_TOKEN` | Yes for live mode | None | Questrade manual authorization refresh token. |
| `QUESTRADE_LOGIN_BASE` | No | `https://login.questrade.com` | Questrade OAuth host. |
| `REPORT_CURRENCY` | No | `USD` | Default live report currency. |
| `CAD_TO_USD` | No | `0.73` | Manual CAD to USD FX rate. |
| `USD_TO_CAD` | No | `1.37` | Manual USD to CAD FX rate. |
| `QUESTRADE_EXTRA_ACCOUNT_NUMBERS` | No | None | Comma-separated account numbers to try even if Questrade does not list them from `/accounts`. Useful for Questwealth accounts. |
| `PORT` | No | `4173` | Local web server port. |

## Security Notes

- This tool is intended to run locally.
- Do not commit `.env`.
- Do not paste real tokens into `.env.example`, README files, screenshots, or issue trackers.
- The local API never sends Questrade tokens to the browser.
- The local server returns report data and sanitized account metadata only.
- Questrade refresh tokens rotate. The app writes the latest token back to `.env` after successful authentication.

## Testing

Run the test suite:

```bash
npm test
```

Run syntax checks manually:

```bash
node --check src/liveReport.mjs
node --check src/webServer.mjs
node --check web/app.js
```

## Troubleshooting

### `QUESTRADE_REFRESH_TOKEN is not set`

Create `.env` from `.env.example` and fill in `QUESTRADE_REFRESH_TOKEN`.

### Live UI shows an authentication error

Generate a new manual authorization token in Questrade API Centre and update `.env`.

### Currency totals look wrong

Update `CAD_TO_USD` and `USD_TO_CAD` in `.env`. FX is manual in this version.

### Growth only shows one point in Live mode

That is expected for now. Questrade positions are a current snapshot. Historical growth needs persisted snapshots or activity-based reconstruction.

### Options show warnings

That is expected when Questrade does not return delta in positions. The app uses option market value as a fallback for live exposure.

### A Questwealth account is missing

Some Questwealth accounts may not be returned by Questrade's `/accounts` endpoint. If you know the account number, add it manually:

```env
QUESTRADE_EXTRA_ACCOUNT_NUMBERS=30253861
```

The app will add it to the account selector and try to fetch positions directly. If Questrade rejects the direct request, the UI will show a warning.

## Development Notes

This project uses native Node.js ESM modules and the built-in `node:test` runner. Keep report logic in `src/` reusable by both CLI and web server code. Keep browser-only rendering logic in `web/`.

Database design lives in [docs/database-design.md](docs/database-design.md).

Local SQLite data is written to `data/questrade-reports.sqlite` by default. The database stores normalized facts only; report rows and chart series are computed from those facts.

When adding new report calculations:

- Add pure functions under `src/`
- Cover them with focused tests under `test/`
- Expose them through `demoReport.mjs` and/or `liveReport.mjs`
- Keep Questrade tokens server-side only

## License

Private project. Add a license before distributing or open-sourcing.
=======
# Questrade-reports
A read-only report tool to extract your questrade positions and allow display of delta exposure, PNL and growth trend for better porfolio management
>>>>>>> d735f55a1315de69d9d4ab78a1335023a131bdd8
