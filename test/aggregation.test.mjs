import assert from "node:assert/strict";
import test from "node:test";

import { aggregateExposure } from "../src/aggregation.mjs";
import { FxConverter } from "../src/fx.mjs";
import { sampleCategories, samplePositions } from "../src/sampleData.mjs";

const fx = new FxConverter("USD", {
  "CAD->USD": 0.73,
  "USD->CAD": 1.37,
});

test("option delta exposure is combined with direct underlying stock exposure", () => {
  const rows = aggregateExposure({ positions: samplePositions(), fx });
  const aapl = rows.find((row) => row.key === "AAPL");

  assert.equal(aapl.directMarketValue, 4750);
  assert.equal(aapl.optionDeltaMarketValue, 57000);
  assert.equal(aapl.totalExposureValue, 61750);
});

test("category grouping uses underlying symbol for options", () => {
  const rows = aggregateExposure({
    positions: samplePositions(),
    fx,
    categoryBook: sampleCategories(),
    groupBy: "category",
    categoryDimension: "industry",
  });
  const technology = rows.find((row) => row.key === "Technology");

  assert.equal(technology.totalExposureValue, 61750);
  assert.deepEqual(technology.sourceAccounts, ["MARGIN", "TFSA"]);
});

test("CAD positions are converted into the report currency", () => {
  const rows = aggregateExposure({ positions: samplePositions(), fx });
  const vfv = rows.find((row) => row.key === "VFV");

  assert.equal(vfv.totalExposureValue, 8176);
});
