import { formatINR, formatINRCompact } from './calculator.js';

const COLORS = {
  accent: '#1f5eff',
  accentFill: 'rgba(31, 94, 255, 0.12)',
  capital: '#d23c3c',
  bar: 'rgba(18, 150, 90, 0.55)',
  barNegative: 'rgba(210, 60, 60, 0.55)',
  breakEven: '#12965a',
  net: '#12965a',
  expenses: '#c98a06',
  vacancy: '#d23c3c',
  grid: '#e9edf3',
  ink: '#5b6779',
};

let cashFlowChart;
let allocationChart;

function applyDefaults() {
  Chart.defaults.font.family = getComputedStyle(document.documentElement).fontFamily;
  Chart.defaults.color = COLORS.ink;
  Chart.defaults.plugins.legend.labels.boxWidth = 12;
  Chart.defaults.plugins.legend.labels.boxHeight = 12;
}

export function initCharts() {
  applyDefaults();

  cashFlowChart = new Chart(document.getElementById('cashflow-chart'), {
    data: {
      labels: [],
      datasets: [
        {
          type: 'line',
          label: 'Cumulative Net Cash Flow',
          data: [],
          borderColor: COLORS.accent,
          backgroundColor: COLORS.accentFill,
          fill: true,
          tension: 0.25,
          pointRadius: [],
          pointBackgroundColor: [],
          pointBorderColor: [],
          order: 1,
        },
        {
          type: 'line',
          label: 'Initial Capital Invested',
          data: [],
          borderColor: COLORS.capital,
          borderDash: [6, 5],
          borderWidth: 2,
          pointRadius: 0,
          fill: false,
          order: 2,
        },
        {
          type: 'bar',
          label: 'Annual Net Cash Flow',
          data: [],
          backgroundColor: [],
          borderRadius: 4,
          order: 3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { grid: { display: false } },
        y: {
          grid: { color: COLORS.grid },
          ticks: { callback: (v) => formatINRCompact(v) },
        },
      },
      plugins: {
        legend: { position: 'bottom' },
        tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatINR(ctx.parsed.y)}` } },
      },
    },
  });

  allocationChart = new Chart(document.getElementById('allocation-chart'), {
    type: 'doughnut',
    data: {
      labels: ['Net Profit', 'Maintenance & Tax', 'Vacancy Loss'],
      datasets: [{ data: [0, 0, 0], backgroundColor: [COLORS.net, COLORS.expenses, COLORS.vacancy], borderWidth: 2 }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: { position: 'right' },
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
  });
}

export function updateCharts(result) {
  if (!cashFlowChart || !allocationChart) return;

  const breakEvenIndex = result.breakEvenYear == null ? -1 : Math.ceil(result.breakEvenYear) - 1;
  const [cumulative, capital, annual] = cashFlowChart.data.datasets;

  cashFlowChart.data.labels = result.projection.map((p) => `Y${p.year}`);
  cumulative.data = result.projection.map((p) => p.cumulative);
  cumulative.pointRadius = result.projection.map((_, i) => (i === breakEvenIndex ? 7 : 3));
  cumulative.pointBackgroundColor = result.projection.map((_, i) => (i === breakEvenIndex ? COLORS.breakEven : COLORS.accent));
  cumulative.pointBorderColor = cumulative.pointBackgroundColor;
  capital.data = result.projection.map(() => result.totalCapital);
  annual.data = result.projection.map((p) => p.netCashFlow);
  annual.backgroundColor = result.projection.map((p) => (p.netCashFlow >= 0 ? COLORS.bar : COLORS.barNegative));
  cashFlowChart.update();

  const { netProfit, expenses, vacancyLoss, gross } = result.monthly;
  const expenseShare = Math.min(expenses, Math.max(gross - vacancyLoss, 0));
  allocationChart.data.datasets[0].data = [Math.max(netProfit, 0), expenseShare, vacancyLoss];
  allocationChart.update();
}
