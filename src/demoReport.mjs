import { existsSync } from "node:fs";
import { join } from "node:path";

import { withDatabasePath } from "./db.mjs";
import { latestSnapshot, snapshotAccounts } from "./db.mjs";
import { makeStoredReport } from "./liveReport.mjs";

export const DEMO_DB_PATH = join(process.cwd(), "data", "demo-questrade-reports.sqlite");

export function makeDemoReport({
  report = "delta",
  groupBy = "category",
  categoryDimension = "industry",
  currency = "USD",
  accountNumbers,
  aggregationMode = "underlying",
  includeCash = true,
} = {}) {
  if (!existsSync(DEMO_DB_PATH)) {
    return {
      source: "demo",
      report,
      title: "Demo Report",
      accounts: [],
      rows: [],
      tableRows: [],
      warnings: [`Demo database not found at ${DEMO_DB_PATH}. Run npm run seed:demo.`],
    };
  }

  return withDatabasePath(DEMO_DB_PATH, () => ({
    ...makeStoredReport({
      report,
      groupBy,
      categoryDimension,
      currency,
      accountNumbers,
      aggregationMode,
      includeCash,
    }),
    source: "demo",
  }));
}

export function fetchDemoAccounts() {
  if (!existsSync(DEMO_DB_PATH)) {
    return [];
  }
  return withDatabasePath(DEMO_DB_PATH, () => {
    const snapshot = latestSnapshot();
    return snapshot ? snapshotAccounts(snapshot.id) : [];
  });
}
