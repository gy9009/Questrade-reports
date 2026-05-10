import { normalizedSymbol, normalizedUnderlying } from "./categories.mjs";
import { isOption, optionDeltaExposureValue, positionMarketValue, roundMoney } from "./aggregation.mjs";

export function makeSnapshot({ snapshotAt, positions, fx, categoryBook }) {
  const holdings = positions.map((position) => {
    const warnings = [];
    let directMarketValue = 0;
    let optionDeltaMarketValue = 0;

    if (isOption(position)) {
      try {
        optionDeltaMarketValue = fx.convert(optionDeltaExposureValue(position), position.currency);
      } catch (error) {
        warnings.push(error.message);
      }
    } else {
      directMarketValue = fx.convert(positionMarketValue(position), position.currency);
    }

    return {
      accountId: position.accountId,
      symbol: normalizedSymbol(position),
      underlyingSymbol: normalizedUnderlying(position),
      securityType: position.securityType ?? "equity",
      reportCurrency: fx.reportCurrency,
      directMarketValue: roundMoney(directMarketValue),
      optionDeltaMarketValue: roundMoney(optionDeltaMarketValue),
      totalExposureValue: roundMoney(directMarketValue + optionDeltaMarketValue),
      categoryAssignments: categoryBook?.assignmentsFor(position) ?? {},
      warnings,
    };
  });

  return {
    snapshotAt: snapshotAt.toISOString(),
    reportCurrency: fx.reportCurrency,
    accountsIncluded: [...new Set(positions.map((position) => position.accountId))].sort(),
    holdings,
  };
}

export function stackedGrowth({ snapshots, groupBy = "symbol", categoryDimension }) {
  return [...snapshots]
    .sort((a, b) => a.snapshotAt.localeCompare(b.snapshotAt))
    .map((snapshot) => {
      const series = new Map();
      for (const holding of snapshot.holdings) {
        const key = growthKey(holding, groupBy, categoryDimension);
        series.set(key, roundMoney((series.get(key) ?? 0) + holding.totalExposureValue));
      }

      const sortedSeries = Object.fromEntries([...series.entries()].sort(([a], [b]) => a.localeCompare(b)));
      return {
        snapshotAt: snapshot.snapshotAt,
        reportCurrency: snapshot.reportCurrency,
        totalMarketValue: roundMoney([...series.values()].reduce((sum, value) => sum + value, 0)),
        series: sortedSeries,
      };
    });
}

function growthKey(holding, groupBy, categoryDimension) {
  if (groupBy === "symbol") {
    return holding.underlyingSymbol;
  }
  if (groupBy === "category") {
    if (!categoryDimension) {
      throw new Error("categoryDimension is required for category growth");
    }
    return holding.categoryAssignments[categoryDimension] ?? "Uncategorized";
  }
  throw new Error(`Unsupported groupBy value: ${groupBy}`);
}
