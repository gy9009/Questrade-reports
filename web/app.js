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
  activeSlice: null,
  pieSlices: [],
  tableRows: [],
  tableType: "",
  tableFilter: "",
  tableSort: "category",
  chart: null,
  expandedDeltaRows: new Set(),
};

const elements = {
  chart: document.querySelector("#chart"),
  chartLinks: document.querySelector("#chartLinks"),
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
  tableFilter: document.querySelector("#tableFilter"),
  tableSort: document.querySelector("#tableSort"),
};

document.querySelectorAll("input[name='source']").forEach((input) => {
  input.addEventListener("change", async () => {
    state.source = input.value;
    await loadAccounts();
    loadCurrent();
  });
});

[elements.report, elements.groupBy, elements.category, elements.currency, elements.aggregationMode, elements.includeCash, elements.accounts].forEach((control) => {
  control.addEventListener("change", () => {
    syncState();
    loadCurrent();
  });
});

elements.tableFilter.addEventListener("input", () => {
  state.tableFilter = elements.tableFilter.value.trim().toLowerCase();
  renderCurrentTable();
});

elements.tableSort.addEventListener("change", () => {
  state.tableSort = elements.tableSort.value;
  renderCurrentTable();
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
    const response = await fetch(`/api/accounts?source=${encodeURIComponent(state.source)}`);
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
  elements.chartMode.textContent = "Delta Nominal";
  elements.chartTitle.textContent = chartTitle("Delta Nominal Exposure");
  elements.tableTitle.textContent = "Delta Nominal Table";
  drawPie(rows, "totalExposureValue");
  state.tableType = "delta";
  state.tableRows = payload.tableRows ?? [];
  renderCurrentTable();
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
  state.tableType = "pnl";
  state.tableRows = payload.tableRows ?? [];
  renderCurrentTable();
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
  state.tableType = "growth";
  state.tableRows = payload.tableRows ?? [];
  renderCurrentTable();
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
  elements.chartLinks.innerHTML = "";
  elements.warnings.innerHTML = "";
  state.tableType = "risk";
  state.tableRows = rows;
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

function drawPieLegacy(rows, valueKey) {
  const { ctx, width, height } = setupCanvas();
  const total = rows.reduce((sum, row) => sum + Math.abs(row[valueKey] ?? 0), 0);
  const centerX = width * 0.38;
  const centerY = height * 0.5;
  const radius = Math.min(width, height) * 0.34;
  const innerRadius = radius * 0.62;
  let angle = -Math.PI / 2;
  state.pieSlices = [];

  rows.forEach((row, index) => {
    const slice = total === 0 ? 0 : (Math.abs(row[valueKey]) / total) * Math.PI * 2;
    const startAngle = angle;
    const endAngle = angle + slice;
    const active = state.activeSlice === index;
    const midAngle = startAngle + slice / 2;
    const explode = active ? 13 : 0;
    const offsetX = Math.cos(midAngle) * explode;
    const offsetY = Math.sin(midAngle) * explode;
    ctx.beginPath();
    ctx.moveTo(centerX + offsetX, centerY + offsetY);
    ctx.arc(centerX + offsetX, centerY + offsetY, active ? radius + 5 : radius, startAngle, endAngle);
    ctx.closePath();
    ctx.fillStyle = colors[index % colors.length];
    ctx.fill();
    ctx.strokeStyle = "#fffdfa";
    ctx.lineWidth = active ? 4 : 2;
    ctx.stroke();
    state.pieSlices.push({ index, row, valueKey, centerX, centerY, radius, innerRadius, startAngle, endAngle, midAngle, color: colors[index % colors.length], percent: total === 0 ? 0 : (Math.abs(row[valueKey]) / total) * 100 });
    angle = endAngle;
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
  renderPieLegend(rows, valueKey, total);
}

function redrawActivePie() {
  const rows = state.pieSlices.map((slice) => slice.row);
  const valueKey = state.pieSlices[0]?.valueKey;
  if (rows.length && valueKey) {
    drawPie(rows, valueKey);
  }
}

function hitTestPie(x, y) {
  const slice0 = state.pieSlices[0];
  if (!slice0) return null;
  const dx = x - slice0.centerX;
  const dy = y - slice0.centerY;
  const distance = Math.sqrt(dx * dx + dy * dy);
  if (distance < slice0.innerRadius || distance > slice0.radius + 14) {
    return null;
  }
  let angle = Math.atan2(dy, dx);
  if (angle < -Math.PI / 2) angle += Math.PI * 2;
  return state.pieSlices.find((slice) => angle >= slice.startAngle && angle <= slice.endAngle);
}

function renderPieLegend(rows, valueKey, total) {
  const visible = visibleLegendSlices();
  const activeSlice = state.activeSlice === null ? null : state.pieSlices[state.activeSlice];
  elements.legend.innerHTML = `
    <div class="legend-stack">
      ${visible.map((slice) => {
        const row = slice.row;
        const active = state.activeSlice === slice.index;
        return `
          <div class="legend-item ${active ? "active" : ""}" data-index="${slice.index}">
            <span class="legend-swatch" style="background:${slice.color}"></span>
            <span>
              <strong>${escapeHtml(row.label)}</strong>
              ${escapeHtml(formatMoney(row[valueKey] ?? 0, state.currency))} · ${slice.percent.toFixed(2)}%
            </span>
          </div>
        `;
      }).join("")}
    </div>
    <div class="slice-detail ${activeSlice ? "visible" : ""}">
      ${activeSlice ? sliceDetailHtml(activeSlice, valueKey) : `<strong>Hover a slice</strong><span>See its symbol or contract breakdown here.</span>`}
    </div>
  `;

  elements.legend.querySelectorAll(".legend-item").forEach((item) => {
    item.addEventListener("mouseenter", () => {
      state.activeSlice = Number(item.dataset.index);
      redrawActivePie();
    });
    item.addEventListener("mouseleave", () => {
      state.activeSlice = null;
      redrawActivePie();
    });
  });
  elements.chartLinks.innerHTML = "";
}

function visibleLegendSlices() {
  const meaningful = state.pieSlices.filter((slice) => slice.percent >= 3);
  const top = [...state.pieSlices].sort((a, b) => b.percent - a.percent).slice(0, 8);
  const visible = new Map([...meaningful, ...top].map((slice) => [slice.index, slice]));
  if (state.activeSlice !== null) {
    visible.set(state.activeSlice, state.pieSlices[state.activeSlice]);
  }
  return [...visible.values()].sort((a, b) => b.percent - a.percent);
}

function sliceDetailHtml(slice, valueKey) {
  const row = slice.row;
  const components = row.components ?? [];
  return `
    <strong>${escapeHtml(row.label)}</strong>
    <span>${escapeHtml(formatMoney(row[valueKey] ?? 0, state.currency))} · ${slice.percent.toFixed(2)}%</span>
    <div class="component-list">
      ${components.slice(0, 8).map((component) => `
        <div>
          <b>${escapeHtml(component.label)}</b>
          <span>${escapeHtml(formatMoney(component.value, state.currency))}</span>
        </div>
      `).join("") || "<div><b>No component detail</b><span>-</span></div>"}
    </div>
  `;
}

function renderPieCallouts(rows, valueKey, total) {
  const sorted = state.pieSlices;
  elements.legend.innerHTML = sorted.map((slice) => {
    const row = slice.row;
    const pos = calloutPosition(slice.midAngle, slice.centerX, slice.centerY, slice.radius + 92);
    const active = state.activeSlice === slice.index;
    const details = componentDetails(row.components);
    return `
      <div class="legend-item ${active ? "active" : ""}" data-index="${slice.index}" style="left:${pos.x}px; top:${pos.y}px">
        <span class="legend-swatch" style="background:${slice.color}"></span>
        <span>
          <strong>${escapeHtml(row.label)}</strong>
          ${escapeHtml(formatMoney(row[valueKey] ?? 0, state.currency))} · ${((Math.abs(row[valueKey] ?? 0) / (total || 1)) * 100).toFixed(2)}%
          <span class="legend-detail">${escapeHtml(details)}</span>
        </span>
      </div>
    `;
  }).join("");

  elements.legend.querySelectorAll(".legend-item").forEach((item) => {
    item.addEventListener("mouseenter", () => {
      state.activeSlice = Number(item.dataset.index);
      redrawActivePie();
    });
    item.addEventListener("mouseleave", () => {
      state.activeSlice = null;
      redrawActivePie();
    });
  });
  renderCalloutLinks();
}

function renderCalloutLinks() {
  elements.chartLinks.innerHTML = state.pieSlices.map((slice) => {
    const from = calloutPosition(slice.midAngle, slice.centerX, slice.centerY, slice.radius + 8);
    const to = calloutPosition(slice.midAngle, slice.centerX, slice.centerY, slice.radius + 66);
    const active = state.activeSlice === slice.index;
    return `<line x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" stroke="${slice.color}" stroke-width="${active ? 2.5 : 1.2}" opacity="${active ? 0.95 : 0.5}" marker-end="url(#arrow-${slice.index})"></line>
      <defs><marker id="arrow-${slice.index}" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="${slice.color}"/></marker></defs>`;
  }).join("");
}

function calloutPosition(angle, centerX, centerY, radius) {
  return {
    x: centerX + Math.cos(angle) * radius,
    y: centerY + Math.sin(angle) * radius,
  };
}

function componentDetails(components = []) {
  if (!components.length) return "";
  return components.slice(0, 4).map((component) => `${component.label}: ${formatMoney(component.value, state.currency)}`).join(" · ");
}

function drawStackedAreaLegacy(points) {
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
    <tr><th></th><th>Category</th><th>Symbol</th><th>Instrument</th><th>Type</th><th>Qty</th><th>Delta</th><th>Equivalent Position</th><th>Stock Price</th><th>Delta Nominal</th><th>Accounts</th></tr>
  `;
  elements.tableBody.innerHTML = renderGroupedRows(rows, (row) => renderDeltaRow(row));
  elements.tableBody.querySelectorAll(".expand-row").forEach((button) => {
    button.addEventListener("click", () => {
      const key = button.dataset.key;
      if (state.expandedDeltaRows.has(key)) {
        state.expandedDeltaRows.delete(key);
      } else {
        state.expandedDeltaRows.add(key);
      }
      renderDeltaTable(sortedFilteredRows(state.tableRows));
    });
  });
}

function renderDeltaRow(row) {
  const expanded = state.expandedDeltaRows.has(row.key);
  const childRows = expanded
    ? (row.children ?? []).map((child) => deltaRowHtml(child, { child: true })).join("")
    : "";
  return deltaRowHtml(row, { expanded }) + childRows;
}

function deltaRowHtml(row, { expanded = false, child = false } = {}) {
  return `
    <tr class="${isCash(row) ? "cash-row" : ""} ${child ? "child-row" : "parent-row"}">
      <td>${row.hasChildren ? `<button class="icon-button expand-row" data-key="${escapeHtml(row.key)}" title="${expanded ? "Collapse" : "Expand"}">${expanded ? "-" : "+"}</button>` : ""}</td>
      <td>${escapeHtml(row.category ?? "")}</td>
      <td>${escapeHtml(row.symbol)}</td>
      <td>${escapeHtml(row.instrumentSymbol ?? "")}</td>
      <td>${escapeHtml(row.securityType ?? "")}</td>
      <td>${row.quantity === null ? "" : formatNumber(row.quantity)}</td>
      <td>${row.delta === null ? "" : formatNumber(row.delta)}</td>
      <td>${formatNumber(row.equivalentPosition)}</td>
      <td>${row.currentPrice === null ? "" : formatMoney(row.currentPrice, row.priceCurrency ?? state.currency)}</td>
      <td>${formatMoney(row.deltaNominal ?? row.marketValue, state.currency)}</td>
      <td>${escapeHtml(row.sourceAccounts.join(", "))}</td>
    </tr>
  `;
}

function renderPnlTable(rows) {
  elements.tableHead.innerHTML = `
    <tr><th>Category</th><th>Symbol</th><th>Instrument</th><th>Option Details</th><th>Qty</th><th>Avg Price</th><th>Current Price</th><th>Original Value</th><th>Market Value</th><th>Open P&L</th><th>Closed P&L</th><th>Account</th></tr>
  `;
  elements.tableBody.innerHTML = renderGroupedRows(rows, (row) => `
    <tr class="${isCash(row) ? "cash-row" : ""}">
      <td>${escapeHtml(row.category ?? "")}</td>
      <td>${escapeHtml(row.symbol)}</td>
      <td>${escapeHtml(row.instrumentSymbol ?? "")}</td>
      <td>${escapeHtml(row.optionDetails)}</td>
      <td>${row.quantity === null ? "" : formatNumber(row.quantity)}</td>
      <td>${row.averagePrice === null ? "" : formatMoney(row.averagePrice, row.priceCurrency)}</td>
      <td>${row.currentPrice === null ? "" : formatMoney(row.currentPrice, row.priceCurrency)}</td>
      <td>${formatMoney(row.originalValue, row.originalCurrency)}</td>
      <td>${formatMoney(row.marketValue, state.currency)}</td>
      <td>${row.openPnl === null ? "" : formatMoney(row.openPnl, state.currency)}</td>
      <td>${row.closedPnl === null ? "" : formatMoney(row.closedPnl, state.currency)}</td>
      <td>${escapeHtml(row.accountLabel ?? row.accountId)}</td>
    </tr>
  `);
}

function renderGrowthTable(rows) {
  elements.tableHead.innerHTML = `
    <tr><th>Date</th><th>Category / Group</th><th>Market Value</th><th>Portfolio %</th></tr>
  `;
  elements.tableBody.innerHTML = renderGroupedRows(rows, (row) => `
    <tr class="${isCash(row) ? "cash-row" : ""}">
      <td>${escapeHtml(row.snapshotDate)}</td>
      <td>${escapeHtml(row.symbol)}</td>
      <td>${formatMoney(row.marketValue, state.currency)}</td>
      <td>${formatNumber(row.portfolioPercent)}%</td>
    </tr>
  `);
}

function renderCurrentTable() {
  const rows = sortedFilteredRows(state.tableRows);
  if (state.tableType === "delta") {
    renderDeltaTable(rows);
  } else if (state.tableType === "pnl") {
    renderPnlTable(rows);
  } else if (state.tableType === "growth") {
    renderGrowthTable(rows);
  }
}

function sortedFilteredRows(rows) {
  const filtered = rows.filter((row) => {
    if (!state.tableFilter) return true;
    return JSON.stringify(row).toLowerCase().includes(state.tableFilter);
  });
  return [...filtered].sort((a, b) => {
    const aCash = isCash(a);
    const bCash = isCash(b);
    if (aCash !== bCash) return aCash ? 1 : -1;
    if (state.tableSort === "marketValue") {
      return Math.abs(b.marketValue ?? b.totalMarketValue ?? 0) - Math.abs(a.marketValue ?? a.totalMarketValue ?? 0);
    }
    if (state.tableSort === "symbol") {
      return String(a.symbol ?? a.snapshotDate ?? "").localeCompare(String(b.symbol ?? b.snapshotDate ?? ""));
    }
    const categoryCompare = String(a.category ?? "").localeCompare(String(b.category ?? ""));
    if (categoryCompare !== 0) return categoryCompare;
    return Math.abs(b.marketValue ?? 0) - Math.abs(a.marketValue ?? 0);
  });
}

function renderGroupedRows(rows, rowRenderer) {
  let currentCategory = null;
  return rows.map((row) => {
    const category = row.category || "Uncategorized";
    const header = category !== currentCategory
      ? `<tr class="category-row"><td colspan="12">${escapeHtml(category)}</td></tr>`
      : "";
    currentCategory = category;
    return header + rowRenderer(row);
  }).join("");
}

function isCash(row) {
  return String(row.symbol ?? row.category ?? "").toUpperCase().startsWith("CASH");
}

function renderLegendRows(rows, valueKey) {
  renderLegend(rows.map((row, index) => ({
    label: row.label,
    value: `${formatMoney(row[valueKey] ?? 0, state.currency)} | ${(row.percentOfPortfolio ?? 0).toFixed(2)}%`,
    color: colors[index % colors.length],
  })));
}

function renderLegendLegacy(items) {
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
  elements.accounts.disabled = reportControlsDisabled;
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

function drawPie(rows, valueKey) {
  const chart = ensureChart();
  const totalSigned = rows.reduce((sum, row) => sum + (row[valueKey] ?? 0), 0);
  const pieRows = compactPieRows(rows, valueKey);
  const totalAbs = rows.reduce((sum, row) => sum + Math.abs(row[valueKey] ?? 0), 0) || 1;
  const seriesData = pieRows.map((row, index) => ({
    name: row.label,
    value: Math.abs(row[valueKey] ?? 0),
    signedValue: row[valueKey] ?? 0,
    percentOfPortfolio: (Math.abs(row[valueKey] ?? 0) / totalAbs) * 100,
    itemStyle: { color: colors[index % colors.length] },
    row,
    label: {
      show: ((Math.abs(row[valueKey] ?? 0) / totalAbs) * 100) >= 3,
    },
  }));

  chart.off("mouseover");
  chart.off("mouseout");
  chart.off("click");
  chart.setOption({
    backgroundColor: "transparent",
    color: colors,
    animationDuration: 520,
    animationEasing: "cubicOut",
    tooltip: {
      trigger: "item",
      appendToBody: true,
      borderWidth: 0,
      padding: 0,
      formatter: (params) => pieTooltip(params.data, valueKey),
    },
    legend: { show: false },
    graphic: centerGraphic("Total", formatCompact(totalSigned, state.currency)),
    series: [{
      name: chartTitle("Allocation"),
      type: "pie",
      radius: ["48%", "72%"],
      center: ["42%", "52%"],
      minAngle: 2,
      avoidLabelOverlap: true,
      selectedMode: "single",
      selectedOffset: 10,
      stillShowZeroSum: false,
      itemStyle: {
        borderColor: "#fffdfa",
        borderWidth: 3,
        shadowBlur: 14,
        shadowColor: "rgba(31, 41, 51, 0.10)",
      },
      label: {
        color: "#1f2933",
        fontSize: 12,
        fontWeight: 700,
        formatter: (params) => `${params.name}\n${params.percent.toFixed(1)}%`,
      },
      labelLine: {
        show: true,
        length: 14,
        length2: 10,
        smooth: 0.25,
        lineStyle: { width: 1.4 },
      },
      emphasis: {
        scale: true,
        scaleSize: 11,
        itemStyle: {
          shadowBlur: 28,
          shadowColor: "rgba(27, 127, 121, 0.24)",
        },
        label: {
          show: true,
          fontSize: 14,
          fontWeight: 800,
        },
      },
      blur: {
        itemStyle: { opacity: 0.32 },
        label: { opacity: 0.25 },
        labelLine: { opacity: 0.2 },
      },
      data: seriesData,
    }],
  }, true);

  chart.on("mouseover", { seriesType: "pie" }, (params) => {
    chart.setOption({ graphic: centerGraphic(params.name, formatMoney(params.data.signedValue, state.currency)) });
    renderPieSummary(params.data.row, valueKey, params.data.percentOfPortfolio);
  });
  chart.on("mouseout", { seriesType: "pie" }, () => {
    chart.setOption({ graphic: centerGraphic("Total", formatCompact(totalSigned, state.currency)) });
    renderPieSummary(pieRows[0], valueKey, pieRows[0] ? (Math.abs(pieRows[0][valueKey] ?? 0) / totalAbs) * 100 : 0);
  });
  chart.on("click", { seriesType: "pie" }, (params) => {
    renderPieSummary(params.data.row, valueKey, params.data.percentOfPortfolio);
  });

  renderPieSummary(pieRows[0], valueKey, pieRows[0] ? (Math.abs(pieRows[0][valueKey] ?? 0) / totalAbs) * 100 : 0);
}

function drawStackedArea(points) {
  const chart = ensureChart();
  const keys = [...new Set(points.flatMap((point) => Object.keys(point.series ?? {})))].sort();
  chart.off("mouseover");
  chart.off("mouseout");
  chart.off("click");
  chart.setOption({
    backgroundColor: "transparent",
    color: colors,
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line" },
      valueFormatter: (value) => formatMoney(value, state.currency),
    },
    legend: {
      type: "scroll",
      top: 4,
      left: 8,
      right: 8,
      textStyle: { color: "#667085" },
    },
    grid: { top: 58, right: 24, bottom: 42, left: 76 },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: points.map((point) => formatDate(point.snapshotAt ?? point.snapshotDate)),
      axisLine: { lineStyle: { color: "#d8d3c9" } },
      axisLabel: { color: "#667085" },
    },
    yAxis: {
      type: "value",
      axisLabel: { color: "#667085", formatter: (value) => formatCompact(value, state.currency) },
      splitLine: { lineStyle: { color: "#eee8de" } },
    },
    series: keys.map((key, index) => ({
      name: key,
      type: "line",
      stack: "portfolio",
      smooth: true,
      symbol: "circle",
      symbolSize: 5,
      lineStyle: { width: 2 },
      areaStyle: { opacity: 0.72 },
      emphasis: { focus: "series" },
      itemStyle: { color: colors[index % colors.length] },
      data: points.map((point) => point.series?.[key] ?? 0),
    })),
  }, true);
  renderLegend([]);
}

function clearCanvasLegacy() {
  if (state.chart) {
    state.chart.clear();
  }
  elements.chartLinks.innerHTML = "";
  elements.legend.innerHTML = "";
  state.pieSlices = [];
}

function renderLegend(items) {
  if (!items.length) {
    elements.legend.innerHTML = "";
    return;
  }
  elements.legend.innerHTML = items.map((item) => `
    <div class="legend-item">
      <span class="legend-swatch" style="background:${item.color}"></span>
      <span><strong>${escapeHtml(item.label)}</strong>${escapeHtml(item.value)}</span>
    </div>
  `).join("");
}

function ensureChart() {
  if (!window.echarts) {
    throw new Error("ECharts failed to load.");
  }
  if (!state.chart) {
    state.chart = window.echarts.init(elements.chart, null, { renderer: "canvas" });
    window.addEventListener("resize", () => state.chart?.resize());
  }
  elements.chartLinks.innerHTML = "";
  return state.chart;
}

function compactPieRows(rows, valueKey) {
  const totalAbs = rows.reduce((sum, row) => sum + Math.abs(row[valueKey] ?? 0), 0) || 1;
  const sorted = [...rows].sort((a, b) => Math.abs(b[valueKey] ?? 0) - Math.abs(a[valueKey] ?? 0));
  const visible = [];
  const other = {
    key: "Other",
    label: "Other",
    totalExposureValue: 0,
    totalMarketValue: 0,
    components: [],
    sourceAccounts: [],
  };

  sorted.forEach((row, index) => {
    const percent = (Math.abs(row[valueKey] ?? 0) / totalAbs) * 100;
    if (index < 10 || percent >= 1.5) {
      visible.push(row);
      return;
    }
    other[valueKey] = (other[valueKey] ?? 0) + (row[valueKey] ?? 0);
    if (valueKey !== "totalExposureValue") {
      other.totalExposureValue += row.totalExposureValue ?? 0;
    }
    other.totalMarketValue += row.totalMarketValue ?? 0;
    other.components.push(...(row.components?.length ? row.components : [{ label: row.label, value: row[valueKey] ?? 0 }]));
  });

  if (Math.abs(other[valueKey] ?? 0) > 0) {
    visible.push(other);
  }
  return visible;
}

function centerGraphic(title, value) {
  return [{
    type: "group",
    left: "42%",
    top: "52%",
    bounding: "raw",
    children: [
      {
        type: "text",
        left: "center",
        top: -22,
        style: {
          text: title,
          fill: "#667085",
          fontSize: 14,
          fontWeight: 650,
          textAlign: "center",
          width: 190,
          overflow: "truncate",
        },
      },
      {
        type: "text",
        left: "center",
        top: 4,
        style: {
          text: value,
          fill: "#1f2933",
          fontSize: 24,
          fontWeight: 800,
          textAlign: "center",
        },
      },
    ],
  }];
}

function renderPieSummary(row, valueKey, percent) {
  if (!row) {
    elements.legend.innerHTML = "";
    return;
  }
  const components = row.components ?? [];
  elements.legend.innerHTML = `
    <div class="slice-detail visible">
      <strong>${escapeHtml(row.label)}</strong>
      <span>${escapeHtml(formatMoney(row[valueKey] ?? 0, state.currency))} · ${percent.toFixed(2)}%</span>
      <div class="component-list">
        ${components.slice(0, 10).map((component) => `
          <div>
            <b>${escapeHtml(component.label)}</b>
            <span>${escapeHtml(formatMoney(component.value ?? component.marketValue ?? 0, state.currency))}</span>
          </div>
        `).join("") || "<div><b>No component detail</b><span>-</span></div>"}
      </div>
    </div>
  `;
}

function pieTooltip(data, valueKey) {
  const row = data.row;
  const components = row.components ?? [];
  const componentRows = components.slice(0, 10).map((component) => `
    <div class="tooltip-row">
      <span>${escapeHtml(component.label)}</span>
      <b>${escapeHtml(formatMoney(component.value ?? component.marketValue ?? 0, state.currency))}</b>
    </div>
  `).join("");
  return `
    <div class="chart-tooltip">
      <div class="tooltip-title">${escapeHtml(row.label)}</div>
      <div class="tooltip-value">${escapeHtml(formatMoney(row[valueKey] ?? 0, state.currency))} · ${data.percentOfPortfolio.toFixed(2)}%</div>
      <div class="tooltip-components">${componentRows || "<div class=\"tooltip-row\"><span>No component detail</span><b>-</b></div>"}</div>
    </div>
  `;
}

function setupCanvas() {
  const ratio = window.devicePixelRatio || 1;
  const rect = elements.chart.getBoundingClientRect();
  const width = Math.max(320, rect.width);
  const height = 460;
  elements.canvas.width = Math.floor(width * ratio);
  elements.canvas.height = Math.floor(height * ratio);
  elements.canvas.style.height = `${height}px`;
  elements.chartLinks.setAttribute("viewBox", `0 0 ${width} ${height}`);
  elements.chartLinks.innerHTML = "";
  const ctx = elements.canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

function clearCanvas() {
  if (state.chart) {
    state.chart.clear();
  }
  elements.chartLinks.innerHTML = "";
  elements.legend.innerHTML = "";
  state.pieSlices = [];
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
