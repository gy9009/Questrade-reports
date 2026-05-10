import { CategoryBook } from "./categories.mjs";

export function samplePositions() {
  return [
    {
      accountId: "TFSA",
      symbol: "AAPL",
      description: "Apple Inc.",
      quantity: 25,
      marketPrice: 190,
      marketValue: 4750,
      currency: "USD",
    },
    {
      accountId: "MARGIN",
      symbol: "AAPL 2027-01-15 C 200",
      description: "Apple call option",
      securityType: "option",
      quantity: 10,
      marketPrice: 12,
      marketValue: 12000,
      currency: "USD",
      underlyingSymbol: "AAPL",
      optionType: "call",
      optionExpiry: "2027-01-15",
      optionStrike: 200,
      optionDelta: 0.3,
      underlyingPrice: 190,
    },
    {
      accountId: "RRSP",
      symbol: "VFV",
      description: "Vanguard S&P 500 Index ETF",
      quantity: 80,
      marketPrice: 140,
      marketValue: 11200,
      currency: "CAD",
    },
    {
      accountId: "TFSA",
      symbol: "RY",
      description: "Royal Bank of Canada",
      quantity: 30,
      marketPrice: 150,
      marketValue: 4500,
      currency: "CAD",
    },
  ];
}

export function sampleCategories() {
  return new CategoryBook([
    { matchType: "underlying_symbol", matchValue: "AAPL", categoryDimension: "industry", categoryName: "Technology", priority: 10 },
    { matchType: "symbol", matchValue: "VFV", categoryDimension: "industry", categoryName: "Broad Market ETF", priority: 10 },
    { matchType: "symbol", matchValue: "RY", categoryDimension: "industry", categoryName: "Financials", priority: 10 },
    { matchType: "underlying_symbol", matchValue: "AAPL", categoryDimension: "risk_factor", categoryName: "Growth", priority: 10 },
    { matchType: "symbol", matchValue: "VFV", categoryDimension: "risk_factor", categoryName: "Index Beta", priority: 10 },
    { matchType: "symbol", matchValue: "RY", categoryDimension: "risk_factor", categoryName: "Dividend", priority: 10 },
  ]);
}
