import { formatINR, formatINRCompact } from './calculator.js';

const COLORS = {
  accent: '#1f4a3b',
  accentFill: 'rgba(31, 74, 59, 0.07)',
  capital: '#15171c',
  bar: '#d6e2da',
  barNegative: '#ebcfc8',
  breakEven: '#a87b3a',
  net: '#1f4a3b',
  expenses: '#a87b3a',
  vacancy: '#d8d3c8',
  grid: '#eeebe4',
  ink: '#7b7d84',
  tooltip: '#15171c',
};

let cashFlowChart;
let allocationChart;

function applyDefaults() {
  Chart.defaults.font.family = '"Inter", "Segoe UI", system-ui, sans-serif';
  Chart.defaults.font.size = 11.5;
  Chart.defaults.color = COLORS.ink;
  Chart.defaults.plugins.legend.labels.usePointStyle = true;
  Chart.defaults.plugins.legend.labels.pointStyle = 'circle';
  Chart.defaults.plugins.legend.labels.boxWidth = 7;
  Chart.defaults.plugins.legend.labels.boxHeight = 7;
  Chart.defaults.plugins.legend.labels.padding = 18;
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: COLORS.tooltip,
    padding: 12,
    cornerRadius: 8,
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
          borderRadius: 3,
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
        borderColor: '#fffefb',
        borderWidth: 3,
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

  document.fonts?.ready.then(() => {
    cashFlowChart.update();
    allocationChart.update();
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
    ctx.fillStyle = '#15171c';
    ctx.font = '400 34px "Instrument Serif", Georgia, serif';
    ctx.fillText(`${Math.round((net / total) * 100)}%`, arc.x, arc.y - 6);
    ctx.fillStyle = COLORS.ink;
    ctx.font = '600 10px "Inter", system-ui, sans-serif';
    ctx.fillText('KEPT AS PROFIT', arc.x, arc.y + 20);
    ctx.restore();
  },
};

export function updateCharts(result) {
  if (!cashFlowChart || !allocationChart) return;

  const breakEvenIndex = result.breakEvenYear == null ? -1 : Math.ceil(result.breakEvenYear) - 1;
  const [cumulative, capital, annual] = cashFlowChart.data.datasets;

  cashFlowChart.data.labels = result.projection.map((p) => `Y${p.year}`);
  cumulative.data = result.projection.map((p) => p.cumulative);
  cumulative.pointRadius = result.projection.map((_, i) => (i === breakEvenIndex ? 6 : 0));
  cumulative.pointBackgroundColor = result.projection.map((_, i) => (i === breakEvenIndex ? '#fff' : COLORS.accent));
  cumulative.pointBorderColor = result.projection.map((_, i) => (i === breakEvenIndex ? COLORS.breakEven : COLORS.accent));
  capital.data = result.projection.map(() => result.totalCapital);
  annual.data = result.projection.map((p) => p.netCashFlow);
  annual.backgroundColor = result.projection.map((p) => (p.netCashFlow >= 0 ? COLORS.bar : COLORS.barNegative));
  cashFlowChart.update();

  const { netProfit, expenses, vacancyLoss, gross } = result.monthly;
  const expenseShare = Math.min(expenses, Math.max(gross - vacancyLoss, 0));
  allocationChart.data.datasets[0].data = [Math.max(netProfit, 0), expenseShare, vacancyLoss];
  allocationChart.update();
}
