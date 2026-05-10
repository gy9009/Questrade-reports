const colors = ["#1b7f79", "#c84630", "#496ddb", "#d89b22", "#7b5ea7", "#2f855a", "#8a3ffc", "#607d3b"];

const state = {
  source: "live",
  report: "delta",
  groupBy: "symbol",
  category: "industry",
  currency: "USD",
  aggregationMode: "underlying",
  includeCash: true,
  accounts: [],
};

const elements = {
  canvas: document.querySelector("#chart"),
  legend: document.querySelector("#legend"),
  warnings: document.querySelector("#warnings"),
  sourceLabel: document.querySelector("#sourceLabel"),
  totalValue: document.querySelector("#totalValue"),
  largestBucket: document.querySelector("#largestBucket"),
  activeCurrency: document.querySelector("#activeCurrency"),
  chartMode: document.querySelector("#chartMode"),
  chartTitle: document.querySelector("#chartTitle"),
  statusText: document.querySelector("#statusText"),
  tableTitle: document.querySelector("#tableTitle"),
  tableHead: document.querySelector("#tableHead"),
  tableBody: document.querySelector("#tableBody"),
  report: document.querySelector("#report"),
  groupBy: document.querySelector("#groupBy"),
  category: document.querySelector("#category"),
  currency: document.querySelector("#currency"),
  aggregationMode: document.querySelector("#aggregationMode"),
  includeCash: document.querySelector("#includeCash"),
  accounts: document.querySelector("#accounts"),
};

document.querySelectorAll("input[name='source']").forEach((input) => {
  input.addEventListener("change", () => {
    state.source = input.value;
    elements.accounts.disabled = state.source !== "live";
    loadCurrent();
  });
});

[elements.report, elements.groupBy, elements.category, elements.currency, elements.aggregationMode, elements.includeCash, elements.accounts].forEach((control) => {
  control.addEventListener("change", () => {
    syncState();
    loadCurrent();
  });
});

initialize();

async function initialize() {
  await loadAccounts();
  loadCurrent();
}

function syncState() {
  state.report = elements.report.value;
  state.groupBy = elements.groupBy.value;
  state.category = elements.category.value;
  state.currency = elements.currency.value;
  state.aggregationMode = elements.aggregationMode.value;
  state.includeCash = elements.includeCash.checked;
  state.accounts = selectedAccounts();
}

async function loadCurrent() {
  syncState();
  updateControlVisibility();
  if (state.report === "risk-labels") {
    await loadRiskLabels();
    return;
  }
  await loadReport();
}

async function loadReport() {
  elements.statusText.textContent = "Loading";
  const params = new URLSearchParams({
    report: state.report,
    groupBy: state.groupBy,
    category: state.category,
    currency: state.currency,
    aggregationMode: state.aggregationMode,
    includeCash: String(state.includeCash),
  });
  if (state.accounts.length > 0) {
    params.set("accounts", state.accounts.join(","));
  }

  try {
    const endpoint = state.source === "demo" ? "/api/demo" : "/api/live";
    const response = await fetch(`${endpoint}?${params}`);
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error ?? "Report request failed");
    }
    renderReport(payload);
    elements.statusText.textContent = "Ready";
  } catch (error) {
    renderError(error);
  }
}

async function loadAccounts() {
  try {
    const response = await fetch("/api/accounts");
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error ?? "Account request failed");
    }
    elements.accounts.innerHTML = payload.accounts.map((account) => `
      <option value="${escapeHtml(account.number)}" selected>${escapeHtml(accountLabel(account))}</option>
    `).join("");
    state.accounts = selectedAccounts();
  } catch (error) {
    elements.accounts.innerHTML = `<option>${escapeHtml(error.message)}</option>`;
  }
}

async function loadRiskLabels() {
  elements.statusText.textContent = "Loading";
  try {
    const response = await fetch("/api/risk-labels");
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error ?? "Risk label request failed");
    }
    renderRiskLabels(payload.rows ?? []);
    elements.statusText.textContent = "Ready";
  } catch (error) {
    renderError(error);
  }
}

function renderReport(payload) {
  elements.sourceLabel.textContent = payload.source === "live" ? "Live Questrade report" : "Local demo report";
  elements.activeCurrency.textContent = state.currency;
  renderWarnings(payload.warnings ?? []);

  if (payload.report === "growth") {
    renderGrowth(payload);
    return;
  }
  if (payload.report === "pnl") {
    renderPnl(payload);
    return;
  }
  renderDelta(payload);
}

function renderDelta(payload) {
  const rows = payload.rows ?? [];
  const total = rows.reduce((sum, row) => sum + row.totalExposureValue, 0);
  elements.totalValue.textContent = formatMoney(total, state.currency);
  elements.largestBucket.textContent = rows[0]?.label ?? "-";
  elements.chartMode.textContent = "Delta Exposure";
  elements.chartTitle.textContent = chartTitle("Delta Exposure");
  elements.tableTitle.textContent = "Delta Exposure Table";
  drawPie(rows, "totalExposureValue");
  renderLegendRows(rows, "totalExposureValue");
  renderDeltaTable(payload.tableRows ?? []);
}

function renderPnl(payload) {
  const rows = payload.rows ?? [];
  const total = rows.reduce((sum, row) => sum + row.totalExposureValue, 0);
  elements.totalValue.textContent = formatMoney(total, state.currency);
  elements.largestBucket.textContent = rows[0]?.label ?? "-";
  elements.chartMode.textContent = "P&L";
  elements.chartTitle.textContent = chartTitle("Market Value Allocation");
  elements.tableTitle.textContent = "P&L Detail Table";
  drawPie(rows, "totalExposureValue");
  renderLegendRows(rows, "totalExposureValue");
  renderPnlTable(payload.tableRows ?? []);
}

function renderGrowth(payload) {
  const points = payload.points ?? [];
  const latest = points.at(-1);
  const entries = Object.entries(latest?.series ?? {}).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  elements.totalValue.textContent = formatMoney(latest?.totalMarketValue ?? 0, state.currency);
  elements.largestBucket.textContent = entries[0]?.[0] ?? "-";
  elements.chartMode.textContent = "Growth";
  elements.chartTitle.textContent = "Portfolio Market Value Trend";
  elements.tableTitle.textContent = "Snapshot Summary";
  drawStackedArea(points);
  renderLegend(entries.map(([label, value], index) => ({
    label,
    value: formatMoney(value, state.currency),
    color: colors[index % colors.length],
  })));
  renderGrowthTable(payload.tableRows ?? []);
}

function renderRiskLabels(rows) {
  clearCanvas();
  elements.sourceLabel.textContent = "Risk label management";
  elements.totalValue.textContent = `${rows.length}`;
  elements.largestBucket.textContent = "Editable";
  elements.activeCurrency.textContent = "-";
  elements.chartMode.textContent = "Settings";
  elements.chartTitle.textContent = "Risk Labels";
  elements.tableTitle.textContent = "Risk Label Management";
  elements.legend.innerHTML = "";
  elements.warnings.innerHTML = "";
  elements.tableHead.innerHTML = `
    <tr>
      <th>Underlying</th>
      <th>Description</th>
      <th>Security Types</th>
      <th>Industry</th>
      <th>Accounts</th>
      <th>Risk Label</th>
      <th>Action</th>
    </tr>
  `;
  elements.tableBody.innerHTML = rows.map((row) => `
    <tr>
      <td>${escapeHtml(row.underlyingSymbol)}</td>
      <td>${escapeHtml(row.description ?? "")}</td>
      <td>${escapeHtml((row.securityTypes ?? []).join(", "))}</td>
      <td>${escapeHtml(row.industry ?? "")}</td>
      <td>${escapeHtml((row.accounts ?? []).join(", "))}</td>
      <td><input class="risk-input" data-symbol="${escapeHtml(row.underlyingSymbol)}" value="${escapeHtml(row.riskLabel ?? "")}" placeholder="Risk label"></td>
      <td><button class="save-risk" data-symbol="${escapeHtml(row.underlyingSymbol)}">Save</button></td>
    </tr>
  `).join("");
  document.querySelectorAll(".save-risk").forEach((button) => {
    button.addEventListener("click", () => saveRiskLabel(button.dataset.symbol));
  });
}

async function saveRiskLabel(underlyingSymbol) {
  const input = document.querySelector(`.risk-input[data-symbol="${CSS.escape(underlyingSymbol)}"]`);
  elements.statusText.textContent = "Saving";
  try {
    const response = await fetch("/api/risk-labels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ underlyingSymbol, riskLabel: input.value.trim() }),
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error ?? "Save failed");
    }
    renderRiskLabels(payload.rows ?? []);
    elements.statusText.textContent = "Saved";
  } catch (error) {
    renderError(error);
  }
}

function drawPie(rows, valueKey) {
  const { ctx, width, height } = setupCanvas();
  const total = rows.reduce((sum, row) => sum + Math.abs(row[valueKey] ?? 0), 0);
  const centerX = width * 0.42;
  const centerY = height * 0.5;
  const radius = Math.min(width, height) * 0.33;
  const innerRadius = radius * 0.58;
  let angle = -Math.PI / 2;

  rows.forEach((row, index) => {
    const slice = total === 0 ? 0 : (Math.abs(row[valueKey]) / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.arc(centerX, centerY, radius, angle, angle + slice);
    ctx.closePath();
    ctx.fillStyle = colors[index % colors.length];
    ctx.fill();
    angle += slice;
  });

  ctx.beginPath();
  ctx.arc(centerX, centerY, innerRadius, 0, Math.PI * 2);
  ctx.fillStyle = "#fffdfa";
  ctx.fill();
  ctx.fillStyle = "#667085";
  ctx.font = "16px system-ui";
  ctx.textAlign = "center";
  ctx.fillText("Total", centerX, centerY - 8);
  ctx.fillStyle = "#1f2933";
  ctx.font = "700 28px system-ui";
  ctx.fillText(formatCompact(rows.reduce((sum, row) => sum + (row[valueKey] ?? 0), 0), state.currency), centerX, centerY + 26);
}

function drawStackedArea(points) {
  const { ctx, width, height } = setupCanvas();
  const margin = { top: 28, right: 24, bottom: 64, left: 86 };
  const chartWidth = width - margin.left - margin.right;
  const chartHeight = height - margin.top - margin.bottom;
  const keys = [...new Set(points.flatMap((point) => Object.keys(point.series)))].sort();
  const maxTotal = Math.max(...points.map((point) => point.totalMarketValue), 1);
  drawAxis(ctx, margin, chartWidth, chartHeight, maxTotal);

  const cumulative = points.map(() => 0);
  keys.forEach((key, keyIndex) => {
    const topPoints = [];
    const bottomPoints = [];
    points.forEach((point, pointIndex) => {
      const value = point.series[key] ?? 0;
      const x = pointX(pointIndex, points.length, margin.left, chartWidth);
      const bottom = cumulative[pointIndex];
      const top = bottom + value;
      bottomPoints.push([x, pointY(bottom, maxTotal, margin.top, chartHeight)]);
      topPoints.push([x, pointY(top, maxTotal, margin.top, chartHeight)]);
      cumulative[pointIndex] = top;
    });

    ctx.beginPath();
    topPoints.forEach(([x, y], index) => index === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
    [...bottomPoints].reverse().forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.closePath();
    ctx.fillStyle = withAlpha(colors[keyIndex % colors.length], 0.78);
    ctx.fill();
    ctx.strokeStyle = colors[keyIndex % colors.length];
    ctx.stroke();
  });

  points.forEach((point, pointIndex) => {
    const x = pointX(pointIndex, points.length, margin.left, chartWidth);
    ctx.fillStyle = "#667085";
    ctx.font = "13px system-ui";
    ctx.textAlign = "center";
    ctx.fillText(formatDate(point.snapshotAt), x, height - 28);
  });
}

function drawAxis(ctx, margin, chartWidth, chartHeight, maxTotal) {
  ctx.strokeStyle = "#d8d3c9";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(margin.left, margin.top);
  ctx.lineTo(margin.left, margin.top + chartHeight);
  ctx.lineTo(margin.left + chartWidth, margin.top + chartHeight);
  ctx.stroke();
  ctx.fillStyle = "#667085";
  ctx.font = "12px system-ui";
  ctx.textAlign = "right";
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = (maxTotal / 4) * tick;
    const y = margin.top + chartHeight - (chartHeight / 4) * tick;
    ctx.fillText(formatCompact(value, state.currency), margin.left - 10, y + 4);
    ctx.strokeStyle = "#eee8de";
    ctx.beginPath();
    ctx.moveTo(margin.left, y);
    ctx.lineTo(margin.left + chartWidth, y);
    ctx.stroke();
  }
}

function renderDeltaTable(rows) {
  elements.tableHead.innerHTML = `
    <tr><th>Symbol</th><th>Equivalent Position</th><th>Current Price</th><th>Market Value</th><th>Accounts</th></tr>
  `;
  elements.tableBody.innerHTML = rows.map((row) => `
    <tr>
      <td>${escapeHtml(row.symbol)}</td>
      <td>${formatNumber(row.equivalentPosition)}</td>
      <td>${row.currentPrice === null ? "" : formatMoney(row.currentPrice, state.currency)}</td>
      <td>${formatMoney(row.marketValue, state.currency)}</td>
      <td>${escapeHtml(row.sourceAccounts.join(", "))}</td>
    </tr>
  `).join("");
}

function renderPnlTable(rows) {
  elements.tableHead.innerHTML = `
    <tr><th>Symbol</th><th>Option Details</th><th>Qty</th><th>Avg Price</th><th>Current Price</th><th>Original Value</th><th>Market Value</th><th>Open P&L</th><th>Closed P&L</th><th>Account</th></tr>
  `;
  elements.tableBody.innerHTML = rows.map((row) => `
    <tr>
      <td>${escapeHtml(row.symbol)}</td>
      <td>${escapeHtml(row.optionDetails)}</td>
      <td>${row.quantity === null ? "" : formatNumber(row.quantity)}</td>
      <td>${row.averagePrice === null ? "" : formatMoney(row.averagePrice, row.priceCurrency)}</td>
      <td>${row.currentPrice === null ? "" : formatMoney(row.currentPrice, row.priceCurrency)}</td>
      <td>${formatMoney(row.originalValue, row.originalCurrency)}</td>
      <td>${formatMoney(row.marketValue, state.currency)}</td>
      <td>${row.openPnl === null ? "" : formatMoney(row.openPnl, state.currency)}</td>
      <td>${row.closedPnl === null ? "" : formatMoney(row.closedPnl, state.currency)}</td>
      <td>${escapeHtml(row.accountId)}</td>
    </tr>
  `).join("");
}

function renderGrowthTable(rows) {
  elements.tableHead.innerHTML = `
    <tr><th>Date</th><th>Total MV</th><th>Cash MV</th><th>Invested MV</th><th>Period Change</th><th>Cumulative Change</th></tr>
  `;
  elements.tableBody.innerHTML = rows.map((row) => `
    <tr>
      <td>${escapeHtml(row.snapshotDate)}</td>
      <td>${formatMoney(row.totalMarketValue, state.currency)}</td>
      <td>${formatMoney(row.cashMarketValue, state.currency)}</td>
      <td>${formatMoney(row.investedMarketValue, state.currency)}</td>
      <td>${formatMoney(row.periodChange, state.currency)}</td>
      <td>${formatMoney(row.cumulativeChange, state.currency)}</td>
    </tr>
  `).join("");
}

function renderLegendRows(rows, valueKey) {
  renderLegend(rows.map((row, index) => ({
    label: row.label,
    value: `${formatMoney(row[valueKey] ?? 0, state.currency)} | ${(row.percentOfPortfolio ?? 0).toFixed(2)}%`,
    color: colors[index % colors.length],
  })));
}

function renderLegend(items) {
  elements.legend.innerHTML = items.map((item) => `
    <div class="legend-item">
      <span class="legend-swatch" style="background:${item.color}"></span>
      <span><strong>${escapeHtml(item.label)}</strong>${escapeHtml(item.value)}</span>
    </div>
  `).join("");
}

function renderWarnings(warnings) {
  elements.warnings.innerHTML = warnings.map((warning) => `<div class="warning">${escapeHtml(warning)}</div>`).join("");
}

function renderError(error) {
  elements.statusText.textContent = error.message;
  renderWarnings([error.message]);
}

function updateControlVisibility() {
  const reportControlsDisabled = state.report === "risk-labels";
  elements.groupBy.disabled = reportControlsDisabled;
  elements.category.disabled = reportControlsDisabled || state.groupBy !== "category";
  elements.currency.disabled = reportControlsDisabled;
  elements.aggregationMode.disabled = reportControlsDisabled || state.report === "growth";
  elements.includeCash.disabled = reportControlsDisabled;
}

function selectedAccounts() {
  return [...elements.accounts.selectedOptions].map((option) => option.value).filter(Boolean);
}

function accountLabel(account) {
  return [account.type, account.clientAccountType, account.number].filter(Boolean).join(" ");
}

function chartTitle(prefix) {
  const grouping = state.groupBy === "symbol" ? "Symbol" : state.category === "risk_factor" ? "Risk Label" : "Industry";
  return `${prefix} by ${grouping}`;
}

function setupCanvas() {
  const ratio = window.devicePixelRatio || 1;
  const rect = elements.canvas.getBoundingClientRect();
  const width = Math.max(320, rect.width);
  const height = 460;
  elements.canvas.width = Math.floor(width * ratio);
  elements.canvas.height = Math.floor(height * ratio);
  elements.canvas.style.height = `${height}px`;
  const ctx = elements.canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

function clearCanvas() {
  const { ctx, width, height } = setupCanvas();
  ctx.clearRect(0, 0, width, height);
}

function pointX(index, count, left, chartWidth) {
  if (count <= 1) return left + chartWidth / 2;
  return left + (chartWidth / (count - 1)) * index;
}

function pointY(value, maxValue, top, chartHeight) {
  return top + chartHeight - (value / maxValue) * chartHeight;
}

function withAlpha(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function formatMoney(value, currency) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(value ?? 0);
}

function formatCompact(value, currency) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(value ?? 0);
}

function formatNumber(value) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(value ?? 0);
}

function formatDate(value) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
