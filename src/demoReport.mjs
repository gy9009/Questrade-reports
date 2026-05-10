import { aggregateExposure } from "./aggregation.mjs";
import { FxConverter } from "./fx.mjs";
import { makeSnapshot, stackedGrowth } from "./reports.mjs";
import { sampleCategories, samplePositions } from "./sampleData.mjs";

const DEFAULT_RATES = {
  "CAD->USD": 0.73,
  "USD->CAD": 1.37,
};

export function makeDemoReport({
  report = "pie",
  groupBy = "category",
  categoryDimension = "industry",
  currency = "USD",
} = {}) {
  const fx = new FxConverter(currency, DEFAULT_RATES);
  const positions = samplePositions();
  const categoryBook = sampleCategories();

  if (report === "growth") {
    return {
      report,
      points: makeGrowthPoints({ positions, fx, categoryBook, groupBy, categoryDimension }),
    };
  }

  return {
    report: "pie",
    rows: aggregateExposure({
      positions,
      fx,
      categoryBook,
      groupBy,
      categoryDimension,
    }),
  };
}

function makeGrowthPoints({ positions, fx, categoryBook, groupBy, categoryDimension }) {
  const current = new Date("2026-05-07T12:00:00.000Z");
  const earlierPositions = positions.map((position) => ({
    ...position,
    marketValue: position.marketValue === undefined ? undefined : position.marketValue * 0.9,
    underlyingPrice: position.underlyingPrice === undefined ? undefined : position.underlyingPrice * 0.9,
  }));

  const snapshots = [
    makeSnapshot({
      snapshotAt: new Date(current.getTime() - 30 * 24 * 60 * 60 * 1000),
      positions: earlierPositions,
      fx,
      categoryBook,
    }),
    makeSnapshot({ snapshotAt: current, positions, fx, categoryBook }),
  ];

  return stackedGrowth({ snapshots, groupBy, categoryDimension });
}
