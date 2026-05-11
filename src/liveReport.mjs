import { normalizedSymbol, normalizedUnderlying, UNCATEGORIZED } from "./categories.mjs";
import { allSnapshots, latestSnapshot, riskLabelMap, snapshotAccounts, snapshotHoldings, storedAccounts, upsertDailySnapshot } from "./db.mjs";
import { loadDotEnv, updateDotEnvValue } from "./env.mjs";
import { FxConverter } from "./fx.mjs";
import { QuestradeClient } from "./questradeClient.mjs";

let cachedClientPromise;
let cachedClientExpiresAt = 0;

export async function makeLiveReport({
  report = "delta",
  groupBy = "category",
  categoryDimension = "industry",
  currency,
  accountNumbers,
  aggregationMode = "underlying",
  includeCash = true,
} = {}) {
  const reportCurrency = currency ?? process.env.REPORT_CURRENCY ?? "USD";
  const fx = new FxConverter(reportCurrency, envRates());
  const labels = riskLabelMap();
  const { accounts, holdings, warnings } = await factsForToday({ accountNumbers, fx, labels, reportCurrency });

  if (report === "pnl") {
    return makePnlReport({ accounts, holdings, warnings, groupBy, categoryDimension, aggregationMode, includeCash });
  }
  if (report === "growth") {
    return makeGrowthReport({ accounts, groupBy, categoryDimension, includeCash, currency: reportCurrency });
  }

  return makeDeltaReport({ accounts, holdings, warnings, groupBy, categoryDimension, aggregationMode, includeCash });
}

export function makeStoredReport({
  report = "delta",
  groupBy = "category",
  categoryDimension = "industry",
  currency,
  accountNumbers,
  aggregationMode = "underlying",
  includeCash = true,
} = {}) {
  const snapshot = latestSnapshot();
  if (!snapshot) {
    return {
      source: "stored",
      report,
      title: "Stored Report",
      accounts: [],
      rows: [],
      tableRows: [],
      warnings: ["No stored snapshot found."],
    };
  }

  const reportCurrency = currency ?? snapshot.report_currency ?? process.env.REPORT_CURRENCY ?? "USD";
  const fx = new FxConverter(reportCurrency, envRates());
  const labels = riskLabelMap();
  const allAccounts = snapshotAccounts(snapshot.id);
  const allowed = accountNumbers?.length ? new Set(accountNumbers) : null;
  const accounts = allowed ? allAccounts.filter((account) => allowed.has(account.number)) : allAccounts;
  const holdings = snapshotHoldings(snapshot.id)
    .map((row) => dbHoldingToReportHolding(row, labels, fx))
    .filter((holding) => !allowed || allowed.has(holding.accountId));
  const warnings = safeJson(snapshot.data_quality_warnings_json);

  if (report === "pnl") {
    return makePnlReport({ accounts, holdings, warnings, groupBy, categoryDimension, aggregationMode, includeCash });
  }
  if (report === "growth") {
    return makeGrowthReport({ accounts, groupBy, categoryDimension, includeCash, currency: reportCurrency });
  }
  return makeDeltaReport({ accounts, holdings, warnings, groupBy, categoryDimension, aggregationMode, includeCash });
}

async function factsForToday({ accountNumbers, fx, labels, reportCurrency }) {
  const snapshot = latestSnapshot();
  if (snapshot?.snapshot_date === localDate(new Date()) && !snapshotNeedsRefresh(snapshot.id)) {
    const allAccounts = snapshotAccounts(snapshot.id);
    const allowed = accountNumbers?.length ? new Set(accountNumbers) : null;
    return {
      accounts: allowed ? allAccounts.filter((account) => allowed.has(account.number)) : allAccounts,
      holdings: snapshotHoldings(snapshot.id)
        .map((row) => dbHoldingToReportHolding(row, labels, fx))
        .filter((holding) => !allowed || allowed.has(holding.accountId)),
      warnings: safeJson(snapshot.data_quality_warnings_json),
    };
  }

  const facts = await fetchLiveFacts({ accountNumbers, fx, labels });
  upsertDailySnapshot({
    reportCurrency,
    fxRates: envRates(),
    accounts: facts.accounts,
    holdings: facts.holdings,
    warnings: facts.warnings,
  });
  return facts;
}

export async function fetchLiveAccounts() {
  try {
    const client = await getLiveClient();
    const accounts = await client.getAccounts();
    return mergeManualAccounts(accounts).map(safeAccount);
  } catch (error) {
    const fallback = storedAccounts();
    if (fallback.length > 0) {
      return fallback;
    }
    throw error;
  }
}

function makeDeltaReport({ accounts, holdings, warnings, groupBy, categoryDimension, aggregationMode, includeCash }) {
  const filtered = includeCash ? holdings : holdings.filter((holding) => holding.securityType !== "cash");
  const chartRows = groupedMarketRows(filtered, { groupBy, categoryDimension, aggregationMode, valueField: "deltaNominal" });
  const tableRows = deltaTableRows(filtered, { groupBy, categoryDimension, aggregationMode });

  return {
    source: "live",
    report: "delta",
    title: "Delta Exposure View",
    accounts,
    rows: chartRows,
    tableRows,
    warnings: [...warnings, ...deltaWarnings(filtered)],
  };
}

function makePnlReport({ accounts, holdings, warnings, groupBy, categoryDimension, aggregationMode, includeCash }) {
  const filtered = includeCash ? holdings : holdings.filter((holding) => holding.securityType !== "cash");
  const chartRows = groupedMarketRows(filtered, {
    groupBy,
    categoryDimension,
    aggregationMode,
    valueField: "marketValueReportCurrency",
  });

  return {
    source: "live",
    report: "pnl",
    title: "P&L Report",
    accounts,
    rows: chartRows,
    tableRows: pnlTableRows(filtered, { groupBy, categoryDimension, aggregationMode }),
    warnings,
  };
}

function makeGrowthReport({ accounts, groupBy, categoryDimension, includeCash, currency }) {
  const snapshots = allSnapshots();
  const points = snapshots.map((snapshot) => {
    const fx = new FxConverter(currency ?? snapshot.report_currency, envRates());
    const holdings = snapshotHoldings(snapshot.id).map((row) => dbHoldingToReportHolding(row, new Map(), fx));
    const filtered = includeCash ? holdings : holdings.filter((holding) => holding.securityType !== "cash");
    const series = new Map();

    for (const holding of filtered) {
      const key = growthGroupKey(holding, { groupBy, categoryDimension });
      series.set(key, roundMoney((series.get(key) ?? 0) + holding.marketValueReportCurrency));
    }

    return {
      snapshotAt: snapshot.snapshot_at,
      snapshotDate: snapshot.snapshot_date,
      reportCurrency: snapshot.report_currency,
      totalMarketValue: roundMoney([...series.values()].reduce((sum, value) => sum + value, 0)),
      cashMarketValue: roundMoney(filtered
        .filter((holding) => holding.securityType === "cash")
        .reduce((sum, holding) => sum + holding.marketValueReportCurrency, 0)),
      investedMarketValue: roundMoney(filtered
        .filter((holding) => holding.securityType !== "cash")
        .reduce((sum, holding) => sum + holding.marketValueReportCurrency, 0)),
      series: Object.fromEntries([...series.entries()].sort(([a], [b]) => a.localeCompare(b))),
    };
  });

  return {
    source: "live",
    report: "growth",
    title: "Growth Report",
    accounts,
    points,
    tableRows: growthBreakdownRows(points),
    summaryRows: growthSummaryRows(points),
    warnings: points.length <= 1 ? ["Growth Report needs multiple daily snapshots to show a trend."] : [],
  };
}

function groupedMarketRows(holdings, { groupBy, categoryDimension, aggregationMode = "underlying", valueField }) {
  const buckets = new Map();
  for (const holding of holdings) {
    const key = reportGroupKey(holding, { groupBy, categoryDimension, aggregationMode });
    const value = valueForField(holding, valueField);
    const bucket = getBucket(buckets, key);
    bucket.totalExposureValue += value;
    bucket.totalMarketValue += holding.marketValueReportCurrency ?? 0;
    bucket.sourceAccounts.add(holding.accountId);
    const componentKey = holding.securityType === "cash"
      ? holding.symbol
      : aggregationMode === "instrument"
        ? holding.instrumentSymbol ?? holding.symbol
        : holding.underlyingSymbol ?? holding.symbol;
    const component = getComponent(bucket.components, componentKey);
    component.value += value;
    component.marketValue += holding.marketValueReportCurrency ?? 0;
    component.quantity += holding.quantity ?? 0;
    component.accounts.add(displayAccount(holding));
    component.securityTypes.add(holding.securityType);
  }

  const total = [...buckets.values()].reduce((sum, bucket) => sum + bucket.totalExposureValue, 0);
  return [...buckets.entries()]
    .map(([key, bucket]) => ({
      key,
      label: key,
      reportCurrency: latestSnapshot()?.report_currency ?? process.env.REPORT_CURRENCY ?? "USD",
      totalExposureValue: roundMoney(bucket.totalExposureValue),
      deltaNominal: roundMoney(bucket.totalExposureValue),
      totalMarketValue: roundMoney(bucket.totalMarketValue),
      percentOfPortfolio: total === 0 ? 0 : roundPercent((bucket.totalExposureValue / total) * 100),
      sourceAccounts: [...bucket.sourceAccounts].sort(),
      components: [...bucket.components.entries()]
        .map(([label, component]) => ({
          label,
          value: roundMoney(component.value),
          marketValue: roundMoney(component.marketValue),
          quantity: roundQuantity(component.quantity),
          accounts: [...component.accounts].sort(),
          securityTypes: [...component.securityTypes].sort(),
        }))
        .sort((a, b) => Math.abs(b.value) - Math.abs(a.value)),
      warnings: [],
    }))
    .sort((a, b) => Math.abs(b.totalExposureValue) - Math.abs(a.totalExposureValue));
}

function deltaTableRows(holdings, { categoryDimension }) {
  const parentBuckets = new Map();
  for (const holding of holdings) {
    const parentKey = holding.securityType === "cash" ? holding.symbol : holding.underlyingSymbol ?? holding.symbol;
    const parent = getBucket(parentBuckets, parentKey);
    addDeltaBucketHolding(parent, holding, {
      categoryDimension,
      symbol: parentKey,
      instrumentSymbol: "",
      isParent: true,
    });

    const childKey = holding.instrumentSymbol ?? holding.symbol;
    const child = getBucket(parent.childBuckets, childKey);
    addDeltaBucketHolding(child, holding, {
      categoryDimension,
      symbol: parentKey,
      instrumentSymbol: holding.instrumentSymbol ?? holding.symbol,
      isParent: false,
      parentKey,
    });
  }

  return [...parentBuckets.entries()]
    .map(([key, bucket]) => {
      const row = deltaBucketToRow(key, bucket);
      row.children = [...bucket.childBuckets.entries()]
        .map(([childKey, childBucket]) => deltaBucketToRow(childKey, childBucket))
        .sort(reportRowSort);
      row.hasChildren = row.children.length > 0;
      return row;
    })
    .sort(reportRowSort);
}

function addDeltaBucketHolding(bucket, holding, { categoryDimension, symbol, instrumentSymbol, isParent, parentKey }) {
  const equivalentPosition = equivalentPositionFor(holding);
  bucket.equivalentPosition += equivalentPosition ?? 0;
  bucket.deltaNominal += deltaNominalFor(holding);
  bucket.sourceAccounts.add(holding.accountId);
  bucket.displayAccounts.add(displayAccount(holding));
  bucket.currentPrice = deltaReferencePriceFor(holding) ?? bucket.currentPrice;
  bucket.priceCurrency = holding.currency ?? bucket.priceCurrency;
  bucket.securityTypes.add(holding.securityType);
  bucket.quantity += holding.securityType === "cash" ? 0 : holding.quantity ?? 0;
  if (holding.securityType === "option" && holding.optionDelta !== undefined && holding.optionDelta !== null) {
    bucket.deltaValues.push(holding.optionDelta);
  }
  bucket.category = reportGroupKey(holding, { groupBy: "category", categoryDimension, aggregationMode: "underlying" });
  bucket.symbol = symbol;
  bucket.instrumentSymbol = instrumentSymbol;
  bucket.isParent = isParent;
  bucket.parentKey = parentKey;
}

function deltaBucketToRow(key, bucket) {
  return {
    key,
    category: bucket.category,
    symbol: bucket.symbol ?? key,
    instrumentSymbol: bucket.instrumentSymbol,
    securityType: [...bucket.securityTypes].join(", "),
    quantity: bucket.isParent ? null : bucket.quantity === 0 ? null : roundQuantity(bucket.quantity),
    delta: bucket.isParent ? null : bucket.deltaValues.length === 0 ? null : roundQuantity(bucket.deltaValues.reduce((sum, value) => sum + value, 0) / bucket.deltaValues.length),
    equivalentPosition: roundQuantity(bucket.equivalentPosition),
    currentPrice: bucket.currentPrice ?? null,
    priceCurrency: bucket.priceCurrency,
    deltaNominal: roundMoney(bucket.deltaNominal),
    marketValue: roundMoney(bucket.deltaNominal),
    sourceAccounts: [...bucket.displayAccounts].sort(),
    securityTypes: [...bucket.securityTypes].sort(),
    isParent: bucket.isParent,
    parentKey: bucket.parentKey,
  };
}

function deltaTableKey(holding, { groupBy, categoryDimension, aggregationMode }) {
  if (holding.securityType === "cash") {
    return holding.symbol;
  }
  if (groupBy === "symbol") {
    if (aggregationMode !== "instrument") {
      return holding.underlyingSymbol ?? holding.symbol;
    }
    return holding.instrumentSymbol ?? holding.symbol;
  }
  const category = reportGroupKey(holding, { groupBy: "category", categoryDimension, aggregationMode: "underlying" });
  return `${category}::${holding.instrumentSymbol ?? holding.symbol}`;
}

function pnlTableRows(holdings, { groupBy, categoryDimension, aggregationMode }) {
  return holdings
    .map((holding) => ({
      category: reportGroupKey(holding, { groupBy: "category", categoryDimension, aggregationMode }),
      symbol: holding.securityType === "option" ? holding.underlyingSymbol : holding.symbol,
      optionDetails: optionDetails(holding),
      quantity: holding.securityType === "cash" ? null : holding.quantity,
      averagePrice: holding.securityType === "cash" ? null : holding.averagePrice ?? null,
      currentPrice: holding.securityType === "cash" ? null : holding.currentPrice ?? holding.marketPrice ?? null,
      marketValue: roundMoney(holding.marketValueReportCurrency ?? 0),
      originalValue: holding.marketValue ?? 0,
      originalCurrency: holding.currency,
      priceCurrency: holding.currency,
      openPnl: holding.openPnl ?? null,
      closedPnl: holding.closedPnl ?? null,
      accountId: holding.accountId,
      accountLabel: displayAccount(holding),
      instrumentSymbol: holding.instrumentSymbol ?? holding.symbol,
      securityType: holding.securityType,
    }))
    .sort(reportRowSort);
}

function growthSummaryRows(points) {
  let firstTotal = points[0]?.totalMarketValue ?? 0;
  let previousTotal = firstTotal;
  return points.map((point) => {
    const periodChange = point.totalMarketValue - previousTotal;
    const cumulativeChange = point.totalMarketValue - firstTotal;
    previousTotal = point.totalMarketValue;
    return {
      snapshotDate: point.snapshotDate,
      totalMarketValue: roundMoney(point.totalMarketValue),
      cashMarketValue: roundMoney(point.cashMarketValue ?? 0),
      investedMarketValue: roundMoney(point.investedMarketValue ?? 0),
      periodChange: roundMoney(periodChange),
      cumulativeChange: roundMoney(cumulativeChange),
    };
  });
}

function growthBreakdownRows(points) {
  return points.flatMap((point) => {
    const total = point.totalMarketValue || 1;
    return Object.entries(point.series).map(([group, value]) => ({
      snapshotDate: point.snapshotDate,
      category: group,
      symbol: group,
      marketValue: roundMoney(value),
      portfolioPercent: roundPercent((value / total) * 100),
    }));
  }).sort(reportRowSort);
}

function reportGroupKey(holding, { groupBy, categoryDimension, aggregationMode }) {
  if (groupBy === "symbol") {
    if (aggregationMode === "instrument") {
      return holding.instrumentSymbol ?? holding.symbol;
    }
    return holding.securityType === "cash" ? holding.symbol : holding.underlyingSymbol ?? holding.symbol;
  }
  if (groupBy === "category" && categoryDimension === "risk_factor") {
    return holding.riskLabel || "Unlabeled";
  }
  if (groupBy === "category") {
    return industryCategory(holding) ?? UNCATEGORIZED;
  }
  return holding.underlyingSymbol ?? holding.symbol;
}

function growthGroupKey(holding, { groupBy, categoryDimension }) {
  return reportGroupKey(holding, { groupBy, categoryDimension, aggregationMode: "instrument" });
}

function valueForField(holding, valueField) {
  if (valueField === "deltaNominal") {
    return deltaNominalFor(holding);
  }
  return holding[valueField] ?? 0;
}

function equivalentPositionFor(holding) {
  if (holding.securityType === "cash") {
    return null;
  }
  if (holding.securityType === "option") {
    if (holding.optionDelta === undefined || holding.optionDelta === null) {
      return null;
    }
    return (holding.quantity ?? 0) * (holding.contractMultiplier ?? 100) * holding.optionDelta;
  }
  return holding.quantity ?? 0;
}

function deltaNominalFor(holding) {
  if (holding.securityType === "cash") {
    return holding.marketValueReportCurrency ?? 0;
  }
  const equivalentPosition = equivalentPositionFor(holding);
  if (equivalentPosition === null) {
    return 0;
  }
  const originalValue = equivalentPosition * (deltaReferencePriceFor(holding) ?? 0);
  return originalValue * (holding.fxRateToReport ?? 1);
}

function deltaReferencePriceFor(holding) {
  if (holding.securityType === "cash") {
    return null;
  }
  if (holding.securityType === "option") {
    return holding.underlyingPrice ?? holding.currentPrice ?? holding.marketPrice ?? null;
  }
  return holding.currentPrice ?? holding.marketPrice ?? null;
}

function deltaWarnings(holdings) {
  return holdings
    .filter((holding) => holding.securityType === "option" && (holding.optionDelta === undefined || holding.optionDelta === null))
    .map((holding) => `Missing option delta for ${holding.instrumentSymbol ?? holding.symbol}; excluded from delta exposure.`);
}

function getBucket(buckets, key) {
  if (!buckets.has(key)) {
    buckets.set(key, {
      equivalentPosition: 0,
      marketValue: 0,
      deltaNominal: 0,
      totalExposureValue: 0,
      totalMarketValue: 0,
      currentPrice: undefined,
      priceCurrency: undefined,
      sourceAccounts: new Set(),
      displayAccounts: new Set(),
      securityTypes: new Set(),
      components: new Map(),
      childBuckets: new Map(),
      deltaValues: [],
      quantity: 0,
    });
  }
  return buckets.get(key);
}

function getComponent(components, key) {
  if (!components.has(key)) {
    components.set(key, {
      value: 0,
      marketValue: 0,
      quantity: 0,
      accounts: new Set(),
      securityTypes: new Set(),
    });
  }
  return components.get(key);
}

function displayAccount(holding) {
  const name = holding.accountName || holding.accountType || "Account";
  const last = String(holding.accountId ?? "").slice(-5);
  return `${name} ${last}`.trim();
}

function reportRowSort(a, b) {
  const aCash = isCashLabel(a.symbol) || isCashLabel(a.category);
  const bCash = isCashLabel(b.symbol) || isCashLabel(b.category);
  if (aCash !== bCash) {
    return aCash ? 1 : -1;
  }
  const categoryCompare = String(a.category ?? "").localeCompare(String(b.category ?? ""));
  if (categoryCompare !== 0) {
    return categoryCompare;
  }
  return Math.abs(b.marketValue ?? 0) - Math.abs(a.marketValue ?? 0);
}

function isCashLabel(value) {
  return String(value ?? "").toUpperCase().startsWith("CASH");
}

function formatOptionDate(value) {
  if (!value) {
    return "";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const year = date.getUTCFullYear();
  return `${day}/${month}/${year}`;
}

function optionDetails(holding) {
  if (holding.securityType !== "option") {
    return "";
  }
  return [formatOptionDate(holding.optionExpiry), holding.optionStrike, holding.optionType].filter(Boolean).join(" ");
}

function dbHoldingToReportHolding(row, labels = new Map(), fx) {
  const underlyingSymbol = row.underlying_symbol;
  const accountRaw = safeObjectJson(row.account_raw_json);
  const raw = safeObjectJson(row.raw_json);
  const marketValueReportCurrency = fx
    ? fx.convert(row.market_value_original, row.currency_original)
    : row.market_value_report_currency;
  const fxRateToReport = fx
    ? fx.convert(1, row.currency_original)
    : row.market_value_original
      ? row.market_value_report_currency / row.market_value_original
      : 1;
  return {
    accountId: row.account_id,
    accountName: row.account_type ?? accountRaw.type ?? accountRaw.clientAccountType,
    accountType: row.account_type,
    symbol: row.symbol,
    underlyingSymbol,
    instrumentSymbol: row.instrument_symbol,
    description: row.description,
    securityType: row.security_type,
    quantity: row.quantity,
    averagePrice: row.average_price,
    currentPrice: row.current_price,
    marketValue: row.market_value_original,
    currency: row.currency_original,
    marketValueReportCurrency,
    fxRateToReport,
    openPnl: row.open_pnl,
    closedPnl: row.closed_pnl,
    industrySector: row.industry,
    riskLabel: labels.get(underlyingSymbol) ?? row.risk_label ?? industryCategory({
      symbol: underlyingSymbol,
      description: row.description,
      securityType: row.security_type,
      currency: row.currency_original,
      industrySector: row.industry,
    }),
    optionType: row.option_type,
    optionExpiry: row.option_expiry,
    optionStrike: row.option_strike,
    contractMultiplier: row.contract_multiplier,
    optionDelta: row.option_delta,
    underlyingPrice: quotePrice(raw.underlyingQuote),
  };
}

function safeObjectJson(value) {
  try {
    return value ? JSON.parse(value) : {};
  } catch {
    return {};
  }
}

function localDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function safeJson(value) {
  try {
    return value ? JSON.parse(value) : [];
  } catch {
    return [];
  }
}

async function fetchLiveFacts({ accountNumbers, fx, labels } = {}) {
  const client = await getLiveClient();
  const allAccounts = mergeManualAccounts(await client.getAccounts());

  const selected = selectAccounts(allAccounts, accountNumbers);
  const accountPositionPairs = await Promise.all(
    selected.map((account) => fetchAccountPositions(client, account)),
  );
  const warnings = accountPositionPairs.flatMap(({ warning }) => warning ? [warning] : []);
  const successfulPairs = accountPositionPairs.filter(({ positions }) => positions);

  const symbolIds = successfulPairs.flatMap(({ positions }) =>
    positions.map((position) => position.symbolId),
  );
  const symbols = await client.getSymbols(symbolIds);
  const symbolsById = new Map(symbols.map((symbol) => [symbol.symbolId, symbol]));
  const optionIds = successfulPairs.flatMap(({ positions }) =>
    positions
      .filter((position) => normalizeSecurityType(symbolsById.get(position.symbolId)?.securityType) === "option")
      .map((position) => position.symbolId),
  );
  const quoteWarnings = [];
  const optionQuotes = await safeMarketCall(
    () => client.getOptionQuotes(optionIds),
    "Could not fetch option quotes/Greeks from Questrade; option delta exposure will be incomplete.",
    quoteWarnings,
  );
  const optionQuotesById = new Map(optionQuotes.map((quote) => [quote.symbolId, quote]));
  const underlyingSymbols = await safeMarketCall(
    () => client.getSymbols(optionQuotes.map((quote) => quote.underlyingId)),
    "Could not fetch underlying symbol metadata for options; option industry categories may be incomplete.",
    quoteWarnings,
  );
  const underlyingSymbolsById = new Map(underlyingSymbols.map((symbol) => [symbol.symbolId, symbol]));
  const underlyingQuotes = await safeMarketCall(
    () => client.getQuotes(optionQuotes.map((quote) => quote.underlyingId)),
    "Could not fetch underlying quotes for options; option delta nominal may be incomplete.",
    quoteWarnings,
  );
  const underlyingQuotesById = new Map(underlyingQuotes.map((quote) => [quote.symbolId, quote]));
  const holdings = successfulPairs.flatMap(({ account, positions }) =>
    positions.map((position) => normalizePosition({
      position,
      account,
      symbolInfo: symbolsById.get(position.symbolId),
      optionQuote: optionQuotesById.get(position.symbolId),
      underlyingSymbolInfo: underlyingSymbolsById.get(optionQuotesById.get(position.symbolId)?.underlyingId),
      underlyingQuote: underlyingQuotesById.get(optionQuotesById.get(position.symbolId)?.underlyingId),
      fx,
      labels,
    })),
  );

  return {
    accounts: selected.map(safeAccount),
    holdings,
    warnings: [...warnings, ...quoteWarnings],
  };
}

async function safeMarketCall(fn, warning, warnings) {
  try {
    return await fn();
  } catch (error) {
    warnings.push(`${warning} (${error.message})`);
    return [];
  }
}

async function fetchAccountPositions(client, account) {
  try {
    const [positions, balances] = await Promise.all([
      client.getPositions(account.number),
      client.getBalances(account.number),
    ]);
    return {
      account,
      positions: [
        ...positions,
        ...normalizeCashBalances(balances, account),
      ],
    };
  } catch (error) {
    return {
      account,
      warning: `Could not fetch positions for account ${account.number}: ${error.message}`,
    };
  }
}

function normalizeCashBalances(balances, account) {
  const perCurrencyBalances = balances.perCurrencyBalances ?? [];
  return perCurrencyBalances
    .map((balance) => {
      const cash = numberOrZero(balance.cash);
      const currency = balance.currency;
      if (!currency || cash === 0) {
        return undefined;
      }

      return {
        accountId: account.number,
        accountName: account.type ?? account.clientAccountType ?? account.number,
        accountType: account.type ?? account.clientAccountType,
        symbol: `CASH-${currency}`,
        description: `${currency} cash`,
        quantity: cash,
        marketPrice: 1,
        marketValue: cash,
        currency,
        securityType: "cash",
        underlyingSymbol: `CASH-${currency}`,
      };
    })
    .filter(Boolean);
}

function numberOrZero(value) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

async function getLiveClient() {
  if (cachedClientPromise && (cachedClientExpiresAt === 0 || Date.now() < cachedClientExpiresAt)) {
    return cachedClientPromise;
  }

  loadDotEnv();
  cachedClientPromise = QuestradeClient.fromEnv()
    .then((client) => {
      updateDotEnvValue("QUESTRADE_REFRESH_TOKEN", client.tokenSet.refreshToken);
      cachedClientExpiresAt = Date.now() + Math.max((client.tokenSet.expiresIn ?? 1800) - 60, 60) * 1000;
      return client;
    })
    .catch((error) => {
      cachedClientPromise = undefined;
      cachedClientExpiresAt = 0;
      if (error.message.includes("400 Bad Request")) {
        throw new Error(
          "Questrade token refresh failed: 400 Bad Request. The refresh token is invalid, expired, or already consumed. Generate a new manual authorization token in Questrade API Centre and update .env.",
        );
      }
      throw error;
    });

  return cachedClientPromise;
}

function snapshotNeedsRefresh(snapshotId) {
  const snapshot = latestSnapshot();
  const warnings = safeJson(snapshot?.data_quality_warnings_json);
  if (warnings.some((warning) => warning.includes("Could not fetch option quotes"))) {
    return false;
  }
  return snapshotHoldings(snapshotId).some((holding) => {
    if (holding.security_type !== "option") {
      return false;
    }
    if (holding.option_delta === null || holding.option_delta === undefined) {
      return true;
    }
    return !holding.industry || holding.industry === "Options";
  });
}

function normalizePosition({ position, account, symbolInfo = {}, optionQuote = {}, underlyingSymbolInfo = {}, underlyingQuote = {}, fx, labels = new Map() }) {
  if (position.securityType === "cash") {
    const marketValueReportCurrency = fx ? fx.convert(position.marketValue, position.currency) : position.marketValue;
    return {
      ...position,
      marketValueReportCurrency,
      fxRateToReport: fx ? fx.convert(1, position.currency) : 1,
      riskLabel: "Cash",
      industrySector: "Cash",
      industryGroup: "Cash",
    };
  }

  const securityType = normalizeSecurityType(symbolInfo.securityType);
  const optionDeliverable = symbolInfo.optionContractDeliverables?.underlyings?.[0];
  const symbol = position.symbol ?? symbolInfo.symbol;
  const underlyingSymbol = firstPresent(
    optionDeliverable?.underlyingSymbol,
    symbolInfo.optionRoot,
    symbol,
  );
  const currency = symbolInfo.currency ?? inferCurrency(symbol);
  const marketValue = position.currentMarketValue ?? position.marketValue ?? 0;
  const currentPrice = position.currentPrice ?? position.marketPrice ?? 0;
  const marketValueReportCurrency = fx ? fx.convert(marketValue, currency) : marketValue;
  const fxRateToReport = fx ? fx.convert(1, currency) : 1;
  const optionDelta = optionQuote.delta ?? position.optionDelta;
  const underlyingPrice = quotePrice(underlyingQuote);
  const categorySymbolInfo = securityType === "option" && underlyingSymbolInfo?.symbolId
    ? underlyingSymbolInfo
    : symbolInfo;
  const category = industryCategory({
    symbol: underlyingSymbol,
    description: categorySymbolInfo.description ?? symbolInfo.description ?? symbol,
    securityType,
    currency,
    industrySector: humanizeEnum(categorySymbolInfo.industrySector),
    industryGroup: humanizeEnum(categorySymbolInfo.industryGroup),
    industrySubGroup: humanizeEnum(categorySymbolInfo.industrySubGroup),
  });
  const riskLabel = labels.get(underlyingSymbol) ?? category ?? "";

  return {
    accountId: account.number,
    accountName: account.type ?? account.clientAccountType ?? account.number,
    accountType: account.type ?? account.clientAccountType,
    symbol,
    description: symbolInfo.description ?? symbol,
    quantity: position.openQuantity ?? position.quantity ?? 0,
    averagePrice: position.averageEntryPrice ?? position.averagePrice,
    marketPrice: currentPrice,
    currentPrice,
    marketValue,
    marketValueReportCurrency,
    fxRateToReport,
    currency,
    securityType,
    underlyingSymbol,
    instrumentSymbol: symbol,
    optionType: symbolInfo.optionType?.toLowerCase() ?? optionQuote.optionType?.toLowerCase(),
    optionExpiry: symbolInfo.optionExpiryDate,
    optionStrike: symbolInfo.optionStrikePrice,
    contractMultiplier: optionDeliverable?.multiplier,
    optionDelta,
    underlyingPrice,
    optionGreeks: {
      gamma: optionQuote.gamma,
      theta: optionQuote.theta,
      vega: optionQuote.vega,
      rho: optionQuote.rho,
      volatility: optionQuote.volatility,
    },
    industrySector: category,
    industryGroup: humanizeEnum(categorySymbolInfo.industryGroup),
    riskLabel,
    openPnl: position.openPnl,
    closedPnl: position.closedPnl,
    sourcePayload: {
      position,
      optionQuote,
      underlyingSymbolInfo,
      underlyingQuote,
    },
  };
}

function firstPresent(...values) {
  return values.find((value) => value !== undefined && value !== null && String(value).trim() !== "");
}

function selectAccounts(accounts, accountNumbers) {
  if (!accountNumbers || accountNumbers.length === 0) {
    return accounts;
  }
  const allowed = new Set(accountNumbers);
  return accounts.filter((account) => allowed.has(account.number));
}

function mergeManualAccounts(accounts) {
  const merged = [...accounts];
  const known = new Set(merged.map((account) => account.number));

  for (const number of manualAccountNumbers()) {
    if (known.has(number)) {
      continue;
    }
    merged.push({
      number,
      type: "Questwealth",
      status: "Manual",
      isPrimary: false,
      clientAccountType: "Manual",
      isManual: true,
    });
  }

  return merged;
}

function manualAccountNumbers() {
  return (process.env.QUESTRADE_EXTRA_ACCOUNT_NUMBERS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function safeAccount(account) {
  return {
    number: account.number,
    type: account.type,
    status: account.status,
    isPrimary: account.isPrimary,
    clientAccountType: account.clientAccountType,
    isManual: Boolean(account.isManual),
  };
}

function normalizeSecurityType(value) {
  if ((value ?? "").toLowerCase() === "cash") {
    return "cash";
  }
  if ((value ?? "").toLowerCase() === "option") {
    return "option";
  }
  return (value ?? "equity").toLowerCase();
}

function inferCurrency(symbol = "") {
  return symbol.endsWith(".TO") || symbol.endsWith(".VN") ? "CAD" : "USD";
}

function envRates() {
  const cadToUsd = Number(process.env.CAD_TO_USD ?? 0.73);
  const usdToCad = Number(process.env.USD_TO_CAD ?? 1.37);
  return {
    "CAD->USD": cadToUsd,
    "USD->CAD": usdToCad,
  };
}

function liveWarnings(positions) {
  const optionCount = positions.filter((position) => position.securityType === "option").length;
  if (optionCount === 0) {
    return [];
  }
  return [
    `${optionCount} option position(s) used option market value because Questrade positions do not include option delta.`,
  ];
}

function humanizeEnum(value) {
  if (!value) {
    return undefined;
  }
  return String(value)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ");
}

class LiveCategoryBook {
  categoryFor(position, dimension) {
    if (dimension === "industry") {
      return industryCategory(position) ?? UNCATEGORIZED;
    }
    if (dimension === "risk_factor") {
      return securityLabel(position) ?? UNCATEGORIZED;
    }
    return UNCATEGORIZED;
  }

  assignmentsFor(position) {
    return {
      industry: this.categoryFor(position, "industry"),
      risk_factor: this.categoryFor(position, "risk_factor"),
    };
  }
}

function securityLabel(position) {
  if (position.securityType === "cash") {
    return "Cash";
  }
  if (position.securityType === "option") {
    return "Options";
  }
  const symbol = normalizedUnderlying(position) || normalizedSymbol(position);
  if (symbol.endsWith(".TO") || position.currency === "CAD") {
    return "Canadian Listed";
  }
  return position.securityType ? humanizeEnum(position.securityType) : undefined;
}

function industryCategory(position) {
  const explicit = position.industrySector ?? position.industryGroup ?? position.industrySubGroup;
  if (explicit && explicit !== "stock" && explicit !== "Canadian Listed") {
    return explicit;
  }
  const derived = derivedIndustryCategory(position);
  if (derived) {
    return derived;
  }
  const label = securityLabel(position);
  return label === "stock" ? "Equity" : label;
}

function derivedIndustryCategory(position) {
  if (position.securityType === "cash") {
    return "Cash";
  }
  const symbol = String(position.underlyingSymbol ?? position.symbol ?? "").toUpperCase();
  const description = String(position.description ?? "").toUpperCase();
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
  if (symbol.endsWith(".TO") || position.currency === "CAD") {
    return "Canadian Listed";
  }
  return undefined;
}

function quotePrice(quote = {}) {
  if (quote.lastTradePrice !== undefined && quote.lastTradePrice !== null) {
    return quote.lastTradePrice;
  }
  if (quote.lastTradePriceTrHrs !== undefined && quote.lastTradePriceTrHrs !== null) {
    return quote.lastTradePriceTrHrs;
  }
  if (quote.bidPrice !== undefined && quote.askPrice !== undefined && quote.bidPrice !== null && quote.askPrice !== null) {
    return (quote.bidPrice + quote.askPrice) / 2;
  }
  return undefined;
}

function roundMoney(value) {
  return Math.round(((value ?? 0) + Number.EPSILON) * 100) / 100;
}

function roundPercent(value) {
  return Math.round(((value ?? 0) + Number.EPSILON) * 10000) / 10000;
}

function roundQuantity(value) {
  return Math.round(((value ?? 0) + Number.EPSILON) * 10000) / 10000;
}
