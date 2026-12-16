import { dealVerdict, formatINR, formatPct } from './calculator.js';
import { displayName, escapeHTML } from './utils.js';
import { circleRates, compareToBenchmarks } from './areaPrices.js';

const formatYears = (v) => (Number.isFinite(v) ? `${v.toFixed(1)} years` : 'Not recovered');
const formatDate = (d) =>
  d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

function locationSection(pin, analysis) {
  if (!pin) {
    return `<section class="brief-section"><h3>Location</h3>
      <p class="brief-muted">No site pinned. Drop a pin on the map to include coordinates and accessibility data.</p></section>`;
  }

  const coords = `${pin.lat.toFixed(5)}°N, ${pin.lng.toFixed(5)}°E`;
  const osmLink = `https://www.openstreetmap.org/?mlat=${pin.lat.toFixed(5)}&mlon=${pin.lng.toFixed(5)}#map=17/${pin.lat.toFixed(5)}/${pin.lng.toFixed(5)}`;

  const scoreBlock = analysis
    ? `<div class="brief-score">
        <div class="brief-score-value">${analysis.score}<span>/100</span></div>
        <div class="brief-score-label">${escapeHTML(analysis.rating)} accessibility</div>
      </div>
      <table class="brief-table compact">
        <thead><tr><th>Factor (within ${analysis.radiusMeters} m)</th><th class="num">Count</th><th class="num">Points</th></tr></thead>
        <tbody>${analysis.breakdown
          .map((f) => `<tr><td>${escapeHTML(f.label)}</td><td class="num">${f.count}</td><td class="num">${f.points} / ${f.weight}</td></tr>`)
          .join('')}</tbody>
      </table>`
    : '<p class="brief-muted">Accessibility score unavailable: the location has not been analyzed yet or the OpenStreetMap service did not respond.</p>';

  return `<section class="brief-section">
    <h3>Location &amp; Accessibility</h3>
    <p class="brief-coords">${coords} · <a href="${osmLink}">View on OpenStreetMap</a></p>
    <div class="brief-location">${scoreBlock}</div>
  </section>`;
}

function metricsSection(inputs, r) {
  const items = [
    ['Gross Rental Yield', formatPct(r.grossYield)],
    ['Net Rental Yield', formatPct(r.netYield)],
    ['Payback Period', formatYears(r.paybackYears)],
    ['Break-even Year',r.breakEvenYear == null ? 'Beyond 10 years' : `Year ${Math.ceil(r.breakEvenYear)}`],
    [`IRR, Sale in Year ${r.exit.exitYear}`, formatPct(r.exit.irr ?? NaN)],
    ['10-Year Cumulative Cash', formatINR(r.tenYearCashFlow)],
  ];
  return `<section class="brief-section">
    <h3>Return Metrics</h3>
    <div class="brief-kpis">${items
      .map(([label, value]) => `<div class="brief-kpi"><div class="brief-kpi-label">${label}</div><div class="brief-kpi-value">${value}</div></div>`)
      .join('')}</div>
  </section>`;
}

function financingSection(inputs, r) {
  const L = r.loan;
  if (!L.active) {
    return `<section class="brief-section"><h3>Financing</h3>
      <p class="brief-muted">All-cash purchase: no loan is modelled, so all net rent accrues to the owner.</p></section>`;
  }
  const rows = [
    ['Loan amount', `${formatINR(L.amount)} (${L.ltv}% of price)`],
    ['Rate · tenure', `${inputs.loanRate}% · ${L.tenure} years`],
    ['Monthly EMI', formatINR(L.emi)],
    ['Owner cash in', formatINR(L.equity)],
    ['Cash after EMI / month', formatINR(L.monthlyAfterDebt)],
    ['Cash-on-cash return', formatPct(L.cashOnCash)],
    ['DSCR', `${L.dscr.toFixed(2)}×`],
  ];
  return `<section class="brief-section">
    <h3>Financing</h3>
    <table class="brief-table compact kv"><tbody>${rows
      .map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`)
      .join('')}</tbody></table>
  </section>`;
}

function areaSection(inputs, r, category, area) {
  const rates = circleRates(category);
  const market = inputs.marketRate > 0 ? inputs.marketRate : 0;
  if (!rates && !market) return '';
  const { vsCircle, vsMarket } = compareToBenchmarks(r.pricePerSqFt, { circleCommercial: rates?.commercial ?? 0, market });
  const signed = (v) => (v === null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(0)}%`);
  const rows = [
    [rates ? `Circle rate, category ${category}` : 'Circle rate', rates ? `${formatINR(rates.commercial)} / sq ft commercial` : 'Category not set'],
    ['Market rate (entered)', market ? `${formatINR(market)} / sq ft` : 'Not entered'],
    ['Price vs circle · market', `${signed(vsCircle)} · ${signed(vsMarket)}`],
  ];
  return `<section class="brief-section">
    <h3>Area Prices</h3>
    <table class="brief-table compact kv"><tbody>${rows
      .map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`)
      .join('')}</tbody></table>
  </section>`;
}

function exitSection(r) {
  const x = r.exit;
  const rows = [
    ['Price growth · sell after', `${x.appreciation}% a year · ${x.exitYear} year${x.exitYear === 1 ? '' : 's'}`],
    [x.marketBased ? 'Sale value (market base)' : 'Sale value', `${formatINR(x.saleValue)} less ${x.sellingCostPct}% costs`],
    ['Cash from sale', `${formatINR(x.netSaleProceeds)}${r.loan.active ? ' after loan' : ''}`],
    ['Total profit · multiple', `${formatINR(x.totalProfit)} · ${Number.isFinite(x.equityMultiple) ? x.equityMultiple.toFixed(2) : '—'}×`],
    ['IRR on your cash', `${formatPct(x.irr ?? NaN)}${r.loan.active ? ` (${formatPct(x.unleveredIrr ?? NaN)} without loan)` : ''}`],
  ];
  return `<section class="brief-section">
    <h3>Exit &amp; Total Return</h3>
    <table class="brief-table compact kv"><tbody>${rows
      .map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`)
      .join('')}</tbody></table>
  </section>`;
}

function assumptionsSection(inputs, r) {
  const rows = [
    ['Carpet area', `${inputs.area.toLocaleString('en-IN')} sq. ft.`],
    ['Purchase price', `${formatINR(r.price)}${inputs.priceAdj ? ` (${inputs.priceAdj > 0 ? '+' : ''}${inputs.priceAdj}% adj.)` : ''}`],
    ['Registration & fit-out', formatINR(inputs.setupCost)],
    ['Total initial capital', formatINR(r.totalCapital)],
    ['Price per sq. ft.', formatINR(r.pricePerSqFt)],
    ['Monthly rent', `${formatINR(inputs.rent)} (${formatINR(r.rentPerSqFt)} / sq. ft.)`],
    ['Maintenance & tax / month', formatINR(inputs.expenses)],
    ['Vacancy buffer', `${inputs.vacancy}%`],
    ['Annual rent escalation', `${inputs.escalation}%`],
    ['Commercial loan rate', `${inputs.loanRate}%`],
  ];
  return `<section class="brief-section">
    <h3>Deal Assumptions</h3>
    <table class="brief-table compact kv"><tbody>${rows
      .map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`)
      .join('')}</tbody></table>
  </section>`;
}

function cashFlowSection(r) {
  const breakEvenRow = r.breakEvenYear == null ? -1 : Math.ceil(r.breakEvenYear);
  const hasLoan = r.loan.active;
  const rows = r.projection
    .map((p) => {
      const recovered = r.totalCapital > 0 ? (p.cumulative / r.totalCapital) * 100 : 0;
      return `<tr class="${p.year === breakEvenRow ? 'breakeven' : ''}">
        <td>Year ${p.year}</td>
        <td class="num">${formatINR(p.grossRent)}</td>
        <td class="num">${formatINR(-p.vacancyLoss)}</td>
        <td class="num">${formatINR(-p.expenses)}</td>
        <td class="num">${formatINR(p.netCashFlow)}</td>
        <td class="num">${formatINR(p.cumulative)}</td>
        <td class="num">${recovered.toFixed(1)}%</td>
        ${hasLoan ? `<td class="num">${formatINR(-p.debtService)}</td><td class="num">${formatINR(p.leveredCashFlow)}</td>` : ''}
      </tr>`;
    })
    .join('');

  return `<section class="brief-section">
    <h3>10-Year Cash Flow Projection</h3>
    <table class="brief-table cashflow${hasLoan ? ' with-loan' : ''}">
      <thead><tr><th>Period</th><th class="num">Gross Rent</th><th class="num">Vacancy Loss</th><th class="num">Maint. &amp; Tax</th><th class="num">Net Cash Flow</th><th class="num">Cumulative</th><th class="num">Capital Recovered</th>${hasLoan ? '<th class="num">Loan EMI</th><th class="num">After EMI</th>' : ''}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="brief-muted">${
      breakEvenRow > 0
        ? `Shaded row: break-even year, when cumulative net cash first passes the ${formatINR(r.totalCapital)} invested.`
        : `Cumulative net cash flow does not recover the ${formatINR(r.totalCapital)} invested within 10 years.`
    } Maintenance and tax are held flat.</p>
  </section>`;
}

export function renderBrief({ pin, analysis, inputs, result, area = null, categoryOverride = '' }) {
  const category = categoryOverride || area?.detectedCategory || '';
  const verdict = dealVerdict(result);
  const name = displayName(inputs.propertyName, 'Untitled Property');
  return `
    <header class="brief-header">
      <div>
        <div class="brief-eyebrow">Commercial Investment Brief</div>
        <h2>${escapeHTML(name)}</h2>
        <div class="brief-meta">Prepared ${formatDate(new Date())} · Commercial Lease &amp; Property Yield Analyzer</div>
      </div>
      <div class="brief-verdict ${verdict.tone}">${verdict.label}</div>
    </header>
    ${metricsSection(inputs, result)}
    <div class="brief-columns">
      <div>
        ${locationSection(pin, analysis)}
        ${financingSection(inputs, result)}
        ${areaSection(inputs, result, category, area)}
      </div>
      <div>
        ${assumptionsSection(inputs, result)}
        ${exitSection(result)}
      </div>
    </div>
    ${cashFlowSection(result)}
    <footer class="brief-footer">
      Indicative analysis only, not investment advice. Sources: OpenStreetMap via Overpass (landmarks); Delhi Revenue Department 2014 circle rates (a legal minimum, not market value). Loans assume a fixed rate; sale value assumes the stated price growth; income tax is excluded.
    </footer>`;
}

export function initBrief(getState) {
  const overlay = document.getElementById('brief-overlay');
  const content = document.getElementById('brief');
  const openBtn = document.getElementById('export-brief');
  const printBtn = document.getElementById('brief-print');
  const closeBtn = document.getElementById('brief-close');
  let openedForPrint = false;
  let originalTitle = document.title;

  const render = () => {
    const state = getState();
    if (!state.result) return false;
    content.innerHTML = renderBrief(state);
    return true;
  };

  const open = () => {
    if (!render()) return;
    overlay.hidden = false;
    document.body.classList.add('brief-open');
    closeBtn.focus();
  };

  const close = () => {
    overlay.hidden = true;
    document.body.classList.remove('brief-open');
    openBtn.focus();
  };

  openBtn.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  printBtn.addEventListener('click', () => window.print());
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });

  window.addEventListener('beforeprint', () => {
    originalTitle = document.title;
    if (overlay.hidden && render()) {
      overlay.hidden = false;
      openedForPrint = true;
    }
    const name = displayName(getState().inputs?.propertyName, 'Property');
    document.title = `${name} - Investment Brief`;
  });

  window.addEventListener('afterprint', () => {
    document.title = originalTitle;
    if (openedForPrint) {
      overlay.hidden = true;
      openedForPrint = false;
    }
  });
}
