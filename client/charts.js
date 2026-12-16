import { formatINR, formatINRCompact } from './calculator.js';

const COLORS = {};

const TOKENS = {
  accent: '--chart-accent',
  accentFill: '--chart-accent-fill',
  net: '--chart-net',
  bar: '--chart-bar',
  barBreakEven: '--chart-bar-strong',
  barNegative: '--chart-negative',
  grid: '--chart-grid',
  capital: '--cyan',
  breakEven: '--cyan',
  vacancy: '--cyan',
  expenses: '--amber',
  ink: '--muted',
  text: '--text',
  panel: '--panel',
  tooltip: '--panel-raised',
  tooltipText: '--text',
  tooltipBorder: '--line-strong',
};

function readPalette() {
  const style = getComputedStyle(document.documentElement);
  for (const [key, token] of Object.entries(TOKENS)) COLORS[key] = style.getPropertyValue(token).trim();
}

let cashFlowChart;
let allocationChart;
let loanChart;

function applyDefaults() {
  readPalette();
  Chart.defaults.font.family = '"Inter", "Segoe UI", system-ui, sans-serif';
  Chart.defaults.font.size = 11;
  Chart.defaults.color = COLORS.ink;
  Chart.defaults.plugins.legend.labels.usePointStyle = true;
  Chart.defaults.plugins.legend.labels.pointStyle = 'circle';
  Chart.defaults.plugins.legend.labels.boxWidth = 7;
  Chart.defaults.plugins.legend.labels.boxHeight = 7;
  Chart.defaults.plugins.legend.labels.padding = 18;
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: COLORS.tooltip,
    titleColor: COLORS.tooltipText,
    bodyColor: COLORS.tooltipText,
    borderColor: COLORS.tooltipBorder,
    borderWidth: 1,
    padding: 12,
    cornerRadius: 7,
    titleFont: { weight: '600' },
    bodySpacing: 5,
    boxPadding: 5,
    usePointStyle: true,
  });
}

export function initCharts() {
  applyDefaults();

  cashFlowChart = new Chart(document.getElementById('cashflow-chart'), {
    data: {
      labels: [],
      datasets: [
        {
          type: 'line',
          label: 'Cumulative net cash flow',
          data: [],
          borderColor: COLORS.accent,
          borderWidth: 2,
          backgroundColor: COLORS.accentFill,
          fill: true,
          tension: 0.3,
          pointRadius: [],
          pointHoverRadius: 5,
          pointBackgroundColor: [],
          pointBorderColor: [],
          pointBorderWidth: 2,
          order: 1,
        },
        {
          type: 'line',
          label: 'Capital invested',
          data: [],
          borderColor: COLORS.capital,
          borderDash: [3, 4],
          borderWidth: 1.25,
          pointRadius: 0,
          pointHoverRadius: 0,
          fill: false,
          order: 2,
        },
        {
          type: 'bar',
          label: 'Annual net cash flow',
          data: [],
          backgroundColor: [],
          borderRadius: 2,
          barPercentage: 0.55,
          order: 3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      layout: { padding: { top: 6 } },
      scales: {
        x: { grid: { display: false }, border: { color: COLORS.grid }, ticks: { padding: 8 } },
        y: {
          grid: { color: COLORS.grid, drawTicks: false },
          border: { display: false },
          ticks: { padding: 10, maxTicksLimit: 6, callback: (v) => formatINRCompact(v) },
        },
      },
      plugins: {
        legend: { position: 'bottom', align: 'start' },
        tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatINR(ctx.parsed.y)}` } },
      },
    },
  });

  allocationChart = new Chart(document.getElementById('allocation-chart'), {
    type: 'doughnut',
    data: {
      labels: ['Net profit', 'Maintenance & tax', 'Vacancy loss'],
      datasets: [{
        data: [0, 0, 0],
        backgroundColor: [COLORS.net, COLORS.expenses, COLORS.vacancy],
        borderColor: COLORS.panel,
        borderWidth: 3,
        borderRadius: 2,
        spacing: 0,
        hoverOffset: 4,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '74%',
      plugins: {
        legend: { position: 'bottom', align: 'start' },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
              const pct = total > 0 ? ((ctx.parsed / total) * 100).toFixed(1) : '0.0';
              return `${ctx.label}: ${formatINR(ctx.parsed)} (${pct}%)`;
            },
          },
        },
      },
    },
    plugins: [centreLabel],
  });

  loanChart = new Chart(document.getElementById('loan-chart'), {
    type: 'bar',
    data: {
      labels: [],
      datasets: [
        { label: 'Loan EMI', data: [], backgroundColor: COLORS.expenses, borderRadius: 2, barPercentage: 0.55 },
        { label: 'Cash to you', data: [], backgroundColor: [], borderRadius: 2, barPercentage: 0.55 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      layout: { padding: { top: 6 } },
      scales: {
        x: { stacked: true, grid: { display: false }, border: { color: COLORS.grid }, ticks: { padding: 8 } },
        y: {
          stacked: true,
          grid: { color: COLORS.grid, drawTicks: false },
          border: { display: false },
          ticks: { padding: 10, maxTicksLimit: 6, callback: (v) => formatINRCompact(v) },
        },
      },
      plugins: {
        legend: { position: 'bottom', align: 'start' },
        tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatINR(ctx.parsed.y)}` } },
      },
    },
  });

  [cashFlowChart, allocationChart, loanChart].forEach(themeChart);
  window.addEventListener('themechange', refreshChartTheme);

  document.fonts?.ready.then(() => {
    cashFlowChart.update();
    allocationChart.update();
    loanChart.update();
  });
}

const centreLabel = {
  id: 'centreLabel',
  afterDraw(chart) {
    const [net] = chart.data.datasets[0].data;
    const total = chart.data.datasets[0].data.reduce((a, b) => a + b, 0);
    const arc = chart.getDatasetMeta(0).data[0];
    if (!arc || total <= 0) return;
    const { ctx } = chart;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = COLORS.text;
    ctx.font = '600 30px "Inter", system-ui, sans-serif';
    ctx.fillText(`${Math.round((net / total) * 100)}%`, arc.x, arc.y - 6);
    ctx.fillStyle = COLORS.ink;
    ctx.font = '400 11px "Inter", system-ui, sans-serif';
    ctx.fillText('kept as profit', arc.x, arc.y + 20);
    ctx.restore();
  },
};

let lastResult = null;

function themeChart(chart) {
  const { options } = chart;
  for (const axis of Object.values(options.scales || {})) {
    axis.ticks.color = COLORS.ink;
    if (axis.grid?.display !== false) axis.grid.color = COLORS.grid;
    if (axis.border) axis.border.color = COLORS.grid;
  }
  options.plugins.legend.labels.color = COLORS.ink;
  Object.assign(options.plugins.tooltip, {
    backgroundColor: COLORS.tooltip,
    titleColor: COLORS.tooltipText,
    bodyColor: COLORS.tooltipText,
    borderColor: COLORS.tooltipBorder,
  });
}

export function refreshChartTheme() {
  if (!cashFlowChart) return;
  applyDefaults();
  const [cumulative, capital] = cashFlowChart.data.datasets;
  cumulative.borderColor = COLORS.accent;
  cumulative.backgroundColor = COLORS.accentFill;
  capital.borderColor = COLORS.capital;
  const [slices] = allocationChart.data.datasets;
  slices.backgroundColor = [COLORS.net, COLORS.expenses, COLORS.vacancy];
  slices.borderColor = COLORS.panel;
  loanChart.data.datasets[0].backgroundColor = COLORS.expenses;
  [cashFlowChart, allocationChart, loanChart].forEach(themeChart);
  if (lastResult) updateCharts(lastResult);
  else [cashFlowChart, allocationChart, loanChart].forEach((c) => c.update('none'));
}

export function updateCharts(result) {
  if (!cashFlowChart || !allocationChart) return;
  lastResult = result;

  const breakEvenIndex = result.breakEvenYear == null ? -1 : Math.ceil(result.breakEvenYear) - 1;
  const [cumulative, capital, annual] = cashFlowChart.data.datasets;

  cashFlowChart.data.labels = result.projection.map((p) => `Y${p.year}`);
  cumulative.data = result.projection.map((p) => p.cumulative);
  cumulative.pointRadius = result.projection.map((_, i) => (i === breakEvenIndex ? 6 : 0));
  cumulative.pointBackgroundColor = result.projection.map((_, i) => (i === breakEvenIndex ? COLORS.panel : COLORS.accent));
  cumulative.pointBorderColor = result.projection.map((_, i) => (i === breakEvenIndex ? COLORS.breakEven : COLORS.accent));
  capital.data = result.projection.map(() => result.totalCapital);
  annual.data = result.projection.map((p) => p.netCashFlow);
  annual.backgroundColor = result.projection.map((p, i) => {
    if (p.netCashFlow < 0) return COLORS.barNegative;
    return i === breakEvenIndex ? COLORS.barBreakEven : COLORS.bar;
  });
  cashFlowChart.update();

  const { netProfit, expenses, vacancyLoss, gross } = result.monthly;
  const expenseShare = Math.min(expenses, Math.max(gross - vacancyLoss, 0));
  allocationChart.data.datasets[0].data = [Math.max(netProfit, 0), expenseShare, vacancyLoss];
  allocationChart.update();

  if (loanChart) {
    const [emi, owner] = loanChart.data.datasets;
    loanChart.data.labels = result.projection.map((p) => `Y${p.year}`);
    emi.data = result.projection.map((p) => p.debtService);
    owner.data = result.projection.map((p) => p.leveredCashFlow);
    owner.backgroundColor = result.projection.map((p) => (p.leveredCashFlow >= 0 ? COLORS.net : COLORS.barNegative));
    loanChart.update();
  }
}
