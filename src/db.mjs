import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_DB_PATH = join(process.cwd(), "data", "questrade-reports.sqlite");
let activeDbPath;
const databases = new Map();

export function getDb() {
  const dbPath = activeDbPath ?? process.env.SQLITE_PATH ?? DEFAULT_DB_PATH;
  if (databases.has(dbPath)) {
    return databases.get(dbPath);
  }

  mkdirSync(dirname(dbPath), { recursive: true });
  const database = new DatabaseSync(dbPath);
  database.exec("PRAGMA foreign_keys = ON");
  migrate(database);
  databases.set(dbPath, database);
  return database;
}

export function withDatabasePath(dbPath, fn) {
  const previous = activeDbPath;
  activeDbPath = dbPath;
  try {
    return fn();
  } finally {
    activeDbPath = previous;
  }
}

export function upsertDailySnapshot({
  snapshotAt = new Date(),
  reportCurrency,
  fxRates,
  accounts,
  holdings,
  warnings = [],
}) {
  const db = getDb();
  const snapshotDate = localDate(snapshotAt);
  const now = new Date().toISOString();
  const totals = snapshotTotals(holdings);

  db.exec("BEGIN");
  try {
    for (const account of accounts) {
      db.prepare(`
        INSERT INTO accounts (
          id, name, type, currency, status, is_primary, is_manual, is_active, raw_json, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          type = excluded.type,
          currency = excluded.currency,
          status = excluded.status,
          is_primary = excluded.is_primary,
          is_manual = excluded.is_manual,
          raw_json = excluded.raw_json,
          updated_at = excluded.updated_at
      `).run(
        account.number,
        account.name ?? account.type ?? account.clientAccountType ?? account.number,
        account.type ?? account.clientAccountType,
        account.currency ?? null,
        account.status ?? null,
        account.isPrimary ? 1 : 0,
        account.isManual ? 1 : 0,
        JSON.stringify(account),
        now,
        now,
      );
    }

    const existing = db.prepare("SELECT id FROM portfolio_snapshots WHERE snapshot_date = ?").get(snapshotDate);
    if (existing) {
      db.prepare("DELETE FROM account_snapshots WHERE snapshot_id = ?").run(existing.id);
      db.prepare("DELETE FROM snapshot_holdings WHERE snapshot_id = ?").run(existing.id);
      db.prepare(`
        UPDATE portfolio_snapshots SET
          snapshot_at = ?,
          report_currency = ?,
          fx_rates_json = ?,
          accounts_included_json = ?,
          total_market_value = ?,
          cash_market_value = ?,
          invested_market_value = ?,
          data_quality_warnings_json = ?,
          updated_at = ?
        WHERE id = ?
      `).run(
        snapshotAt.toISOString(),
        reportCurrency,
        JSON.stringify(fxRates),
        JSON.stringify(accounts.map((account) => account.number)),
        totals.totalMarketValue,
        totals.cashMarketValue,
        totals.investedMarketValue,
        JSON.stringify(warnings),
        now,
        existing.id,
      );
    } else {
      db.prepare(`
        INSERT INTO portfolio_snapshots (
          snapshot_date, snapshot_at, report_currency, fx_rates_json, accounts_included_json,
          total_market_value, cash_market_value, invested_market_value, data_quality_warnings_json,
          created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        snapshotDate,
        snapshotAt.toISOString(),
        reportCurrency,
        JSON.stringify(fxRates),
        JSON.stringify(accounts.map((account) => account.number)),
        totals.totalMarketValue,
        totals.cashMarketValue,
        totals.investedMarketValue,
        JSON.stringify(warnings),
        now,
        now,
      );
    }

    const snapshot = db.prepare("SELECT id FROM portfolio_snapshots WHERE snapshot_date = ?").get(snapshotDate);
    insertAccountSnapshots(db, snapshot.id, accounts, holdings, reportCurrency);
    insertHoldings(db, snapshot.id, holdings);
    db.exec("COMMIT");
    return snapshot.id;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function latestSnapshot() {
  return getDb().prepare("SELECT * FROM portfolio_snapshots ORDER BY snapshot_date DESC LIMIT 1").get();
}

export function snapshotHoldings(snapshotId) {
  return getDb().prepare(`
    SELECT snapshot_holdings.*, accounts.type AS account_type, accounts.raw_json AS account_raw_json
    FROM snapshot_holdings
    LEFT JOIN accounts ON accounts.id = snapshot_holdings.account_id
    WHERE snapshot_holdings.snapshot_id = ?
  `).all(snapshotId);
}

export function snapshotAccounts(snapshotId) {
  return getDb().prepare(`
    SELECT a.number, a.type, a.status, a.is_primary AS isPrimary, a.is_manual AS isManual, a.raw_json
    FROM (
      SELECT accounts.id AS number, accounts.type, accounts.status, accounts.is_primary, accounts.is_manual, accounts.raw_json
      FROM account_snapshots
      JOIN accounts ON accounts.id = account_snapshots.account_id
      WHERE account_snapshots.snapshot_id = ?
    ) a
  `).all(snapshotId).map((row) => {
    const raw = safeJson(row.raw_json);
    return {
      number: row.number,
      type: row.type,
      status: row.status,
      isPrimary: Boolean(row.isPrimary),
      clientAccountType: raw.clientAccountType,
      isManual: Boolean(row.isManual),
    };
  });
}

export function storedAccounts() {
  return getDb().prepare("SELECT id, type, status, is_primary, is_manual, raw_json FROM accounts ORDER BY id").all()
    .map((row) => {
      const raw = safeJson(row.raw_json);
      return {
        number: row.id,
        type: row.type,
        status: row.status,
        isPrimary: Boolean(row.is_primary),
        clientAccountType: raw.clientAccountType,
        isManual: Boolean(row.is_manual),
      };
    });
}

export function allSnapshots() {
  return getDb().prepare("SELECT * FROM portfolio_snapshots ORDER BY snapshot_date").all();
}

export function riskLabels() {
  return getDb().prepare("SELECT * FROM risk_labels ORDER BY underlying_symbol").all();
}

export function riskLabelMap() {
  return new Map(riskLabels().map((row) => [row.underlying_symbol, row.risk_label]));
}

export function setRiskLabel({ underlyingSymbol, riskLabel, notes = "" }) {
  const now = new Date().toISOString();
  if (!String(riskLabel ?? "").trim()) {
    getDb().prepare("DELETE FROM risk_labels WHERE underlying_symbol = ?").run(underlyingSymbol);
    return;
  }
  getDb().prepare(`
    INSERT INTO risk_labels (underlying_symbol, risk_label, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(underlying_symbol) DO UPDATE SET
      risk_label = excluded.risk_label,
      notes = excluded.notes,
      updated_at = excluded.updated_at
  `).run(underlyingSymbol, riskLabel.trim(), notes, now, now);
}

export function riskLabelCandidates() {
  const snapshot = latestSnapshot();
  const labels = riskLabelMap();
  if (!snapshot) {
    return riskLabels().map((label) => ({
      underlyingSymbol: label.underlying_symbol,
      symbol: label.underlying_symbol,
      description: "",
      securityTypes: [],
      accounts: [],
      industry: "",
      riskLabel: label.risk_label,
      notes: label.notes ?? "",
    }));
  }

  const rows = snapshotHoldings(snapshot.id);
  const groups = new Map();
  for (const row of rows) {
    if (row.security_type === "cash") {
      continue;
    }
    const key = row.underlying_symbol || row.symbol;
    if (!groups.has(key)) {
      const storedIndustry = usableStoredIndustry(row.industry);
      groups.set(key, {
        underlyingSymbol: key,
        symbol: key,
        description: row.description ?? "",
        securityTypes: new Set(),
        accounts: new Set(),
        industry: storedIndustry ?? derivedIndustryCategory(row) ?? "",
      });
    }
    const group = groups.get(key);
    group.securityTypes.add(row.security_type);
    group.accounts.add(row.account_id);
    if (!group.description && row.description) {
      group.description = row.description;
    }
    const industry = usableStoredIndustry(row.industry) ?? derivedIndustryCategory(row);
    if (!group.industry && industry) {
      group.industry = industry;
    }
  }

  return [...groups.values()].map((group) => ({
    ...group,
    securityTypes: [...group.securityTypes].sort(),
    accounts: [...group.accounts].sort(),
    riskLabel: labels.get(group.underlyingSymbol) ?? group.industry ?? "",
    notes: "",
  })).sort((a, b) => a.underlyingSymbol.localeCompare(b.underlyingSymbol));
}

function usableStoredIndustry(value) {
  if (!value || value === "stock" || value === "Canadian Listed") {
    return undefined;
  }
  return value;
}

function derivedIndustryCategory(row) {
  if (row.security_type === "cash") {
    return "Cash";
  }
  const symbol = String(row.underlying_symbol ?? row.symbol ?? "").toUpperCase();
  const description = String(row.description ?? "").toUpperCase();
  const currency = String(row.currency_original ?? "").toUpperCase();
  if (description.includes("BITCOIN") || description.includes("ETHEREUM") || description.includes("CRYPTO")) {
    return "Crypto";
  }
  if (symbol === "CASH.TO" || description.includes("HIGH INTEREST SAVINGS")) {
    return "Cash Equivalent";
  }
  if (description.includes("NASDAQ 100")) {
    return "Nasdaq 100";
  }
  if (description.includes("S&P 500")) {
    return "S&P 500";
  }
  if (description.includes("S&P/TSX") || description.includes("TSX CAPPED COMPOSITE")) {
    return "Canadian Equity";
  }
  if (description.includes("MSCI EAFE")) {
    return "Developed Markets";
  }
  if (description.includes("REIT") || description.includes("REAL ESTATE")) {
    return "Real Estate";
  }
  if (description.includes("CLEAN ENERGY")) {
    return "Clean Energy";
  }
  if (description.includes("CONSUMER DISCRETIONARY")) {
    return "Consumer Cyclical";
  }
  if (description.includes("EMERGING MARKETS")) {
    return "Emerging Markets";
  }
  if (description.includes("SMALL-CAP") || description.includes("SMALL CAP")) {
    return "Small Cap";
  }
  if (description.includes("MID-CAP") || description.includes("MID CAP")) {
    return "Mid Cap";
  }
  if (description.includes("GROWTH ETF")) {
    return "Growth ETF";
  }
  if (description.includes("VALUE ETF")) {
    return "Value ETF";
  }
  if (description.includes("S&P 500") || description.includes("TOTAL MARKET")) {
    return "Broad Market ETF";
  }
  if (description.includes("ETF") || description.includes("FUND") || description.includes("TRUST")) {
    return "ETF";
  }
  if (symbol.endsWith(".TO") || currency === "CAD") {
    return "Canadian Listed";
  }
  return undefined;
}

function insertAccountSnapshots(db, snapshotId, accounts, holdings, reportCurrency) {
  for (const account of accounts) {
    const accountHoldings = holdings.filter((holding) => holding.accountId === account.number);
    const totals = snapshotTotals(accountHoldings);
    db.prepare(`
      INSERT INTO account_snapshots (
        snapshot_id, account_id, account_type, report_currency, total_market_value,
        cash_market_value, invested_market_value, currency_breakdown_json, warnings_json
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      snapshotId,
      account.number,
      account.type ?? account.clientAccountType,
      reportCurrency,
      totals.totalMarketValue,
      totals.cashMarketValue,
      totals.investedMarketValue,
      JSON.stringify(currencyBreakdown(accountHoldings)),
      JSON.stringify([]),
    );
  }
}

function insertHoldings(db, snapshotId, holdings) {
  const insert = db.prepare(`
    INSERT INTO snapshot_holdings (
      snapshot_id, account_id, symbol, underlying_symbol, instrument_symbol, description, security_type,
      quantity, average_price, current_price, market_value_original, currency_original,
      market_value_report_currency, open_pnl, closed_pnl, direct_market_value,
      option_delta_market_value, total_exposure_value, industry, risk_label,
      option_type, option_expiry, option_strike, contract_multiplier, option_delta,
      warnings_json, raw_json
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const holding of holdings) {
    insert.run(
      snapshotId,
      holding.accountId,
      holding.symbol,
      holding.underlyingSymbol ?? holding.symbol,
      holding.instrumentSymbol ?? holding.symbol,
      holding.description ?? "",
      holding.securityType ?? "equity",
      holding.quantity ?? 0,
      holding.averagePrice ?? null,
      holding.currentPrice ?? holding.marketPrice ?? null,
      holding.marketValue ?? 0,
      holding.currency,
      holding.marketValueReportCurrency ?? 0,
      holding.openPnl ?? null,
      holding.closedPnl ?? null,
      holding.directMarketValue ?? null,
      holding.optionDeltaMarketValue ?? null,
      holding.totalExposureValue ?? null,
      holding.industrySector ?? holding.industryGroup ?? null,
      holding.riskLabel ?? null,
      holding.optionType ?? null,
      holding.optionExpiry ?? null,
      holding.optionStrike ?? null,
      holding.contractMultiplier ?? null,
      holding.optionDelta ?? null,
      JSON.stringify(holding.warnings ?? []),
      JSON.stringify(holding.sourcePayload ?? {}),
    );
  }
}

function snapshotTotals(holdings) {
  const totalMarketValue = roundMoney(holdings.reduce((sum, holding) => sum + (holding.marketValueReportCurrency ?? 0), 0));
  const cashMarketValue = roundMoney(holdings
    .filter((holding) => holding.securityType === "cash")
    .reduce((sum, holding) => sum + (holding.marketValueReportCurrency ?? 0), 0));
  return {
    totalMarketValue,
    cashMarketValue,
    investedMarketValue: roundMoney(totalMarketValue - cashMarketValue),
  };
}

function currencyBreakdown(holdings) {
  const totals = {};
  for (const holding of holdings) {
    totals[holding.currency] = roundMoney((totals[holding.currency] ?? 0) + (holding.marketValue ?? 0));
  }
  return totals;
}

function localDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function safeJson(value) {
  try {
    return value ? JSON.parse(value) : {};
  } catch {
    return {};
  }
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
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

    CREATE TABLE IF NOT EXISTS portfolio_snapshots (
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

    CREATE TABLE IF NOT EXISTS account_snapshots (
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

    CREATE TABLE IF NOT EXISTS snapshot_holdings (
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

    CREATE TABLE IF NOT EXISTS risk_labels (
      underlying_symbol TEXT PRIMARY KEY,
      risk_label TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_snapshot_holdings_snapshot ON snapshot_holdings(snapshot_id);
    CREATE INDEX IF NOT EXISTS idx_snapshot_holdings_symbol ON snapshot_holdings(symbol);
    CREATE INDEX IF NOT EXISTS idx_snapshot_holdings_underlying ON snapshot_holdings(underlying_symbol);
    CREATE INDEX IF NOT EXISTS idx_snapshot_holdings_security_type ON snapshot_holdings(security_type);
    CREATE INDEX IF NOT EXISTS idx_snapshot_holdings_risk_label ON snapshot_holdings(risk_label);
  `);
}
