import assert from "node:assert/strict";
import test from "node:test";

import { FxConverter } from "../src/fx.mjs";
import { makeSnapshot, stackedGrowth } from "../src/reports.mjs";
import { sampleCategories, samplePositions } from "../src/sampleData.mjs";

test("stacked growth can group by category", () => {
  const fx = new FxConverter("USD", {
    "CAD->USD": 0.73,
    "USD->CAD": 1.37,
  });
  const snapshot = makeSnapshot({
    snapshotAt: new Date("2026-05-07T12:00:00.000Z"),
    positions: samplePositions(),
    fx,
    categoryBook: sampleCategories(),
  });

  const points = stackedGrowth({
    snapshots: [snapshot],
    groupBy: "category",
    categoryDimension: "industry",
  });

  assert.equal(points[0].series.Technology, 61750);
  assert.equal(points[0].series.Financials, 3285);
  assert.equal(points[0].series["Broad Market ETF"], 8176);
  assert.equal(points[0].totalMarketValue, 73211);
});
