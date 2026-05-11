#!/usr/bin/env node
import { pathToFileURL } from "node:url";

import { loadDotEnv, updateDotEnvValue } from "./env.mjs";
import { makeDemoReport } from "./demoReport.mjs";
import { QuestradeClient } from "./questradeClient.mjs";

export async function main(argv = process.argv.slice(2)) {
  const { command, options } = parseArgs(argv);
  if (command === "accounts") {
    return accounts();
  }
  if (command === "demo") {
    return demo(options);
  }

  usage();
  return 1;
}

function demo(options) {
  const report = makeDemoReport({
    report: options.report ?? "delta",
    groupBy: options.groupBy ?? "symbol",
    categoryDimension: options.category ?? "industry",
    currency: options.currency ?? "USD",
  });
  console.log(JSON.stringify(report, null, 2));
  return 0;
}

async function accounts() {
  loadDotEnv();
  const client = await QuestradeClient.fromEnv();
  const accounts = await client.getAccounts();
  updateDotEnvValue("QUESTRADE_REFRESH_TOKEN", client.tokenSet.refreshToken);
  const safeAccounts = accounts.map((account) => ({
    type: account.type,
    number: account.number,
    status: account.status,
    isPrimary: account.isPrimary,
    isBilling: account.isBilling,
    clientAccountType: account.clientAccountType,
  }));

  console.log(JSON.stringify({ accounts: safeAccounts }, null, 2));
  return 0;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith("--")) {
      continue;
    }
    const key = toCamelCase(token.slice(2));
    options[key] = rest[index + 1];
    index += 1;
  }
  return { command, options };
}

function toCamelCase(value) {
  return value.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function usage() {
  console.error("Usage:");
  console.error("  node src/cli.mjs demo [--report delta|pnl|growth] [--group-by symbol|category] [--category industry|risk_factor] [--currency USD|CAD]");
  console.error("  node src/cli.mjs accounts");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
}
