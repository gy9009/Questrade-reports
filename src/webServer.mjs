#!/usr/bin/env node
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { fetchDemoAccounts, makeDemoReport } from "./demoReport.mjs";
import { riskLabelCandidates, setRiskLabel } from "./db.mjs";
import { fetchLiveAccounts, makeLiveReport } from "./liveReport.mjs";

const root = join(fileURLToPath(new URL("..", import.meta.url)), "web");
const port = Number(process.env.PORT ?? 4173);

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const server = createServer((request, response) => {
  const url = new URL(request.url, `http://${request.headers.host}`);

  if (url.pathname === "/api/demo") {
    handleDemoApi(url, response);
    return;
  }

  if (url.pathname === "/api/live") {
    handleLiveApi(url, response);
    return;
  }

  if (url.pathname === "/api/accounts") {
    handleAccountsApi(url, response);
    return;
  }

  if (url.pathname === "/api/risk-labels") {
    handleRiskLabelsApi(request, response);
    return;
  }

  serveStatic(url.pathname, response);
});

listen(port);

function listen(candidatePort) {
  server.once("error", (error) => {
    if (error.code === "EADDRINUSE" && candidatePort < port + 20) {
      listen(candidatePort + 1);
      return;
    }
    throw error;
  });

  server.listen(candidatePort, () => {
    console.log(`Questrade reports web UI: http://localhost:${candidatePort}`);
  });
}

function handleDemoApi(url, response) {
  try {
    const payload = makeDemoReport({
      report: normalizeReport(url.searchParams.get("report") ?? "delta"),
      groupBy: url.searchParams.get("groupBy") ?? "category",
      categoryDimension: url.searchParams.get("category") ?? "industry",
      currency: url.searchParams.get("currency") ?? "USD",
      accountNumbers: listParam(url.searchParams.get("accounts")),
      aggregationMode: url.searchParams.get("aggregationMode") ?? "underlying",
      includeCash: url.searchParams.get("includeCash") !== "false",
    });
    sendJson(response, 200, payload);
  } catch (error) {
    sendJson(response, 400, { error: error.message });
  }
}

async function handleLiveApi(url, response) {
  try {
    const payload = await makeLiveReport({
      report: normalizeReport(url.searchParams.get("report") ?? "delta"),
      groupBy: url.searchParams.get("groupBy") ?? "category",
      categoryDimension: url.searchParams.get("category") ?? "industry",
      currency: url.searchParams.get("currency") ?? undefined,
      accountNumbers: listParam(url.searchParams.get("accounts")),
      aggregationMode: url.searchParams.get("aggregationMode") ?? "underlying",
      includeCash: url.searchParams.get("includeCash") !== "false",
    });
    sendJson(response, 200, payload);
  } catch (error) {
    sendJson(response, 400, { error: error.message });
  }
}

async function handleRiskLabelsApi(request, response) {
  try {
    if (request.method === "GET") {
      sendJson(response, 200, { rows: riskLabelCandidates() });
      return;
    }
    if (request.method === "POST") {
      const body = await readJson(request);
      setRiskLabel({
        underlyingSymbol: body.underlyingSymbol,
        riskLabel: body.riskLabel,
        notes: body.notes ?? "",
      });
      sendJson(response, 200, { ok: true, rows: riskLabelCandidates() });
      return;
    }
    sendJson(response, 405, { error: "Method not allowed" });
  } catch (error) {
    sendJson(response, 400, { error: error.message });
  }
}

async function handleAccountsApi(url, response) {
  try {
    if (url.searchParams.get("source") === "demo") {
      sendJson(response, 200, { accounts: fetchDemoAccounts() });
      return;
    }
    sendJson(response, 200, { accounts: await fetchLiveAccounts() });
  } catch (error) {
    sendJson(response, 400, { error: error.message });
  }
}

function serveStatic(pathname, response) {
  const requested = pathname === "/" ? "/index.html" : pathname;
  const filePath = normalize(join(root, requested));

  if (!filePath.startsWith(root) || !existsSync(filePath)) {
    sendJson(response, 404, { error: "Not found" });
    return;
  }

  response.writeHead(200, {
    "Content-Type": contentTypes[extname(filePath)] ?? "application/octet-stream",
  });
  createReadStream(filePath).pipe(response);
}

function listParam(value) {
  if (!value) {
    return [];
  }
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

function normalizeReport(report) {
  if (report === "pie") {
    return "delta";
  }
  return report;
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    request.on("error", reject);
  });
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}
