#!/usr/bin/env node
import { rmSync } from "node:fs";
import { pathToFileURL } from "node:url";

const { DEMO_DB_PATH } = await import("./demoReport.mjs");
const { setRiskLabel, upsertDailySnapshot, withDatabasePath } = await import("./db.mjs");

const accounts = [
  { number: "DEMO7405", type: "Margin", status: "Active", isPrimary: true, clientAccountType: "Individual" },
  { number: "DEMO0324", type: "RRSP", status: "Active", isPrimary: false, clientAccountType: "Individual" },
  { number: "DEMO0328", type: "TFSA", status: "Active", isPrimary: false, clientAccountType: "Individual" },
];

const riskOverrides = [
  ["AAPL", "Consumer"],
  ["NVDA", "AI"],
  ["AMD", "AI-infra"],
  ["XQQ.TO", "nasdaq"],
  ["XSP.TO", "sp500"],
  ["ZCN.TO", "Index-CAN"],
  ["XEF.TO", "Index-dev market"],
  ["BTC", "Crypto"],
  ["ETHE", "Crypto"],
];

export function seedDemoDatabase() {
  rmSync(DEMO_DB_PATH, { force: true });
  withDatabasePath(DEMO_DB_PATH, () => {
    for (const snapshot of demoSnapshots()) {
      upsertDailySnapshot({
        snapshotAt: snapshot.snapshotAt,
        reportCurrency: "USD",
        fxRates: {
          "CAD->USD": 0.73,
          "USD->CAD": 1.37,
        },
        accounts,
        holdings: snapshot.holdings,
        warnings: [],
      });
    }

    for (const [underlyingSymbol, riskLabel] of riskOverrides) {
      setRiskLabel({ underlyingSymbol, riskLabel });
    }
  });
  return DEMO_DB_PATH;
}

function demoSnapshots() {
  return [
    {
      snapshotAt: new Date("2026-05-08T20:30:00.000Z"),
      holdings: [
        ...demoHoldings({ priceScale: 0.93, quantityScale: 0.92, cashUsd: 42500, cashCad: 7600 }),
      ],
    },
    {
      snapshotAt: new Date("2026-05-09T20:30:00.000Z"),
      holdings: [
        ...demoHoldings({ priceScale: 0.97, quantityScale: 0.97, cashUsd: 47000, cashCad: 6900 }),
        stock("DEMO0328", "SPCE", "Virgin Galactic Holdings", 220, 2.7, "USD", "Industrial"),
      ],
    },
    {
      snapshotAt: new Date("2026-05-10T20:30:00.000Z"),
      holdings: demoHoldings({ priceScale: 1, quantityScale: 1, cashUsd: 50500, cashCad: 6200 }),
    },
  ];
}

function demoHoldings({ priceScale, quantityScale, cashUsd, cashCad }) {
  const q = (value) => roundQuantity(value * quantityScale);
  const p = (value) => roundMoney(value * priceScale);
  return [
    stock("DEMO7405", "NVDA", "NVIDIA Corp.", q(90), p(215.2), "USD", "Technology"),
    stock("DEMO7405", "AMD", "Advanced Micro Devices", q(45), p(455.19), "USD", "Technology"),
    stock("DEMO7405", "GOOG", "Alphabet Inc.", q(24), p(397.05), "USD", "Communication Services"),
    stock("DEMO0324", "AAPL", "Apple Inc.", q(30), p(293.32), "USD", "Technology"),
    stock("DEMO0328", "UBER", "Uber Technologies", q(65), p(75.45), "USD", "Technology"),
    stock("DEMO0328", "BILI", "Bilibili Inc.", q(140), p(22.06), "USD", "Communication Services"),
    stock("DEMO0324", "ICLN", "iShares Trust Global Clean Energy ETF", q(520), p(21.16), "USD", "Clean Energy"),
    stock("DEMO7405", "BTC", "Grayscale Bitcoin Mini Trust ETF", q(260), p(36.16), "USD", "Crypto"),
    stock("DEMO0328", "ETHE", "Grayscale Ethereum Staking ETF", q(180), p(19.17), "USD", "Crypto"),
    stock("DEMO0324", "XQQ.TO", "iShares NASDAQ 100 Index ETF (CAD-Hedged)", q(210), p(71.29), "CAD", "Nasdaq 100"),
    stock("DEMO0324", "XSP.TO", "iShares Core S&P 500 Index ETF (CAD-Hedged)", q(75), p(74.66), "CAD", "S&P 500"),
    stock("DEMO0328", "XEF.TO", "iShares Core MSCI EAFE IMI Index ETF", q(560), p(50.14), "CAD", "Developed Markets"),
    stock("DEMO0328", "ZCN.TO", "BMO S&P/TSX Capped Composite Index ETF", q(430), p(45.65), "CAD", "Canadian Equity"),
    stock("DEMO0324", "CASH.TO", "Global X High Interest Savings ETF", q(40), p(50.02), "CAD", "Cash Equivalent"),
    option("DEMO7405", {
      symbol: "AAPL18Jun26C270.00",
      underlyingSymbol: "AAPL",
      description: "Apple long call",
      quantity: 3,
      premium: p(26.3),
      underlyingPrice: p(293.32),
      delta: 0.8243,
      expiry: "2026-06-18",
      strike: 270,
      industry: "Technology",
    }),
    option("DEMO7405", {
      symbol: "NVDA15Jan27C290.00",
      underlyingSymbol: "NVDA",
      description: "NVIDIA long call",
      quantity: 4,
      premium: p(11.05),
      underlyingPrice: p(215.2),
      delta: 0.272,
      expiry: "2027-01-15",
      strike: 290,
      industry: "Technology",
    }),
    option("DEMO0328", {
      symbol: "AMZN18Jun26C290.00",
      underlyingSymbol: "AMZN",
      description: "Amazon long call",
      quantity: 5,
      premium: p(4.2),
      underlyingPrice: p(230.8),
      delta: 0.2772,
      expiry: "2026-06-18",
      strike: 290,
      industry: "Consumer Cyclical",
    }),
    option("DEMO0324", {
      symbol: "UBER15Jan27C92.50",
      underlyingSymbol: "UBER",
      description: "Uber long call",
      quantity: 2,
      premium: p(4.65),
      underlyingPrice: p(75.45),
      delta: 0.3345,
      expiry: "2027-01-15",
      strike: 92.5,
      industry: "Technology",
    }),
    cash("DEMO7405", "USD", cashUsd * 0.44),
    cash("DEMO7405", "CAD", cashCad * 0.35),
    cash("DEMO0324", "USD", cashUsd * 0.32),
    cash("DEMO0324", "CAD", cashCad * 0.4),
    cash("DEMO0328", "USD", cashUsd * 0.24),
    cash("DEMO0328", "CAD", cashCad * 0.25),
  ];
}

function stock(accountId, symbol, description, quantity, price, currency, industry) {
  return {
    accountId,
    accountName: accountName(accountId),
    accountType: accountName(accountId),
    symbol,
    underlyingSymbol: symbol,
    instrumentSymbol: symbol,
    description,
    securityType: "stock",
    quantity,
    averagePrice: roundMoney(price * 0.88),
    currentPrice: price,
    marketPrice: price,
    marketValue: roundMoney(quantity * price),
    marketValueReportCurrency: convertToUsd(roundMoney(quantity * price), currency),
    currency,
    industrySector: industry,
    riskLabel: industry,
    openPnl: roundMoney(quantity * price * 0.12),
    closedPnl: 0,
    sourcePayload: {
      position: { symbol, openQuantity: quantity, currentPrice: price },
    },
  };
}

function option(accountId, config) {
  const marketValue = roundMoney(config.quantity * 100 * config.premium);
  return {
    accountId,
    accountName: accountName(accountId),
    accountType: accountName(accountId),
    symbol: config.symbol,
    underlyingSymbol: config.underlyingSymbol,
    instrumentSymbol: config.symbol,
    description: config.description,
    securityType: "option",
    quantity: config.quantity,
    averagePrice: roundMoney(config.premium * 0.65),
    currentPrice: config.premium,
    marketPrice: config.premium,
    marketValue,
    marketValueReportCurrency: marketValue,
    currency: "USD",
    industrySector: config.industry,
    riskLabel: config.industry,
    optionType: "call",
    optionExpiry: config.expiry,
    optionStrike: config.strike,
    contractMultiplier: 100,
    optionDelta: config.delta,
    underlyingPrice: config.underlyingPrice,
    openPnl: roundMoney(marketValue * 0.28),
    closedPnl: 0,
    sourcePayload: {
      position: { symbol: config.symbol, openQuantity: config.quantity, currentPrice: config.premium },
      optionQuote: {
        symbol: config.symbol,
        underlying: config.underlyingSymbol,
        delta: config.delta,
        lastTradePrice: config.premium,
      },
      underlyingQuote: {
        symbol: config.underlyingSymbol,
        lastTradePrice: config.underlyingPrice,
        lastTradePriceTrHrs: config.underlyingPrice,
      },
      underlyingSymbolInfo: {
        symbol: config.underlyingSymbol,
        industrySector: config.industry.replaceAll(" ", ""),
        description: config.underlyingSymbol,
      },
    },
  };
}

function cash(accountId, currency, amount) {
  return {
    accountId,
    accountName: accountName(accountId),
    accountType: accountName(accountId),
    symbol: `CASH-${currency}`,
    underlyingSymbol: `CASH-${currency}`,
    instrumentSymbol: `CASH-${currency}`,
    description: `${currency} cash`,
    securityType: "cash",
    quantity: amount,
    currentPrice: 1,
    marketPrice: 1,
    marketValue: amount,
    marketValueReportCurrency: convertToUsd(amount, currency),
    currency,
    industrySector: "Cash",
    riskLabel: "Cash",
    sourcePayload: {},
  };
}

function accountName(accountId) {
  return accounts.find((account) => account.number === accountId)?.type ?? "Account";
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundQuantity(value) {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

function convertToUsd(amount, currency) {
  return currency === "CAD" ? roundMoney(amount * 0.73) : roundMoney(amount);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = seedDemoDatabase();
  console.log(`Seeded demo database: ${path}`);
}
