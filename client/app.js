import { EXIT_DEFAULTS, initCalculator, dealVerdict, dscrTone, formatINR, formatPct } from './calculator.js';
import { initAssistant } from './assistant.js';
import { initBrief } from './brief.js';
import { initCharts, updateCharts } from './charts.js';
import { initSavedProperties } from './properties.js';
import { initTheme } from './theme.js';
import { displayName, escapeHTML } from './utils.js';
import {
  CIRCLE_SOURCE, agriculturalRates, circleRates, compareToBenchmarks, describeLocality, inWordsINR, lookupLocality,
} from './areaPrices.js';

const DEFAULT_CENTER = [28.6139, 77.209];
const DEFAULT_ZOOM = 13;
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

const els = {
  coords: document.getElementById('coords'),
  scoreBody: document.getElementById('score-body'),
  scoreStatus: document.getElementById('score-status'),
  searchForm: document.getElementById('search-form'),
  searchInput: document.getElementById('search-input'),
  metrics: document.getElementById('metrics'),
  verdict: document.getElementById('deal-verdict'),
  resultsTitle: document.getElementById('results-title'),
  breakEvenNote: document.getElementById('breakeven-note'),
  calcForm: document.getElementById('calc-form'),
  resetBtn: document.getElementById('reset-inputs'),
  financing: document.getElementById('financing-body'),
  dscrStatus: document.getElementById('dscr-status'),
  loanNote: document.getElementById('loan-note'),
  areaStatus: document.getElementById('area-status'),
  areaLocality: document.getElementById('area-locality'),
  areaRates: document.getElementById('area-rates'),
  areaNote: document.getElementById('area-note'),
  categorySelect: document.getElementById('circle-category'),
  benchmark: document.getElementById('benchmark-body'),
  exitBody: document.getElementById('exit-body'),
  exitBase: document.getElementById('exit-base'),
  exitNote: document.getElementById('exit-note'),
  irrStatus: document.getElementById('irr-status'),
  exitOutputs: {
    appreciation: document.getElementById('appreciation-out'),
    exitYear: document.getElementById('exitYear-out'),
    sellingCost: document.getElementById('sellingCost-out'),
  },
};

const state = {
  pin: null,
  analysis: null,
  inputs: null,
  result: null,
  area: null,
  areaLoading: false,
  areaError: null,
  categoryOverride: '',
};

const toneFor = (score) => (score >= 60 ? 'good' : score >= 35 ? 'warn' : 'bad');

function setStatus(text, tone = '') {
  els.scoreStatus.textContent = text;
  els.scoreStatus.className = `status ${tone}`.trim();
}

/* ---------- Map ---------- */

const map = L.map('map', { zoomControl: true }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const esriLayer = (path, options = {}) => L.tileLayer(`${ESRI}/${path}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, maxNativeZoom: 18, ...options });

const satellite = L.layerGroup([
  esriLayer('World_Imagery', {
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics &middot; Labels &copy; Esri',
  }),
  esriLayer('Reference/World_Transportation', { opacity: 0.55 }),
  esriLayer('Reference/World_Boundaries_and_Places'),
]);

const streets = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  className: 'muted-tiles',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
});

const LANDMARK_STYLES = {
  transit: { color: '#cdee5f', label: 'Metro & rail', radius: 5.5 },
  retail: { color: '#58cfc6', label: 'Shop or food', radius: 3.5 },
  highways: { color: '#e9b04b', label: 'Major road', radius: 4.5 },
  banking: { color: '#e4e6ea', label: 'Bank or ATM', radius: 4 },
};
const LANDMARK_ORDER = ['retail', 'banking', 'highways', 'transit'];
const landmarkRenderer = L.canvas({ padding: 0.3 });
const landmarks = L.layerGroup();

satellite.addTo(map);
landmarks.addTo(map);
L.control.layers({ Satellite: satellite, Streets: streets }, { Landmarks: landmarks }, { position: 'bottomleft', collapsed: false }).addTo(map);

function drawLandmarks(points) {
  landmarks.clearLayers();
  if (!points) return;
  for (const key of LANDMARK_ORDER) {
    const style = LANDMARK_STYLES[key];
    for (const [lat, lng, name, kind] of points[key] || []) {
      const title = name ? `<strong>${escapeHTML(name)}</strong><br>` : '';
      const detail = kind ? `${escapeHTML(kind.charAt(0).toUpperCase() + kind.slice(1))} · ` : '';
      L.circleMarker([lat, lng], {
        renderer: landmarkRenderer,
        radius: style.radius,
        color: '#0b0c0e',
        weight: 1,
        fillColor: style.color,
        fillOpacity: 0.95,
      })
        .bindTooltip(`${title}<span>${detail}${style.label}</span>`, { className: 'landmark-tip', direction: 'top', offset: [0, -4] })
        .addTo(landmarks);
    }
  }
}

const pinIcon = L.divIcon({ className: 'site-pin', html: '<span></span>', iconSize: [40, 40], iconAnchor: [20, 20], popupAnchor: [0, -14] });

let marker = null;
let radiusCircle = null;
let activeRequest = null;

function dropPin(lat, lng, keepCategory = false) {
  state.pin = { lat, lng };
  state.analysis = null;
  drawLandmarks(null);
  const latlng = L.latLng(lat, lng);
  if (marker) marker.setLatLng(latlng);
  else marker = L.marker(latlng, { icon: pinIcon }).addTo(map);

  if (radiusCircle) radiusCircle.setLatLng(latlng);
  else {
    radiusCircle = L.circle(latlng, {
      radius: 1000, color: '#cdee5f', weight: 1.2, dashArray: '4 6', fillColor: '#cdee5f', fillOpacity: 0.05, interactive: false,
    }).addTo(map);
  }

  els.coords.innerHTML = `<strong>${lat.toFixed(5)}° N, ${lng.toFixed(5)}° E</strong> · 1 km analysis radius`;
  analyzeLocation(lat, lng);
  lookupArea(lat, lng, keepCategory);
}

map.on('click', (e) => dropPin(e.latlng.lat, e.latlng.lng));

/* ---------- Location search ---------- */

els.searchForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const query = els.searchInput.value.trim();
  if (!query) return;

  const button = els.searchForm.querySelector('button');
  button.disabled = true;
  try {
    const params = new URLSearchParams({ q: query, format: 'json', limit: '1' });
    const res = await fetch(`${NOMINATIM_URL}?${params}`, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Geocoder responded ${res.status}`);
    const [place] = await res.json();
    if (!place) {
      els.coords.textContent = `No results found for “${query}”. Try a broader search.`;
      return;
    }
    const lat = Number(place.lat);
    const lng = Number(place.lon);
    map.flyTo([lat, lng], 15, { duration: 1.2 });
    els.coords.innerHTML = `Found <strong>${escapeHTML(place.display_name)}</strong>. Click on the map to drop a pin.`;
  } catch (err) {
    els.coords.textContent = `Search failed: ${err.message}`;
  } finally {
    button.disabled = false;
  }
});

/* ---------- Accessibility analysis ---------- */

async function analyzeLocation(lat, lng) {
  activeRequest?.abort();
  const controller = new AbortController();
  activeRequest = controller;

  setStatus('Analysing', 'busy');
  els.scoreBody.className = 'score-body empty';
  els.scoreBody.innerHTML = `<div class="loading"><span class="spinner"></span>Querying OpenStreetMap for nearby landmarks. This can take up to 30 seconds.</div>
    <div class="skeleton" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>`;

  try {
    const res = await fetch('/api/analyze/location', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat, lng }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    state.analysis = data;
    renderScore(data);
  } catch (err) {
    if (err.name === 'AbortError') return;
    setStatus('Unavailable', 'bad');
    els.scoreBody.className = 'score-body error';
    els.scoreBody.innerHTML = `<p>${escapeHTML(err.message)}</p>
      <button type="button" class="btn btn-line btn-sm retry-btn" id="retry-analysis">Retry analysis</button>`;
    document.getElementById('retry-analysis').addEventListener('click', () => analyzeLocation(lat, lng));
  } finally {
    if (activeRequest === controller) activeRequest = null;
  }
}

function renderScore(data) {
  const tone = toneFor(data.score);
  setStatus(data.cached ? 'Cached' : 'Live', 'good');

  const factors = data.breakdown
    .map((f) => {
      const pct = f.weight > 0 ? (f.points / f.weight) * 100 : 0;
      return `
        <li class="factor factor-${f.key}">
          <div class="factor-top">
            <span class="factor-name">${escapeHTML(f.label)}</span>
            <span class="factor-count">${f.count.toLocaleString('en-IN')}</span>
            <span class="factor-pts">${f.points} / ${f.weight}</span>
          </div>
          <div class="bar"><i style="width:${pct}%"></i></div>
        </li>`;
    })
    .join('');

  const fetched = new Date(data.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const staleNote = data.stale ? ' · last known data, live source unavailable' : '';

  els.scoreBody.className = 'score-body';
  els.scoreBody.innerHTML = `
    <div class="score-figure">
      <span class="score-value">${data.score}</span><span class="score-of">/ 100</span>
      <span class="status score-rating ${tone}">${escapeHTML(data.rating)}</span>
    </div>
    <div class="score-gauge"><i style="width:${data.score}%"></i></div>
    <ul class="factors">${factors}</ul>
    <p class="score-meta">Within ${data.radiusMeters / 1000} km of the pin · ${data.points ? 'dots on the map show each landmark · ' : ''}OpenStreetMap data fetched ${fetched}${staleNote}</p>`;
  drawLandmarks(data.points);

  marker?.bindPopup(`<div class="popup-score">${data.score}<span class="popup-label"> / 100</span></div><div class="popup-label">${escapeHTML(data.rating)} accessibility</div>`).openPopup();
}

/* ---------- Area prices ---------- */

let areaRequest = null;

async function lookupArea(lat, lng, keepCategory) {
  areaRequest?.abort();
  const controller = new AbortController();
  areaRequest = controller;
  if (!keepCategory) state.categoryOverride = '';
  state.area = null;
  state.areaError = null;
  state.areaLoading = true;
  renderArea();
  try {
    const area = await lookupLocality(lat, lng, controller.signal);
    if (controller.signal.aborted) return;
    state.area = area;
  } catch (err) {
    if (err.name === 'AbortError') return;
    state.areaError = 'Could not look up the locality for this pin. Pick its circle category manually.';
  }
  state.areaLoading = false;
  renderArea();
}

const activeCategory = () => state.categoryOverride || state.area?.detectedCategory || '';

function setAreaStatus(text, tone = '') {
  els.areaStatus.textContent = text;
  els.areaStatus.className = `status ${tone}`.trim();
}

function renderArea() {
  const { area } = state;
  const category = activeCategory();
  els.categorySelect.value = state.categoryOverride;
  const autoOption = els.categorySelect.options[0];
  autoOption.textContent = area?.detectedCategory ? `Auto-detect (${area.detectedCategory})` : 'Auto-detect';

  if (state.areaLoading) {
    setAreaStatus('Looking up', 'busy');
    els.areaLocality.textContent = 'Finding the locality…';
  } else if (!state.pin) {
    setAreaStatus('Awaiting pin');
    els.areaLocality.textContent = 'Drop a pin on the map';
  } else if (area && !area.inDelhi) {
    setAreaStatus('Outside Delhi', 'warn');
  } else if (category) {
    setAreaStatus(`Category ${category}${state.categoryOverride ? ' · manual' : ''}`, 'good');
  } else {
    setAreaStatus('Pick a category', 'warn');
  }
  if (area) els.areaLocality.innerHTML = describeLocality(area);
  else if (state.areaError) els.areaLocality.textContent = 'Locality unavailable';

  const rates = area?.inDelhi !== false ? circleRates(category) : null;
  const agri = agriculturalRates(area?.district);
  const tile = (label, value, unit, sub) => figure(label, value, unit, sub);

  els.areaRates.innerHTML = `
    ${tile('Residential land', rates ? formatINR(rates.residential) : '—', rates ? '/sq ft' : '', rates ? `${inWordsINR(rates.residential * 10.7639)} per sq m` : 'needs a category')}
    ${tile('Commercial land', rates ? formatINR(rates.commercial) : '—', rates ? '/sq ft' : '', rates ? '3× the residential rate' : 'needs a category')}
    ${tile('Agricultural land', area?.inDelhi === false ? '—' : inWordsINR(agri.notified), area?.inDelhi === false ? '' : '/acre', agri.proposed ? `${inWordsINR(agri.proposed)} proposed in 2023` : 'notified rate since 2008')}`;

  const notes = [];
  if (state.areaError) notes.push(escapeHTML(state.areaError));
  if (area && !area.inDelhi) {
    notes.push(`Circle rates are built in for Delhi only, and this pin is in ${escapeHTML(area.state || 'another state')}. Enter a market rate to benchmark the price.`);
  } else if (area && !area.detectedCategory && !state.categoryOverride) {
    notes.push(`${escapeHTML(area.locality)} is not on the built-in colony list. Choose its category from the <a href="https://revenue.delhi.gov.in/" target="_blank" rel="noopener">official circle rate list</a>.`);
  }
  notes.push(`Circle rates are the government's minimum value for stamp duty, usually well below market prices. Source: ${CIRCLE_SOURCE}; a revision is pending.`);
  els.areaNote.innerHTML = notes.join(' ');

  renderBenchmark();
}

function renderBenchmark() {
  if (!state.result || !state.inputs) return;
  const price = state.result.pricePerSqFt;
  const market = state.inputs.marketRate;
  const rates = state.area?.inDelhi !== false ? circleRates(activeCategory()) : null;
  const circle = rates?.commercial ?? 0;

  const rows = [
    { key: 'you', label: 'Your purchase price', value: price },
    { key: 'market', label: 'Market rate you entered', value: market },
    { key: 'circle', label: 'Commercial circle rate (land)', value: circle },
  ];
  const max = Math.max(...rows.map((row) => row.value || 0), 1);
  const bars = rows.map((row) => `
    <div class="bench-row bench-${row.key}">
      <div class="bench-top"><span>${row.label}</span><strong>${row.value > 0 ? `${formatINR(row.value)} <small>/ sq ft</small>` : '—'}</strong></div>
      <div class="bar"><i style="width:${row.value > 0 ? Math.max((row.value / max) * 100, 2) : 0}%"></i></div>
    </div>`).join('');

  const { vsCircle, vsMarket } = compareToBenchmarks(price, { circleCommercial: circle, market });
  const phrase = (pct, what) => `<strong>${Math.abs(pct).toFixed(0)}% ${pct >= 0 ? 'above' : 'below'}</strong> ${what}`;
  const parts = [];
  if (vsMarket !== null) parts.push(phrase(vsMarket, 'the market rate you entered'));
  if (vsCircle !== null) parts.push(phrase(vsCircle, 'the commercial circle rate'));

  let summary;
  if (!parts.length) summary = 'Enter a market rate, or pin a Delhi site with a circle category, to see how your price compares.';
  else {
    summary = `Your price of ${formatINR(price)} per sq ft is ${parts.join(' and ')}.`;
    if (vsMarket !== null && vsMarket > 10) summary += ' You may be overpaying against the market; there is room to negotiate.';
    else if (vsMarket !== null && vsMarket < -10) summary += ' That is a discount to the market; check why before you buy.';
    if (vsCircle !== null && vsCircle < 0) summary += ' Circle land rates are per sq ft of plot; a unit in a multi-storey building owns only a share of its plot, so a floor price below this figure is normal.';
  }

  els.benchmark.innerHTML = `${bars}<p class="chart-note bench-summary">${summary}</p>`;
}

els.categorySelect.addEventListener('change', () => {
  state.categoryOverride = els.categorySelect.value;
  renderArea();
});

/* ---------- Financial dashboard ---------- */

function inWords(value) {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 1e7) return `₹${(value / 1e7).toFixed(2)} crore`;
  if (value >= 1e5) return `₹${(value / 1e5).toFixed(2)} lakh`;
  return formatINR(value);
}


const figure = (label, value, unit, sub, primary = false) => `
  <div class="figure${primary ? ' figure-primary' : ''}">
    <span class="figure-label">${label}</span>
    <span class="figure-value">${value}${unit ? `<small>${unit}</small>` : ''}</span>
    <span class="figure-sub">${sub}</span>
  </div>`;

const infoTip = (id, label, html) => `<span class="info">
  <button type="button" class="info-btn" aria-label="${label}" aria-describedby="${id}">i</button>
  <span class="info-tip" role="tooltip" id="${id}">${html}</span></span>`;

function leverageTip(X, loanRate) {
  const own = X.unleveredIrr;
  const yours = X.irr;
  if (!Number.isFinite(own) || !Number.isFinite(yours)) {
    return 'Borrowing raises the return on your own cash only when the property earns more each year than the loan costs.';
  }
  const helps = own > loanRate;
  return `<strong>Why the two IRRs differ.</strong> Bought all cash, the property earns <strong>${own.toFixed(2)}%</strong> a year from rent plus price growth. `
    + `The loan costs <strong>${loanRate}%</strong>. `
    + (helps
      ? `Each borrowed rupee earns more than its interest, and that extra goes to you, so your own cash earns <strong>${yours.toFixed(2)}%</strong>.`
      : `Each borrowed rupee earns less than its interest, and you cover the gap, so your own cash earns only <strong>${yours.toFixed(2)}%</strong>.`)
    + ` Leverage helps while the property's total return stays above the loan rate, and hurts when it falls below; it also makes the result swing more either way.`;
}

const ledgerRow = (label, value, note = '', tone = '') => `
  <div class="ledger-row"><dt>${label}${note ? `<small>${note}</small>` : ''}</dt><dd class="${tone}">${value}</dd></div>`;

function verdictNote(inputs, r) {
  const spread = Math.abs(r.yieldSpread).toFixed(2);
  if (r.netAnnualCashFlow <= 0) {
    return 'Rent after vacancy does not cover maintenance and tax. The property loses money every year at these assumptions.';
  }
  if (r.yieldSpread >= 0) {
    return `A net yield of <strong>${r.netYield.toFixed(2)}%</strong> clears the ${inputs.loanRate}% loan rate by ${spread} points, so borrowing to buy would add to returns.`;
  }
  return `A net yield of <strong>${r.netYield.toFixed(2)}%</strong> sits ${spread} points below the ${inputs.loanRate}% loan rate. A loan-funded purchase would dilute returns; it works best as an all-cash or low-leverage hold.`;
}

const DSCR_LABELS = { good: 'EMI well covered', warn: 'Thin EMI cover', bad: 'Rent below EMI' };

function renderFinancing(inputs, r) {
  const L = r.loan;
  if (!L.active) {
    els.dscrStatus.textContent = 'All cash';
    els.dscrStatus.className = 'status';
    els.financing.innerHTML = `<p class="finance-empty">No loan in this deal. Set <strong>Loan amount</strong> and <strong>Loan tenure</strong> in the assumptions to see the monthly EMI, the cash left after it, cash-on-cash return and DSCR.</p>`;
    els.loanNote.textContent = 'With no loan, all of the net rent comes to you.';
    return;
  }

  const tone = dscrTone(L.dscr);
  els.dscrStatus.textContent = DSCR_LABELS[tone];
  els.dscrStatus.className = `status ${tone}`;

  const paidOffYear = L.tenure <= 10 ? Math.ceil(L.tenure) : null;
  const pct = (v) => (Number.isFinite(v) ? v.toFixed(2) : '—');

  els.financing.innerHTML = `
    <div class="headline">
      ${figure('Cash-on-cash return', pct(L.cashOnCash), Number.isFinite(L.cashOnCash) ? '%' : '', `${formatINR(L.cashAfterDebt)} a year after EMI`, true)}
      ${figure('Monthly EMI', formatINR(L.emi), '', `${L.tenure} yrs at ${inputs.loanRate}%`, false)}
      ${figure('DSCR', L.dscr.toFixed(2), '×', 'lenders look for 1.25× or more', false)}
    </div>
    <dl class="ledger">
      ${ledgerRow('Loan amount', formatINR(L.amount), `${L.ltv}% of the ${inWords(r.price)} purchase price`)}
      ${ledgerRow('Your cash in', formatINR(L.equity), 'Down payment plus registration and fit-out')}
      ${ledgerRow('Monthly cash after EMI', formatINR(L.monthlyAfterDebt), `${formatINR(r.monthly.netProfit)} net rent minus ${formatINR(L.emi)} EMI`, L.monthlyAfterDebt < 0 ? 'bad' : 'good')}
      ${ledgerRow('Total interest over the loan', formatINR(L.totalInterest), `Across ${Math.round(L.tenure * 12)} monthly instalments`)}
      ${ledgerRow('Loan left after ten years', paidOffYear ? 'Paid off' : formatINR(L.balanceAtHorizon), paidOffYear ? `Final EMI in year ${paidOffYear}` : 'Outstanding principal at the end of year 10')}
      ${ledgerRow('Ten-year cash after EMI', formatINR(L.tenYearCashFlow), `With ${inputs.escalation}% annual rent escalation`, L.tenYearCashFlow < 0 ? 'bad' : '')}
    </dl>`;

  els.loanNote.innerHTML = L.tenYearCashFlow < 0
    ? `Rent does not cover the EMI. Over ten years you would pay in <strong>${inWords(-L.tenYearCashFlow)}</strong> more on top of your ${inWords(L.equity)} cash in.`
    : L.equityBreakEvenYear == null
    ? `Cash left after EMI recovers <strong>${formatPct((L.tenYearCashFlow / L.equity) * 100, 1)}</strong> of your ${inWords(L.equity)} within ten years.`
    : `Your ${inWords(L.equity)} cash in is recovered from rent after EMI in <strong>year ${Math.ceil(L.equityBreakEvenYear)}</strong>.`;
}

function irrTone(irr, loanRate) {
  if (!Number.isFinite(irr)) return 'bad';
  if (irr >= loanRate) return 'good';
  return irr > 0 ? 'warn' : 'bad';
}

function renderExit(inputs, r) {
  const X = r.exit;
  const years = `${X.exitYear} year${X.exitYear === 1 ? '' : 's'}`;
  els.exitOutputs.appreciation.textContent = `${X.appreciation}%`;
  els.exitOutputs.exitYear.textContent = years;
  els.exitOutputs.sellingCost.textContent = `${X.sellingCostPct}%`;

  els.exitBase.innerHTML = X.marketBased
    ? `Sale value grows from the <strong>market rate you entered</strong>: ${formatINR(inputs.marketRate)} per sq ft × ${inputs.area.toLocaleString('en-IN')} sq ft = ${inWords(X.baseValue)} today, not your ${inWords(r.price)} purchase price.`
    : `Sale value grows from your ${inWords(r.price)} purchase price. Enter a market rate in <a href="#area">Area prices</a> to start from today's market value instead.`;

  const hasIrr = Number.isFinite(X.irr);
  const tone = irrTone(X.irr, inputs.loanRate);
  els.irrStatus.textContent = !hasIrr ? 'Loses money' : tone === 'good' ? 'Beats loan rate' : tone === 'warn' ? 'Below loan rate' : 'Loses money';
  els.irrStatus.className = `status ${tone}`;

  const pct = (v) => (Number.isFinite(v) ? v.toFixed(2) : '—');
  const loanLine = r.loan.active
    ? ledgerRow('Loan paid off at sale', `−${formatINR(X.loanPayoff)}`, X.loanPayoff > 0 ? `Outstanding after year ${X.exitYear}` : 'Already repaid')
    : '';

  els.exitBody.innerHTML = `
    <div class="headline">
      ${figure('IRR on your cash', pct(X.irr), hasIrr ? '%' : '', r.loan.active ? 'after EMI and loan payoff' : 'all-cash purchase', true)}
      ${figure('Total profit', X.totalProfit < 0 ? `−${inWords(-X.totalProfit)}` : inWords(X.totalProfit) || '₹0', '', `over ${years}`, false)}
      ${figure('Money multiple', Number.isFinite(X.equityMultiple) ? X.equityMultiple.toFixed(2) : '—', '×', `on ${inWords(r.loan.active ? r.loan.equity : r.totalCapital)} cash in`, false)}
    </div>
    <dl class="ledger">
      ${ledgerRow(`Sale value in year ${X.exitYear}`, formatINR(X.saleValue), `${X.appreciation}% a year on ${inWords(X.baseValue)}`)}
      ${ledgerRow('Selling costs', `−${formatINR(X.sellingCosts)}`, `${X.sellingCostPct}% of the sale value`)}
      ${loanLine}
      ${ledgerRow('Cash from the sale', formatINR(X.netSaleProceeds), 'What reaches you after costs' + (r.loan.active ? ' and the loan' : ''), X.netSaleProceeds < 0 ? 'bad' : '')}
      ${ledgerRow(`Rent cash over ${years}`, formatINR(X.rentCash), r.loan.active ? 'Net rent after EMI' : 'Net rent after vacancy and expenses', X.rentCash < 0 ? 'bad' : '')}
      ${ledgerRow('Gain on the property', formatINR(X.capitalGain), 'Sale after costs minus price, registration and fit-out', X.capitalGain < 0 ? 'bad' : 'good')}
      ${r.loan.active ? ledgerRow(`IRR without the loan ${infoTip('irr-tip', 'Why the IRR with and without the loan differ', leverageTip(X, inputs.loanRate))}`, `${pct(X.unleveredIrr)}%`, 'If you paid all cash', '') : ''}
    </dl>`;

  const rentShare = X.totalProfit > 0 ? Math.max(0, Math.min(100, ((X.rentCash) / (X.totalProfit)) * 100)) : null;
  let note = hasIrr
    ? `Each rupee you put in earns about <strong>${pct(X.irr)}% a year</strong> once rent and the sale are counted, against ${inputs.loanRate}% on the loan.`
    : 'At these assumptions the rent and sale do not return the cash you put in.';
  if (rentShare !== null) note += ` About ${Math.round(rentShare)}% of the profit comes from rent and the rest from the sale.`;
  if (r.loan.active && hasIrr && Number.isFinite(X.unleveredIrr)) {
    note += X.irr > X.unleveredIrr ? ' The loan raises your return.' : ' The loan lowers your return, because it costs more than the property earns.';
  }
  els.exitNote.innerHTML = note;
}

function renderMetrics(inputs, r) {
  const pct = (v) => (Number.isFinite(v) ? v.toFixed(2) : '—');
  const hasPayback = Number.isFinite(r.paybackYears);

  els.resultsTitle.textContent = displayName(inputs.propertyName, 'Yield summary');

  els.metrics.innerHTML = `
    <div class="headline">
      ${figure('Net yield', pct(r.netYield), Number.isFinite(r.netYield) ? '%' : '', `${formatINR(r.netAnnualCashFlow)} a year`, true)}
      ${figure('Gross yield', pct(r.grossYield), Number.isFinite(r.grossYield) ? '%' : '', `${formatINR(r.annualRent)} rent`, false)}
      ${figure('Payback', hasPayback ? r.paybackYears.toFixed(1) : 'Never', hasPayback ? 'yrs' : '', 'simple, flat rent', false)}
    </div>
    <dl class="ledger">
      ${ledgerRow('Total initial capital', formatINR(r.totalCapital), 'Price plus registration and fit-out')}
      ${ledgerRow('Price per sq ft', formatINR(r.pricePerSqFt), inputs.priceAdj ? `After ${inputs.priceAdj > 0 ? '+' : ''}${inputs.priceAdj}% price adjustment` : '')}
      ${ledgerRow('Rent per sq ft', `${formatINR(r.rentPerSqFt)} / mo`)}
      ${ledgerRow('Monthly net profit', formatINR(r.monthly.netProfit), `After ${inputs.vacancy}% vacancy and expenses`, r.monthly.netProfit < 0 ? 'bad' : '')}
      ${ledgerRow('Spread over loan rate', `${r.yieldSpread >= 0 ? '+' : ''}${pct(r.yieldSpread)} pts`, `Net yield against ${inputs.loanRate}% borrowing cost`, r.yieldSpread >= 0 ? 'good' : 'bad')}
      ${ledgerRow('Ten-year cumulative cash', formatINR(r.tenYearCashFlow), `With ${inputs.escalation}% annual rent escalation`, r.tenYearCashFlow < 0 ? 'bad' : '')}
    </dl>
    <p class="verdict-note">${verdictNote(inputs, r)}</p>`;

  const verdict = dealVerdict(r);
  els.verdict.textContent = verdict.label;
  els.verdict.className = `status ${verdict.tone}`;

  for (const hint of document.querySelectorAll('[data-hint]')) {
    const key = hint.dataset.hint;
    const value = key === 'loanAmount' ? r.loan.amount : inputs[key];
    hint.textContent = value >= 1e5 ? `${inWords(value)}${key === 'loanAmount' ? ' loan' : ''}` : '';
  }
  for (const range of els.calcForm.ownerDocument.querySelectorAll('input[type="range"]')) {
    const span = Number(range.max) - Number(range.min);
    range.style.setProperty('--fill', `${((Number(range.value) - Number(range.min)) / span) * 100}%`);
  }

  els.breakEvenNote.innerHTML = r.breakEvenYear == null
    ? `Cumulative cash flow recovers <strong>${formatPct((r.tenYearCashFlow / r.totalCapital) * 100, 1)}</strong> of the ${inWords(r.totalCapital)} invested within ten years. Break-even falls beyond the projection.`
    : `Capital is recovered in <strong>year ${Math.ceil(r.breakEvenYear)}</strong> (about ${r.breakEvenYear.toFixed(1)} years with rent escalation), marked on the chart.`;
}

/* ---------- Saved properties ---------- */

const round = (v, digits = 4) => (Number.isFinite(v) ? Number(v.toFixed(digits)) : null);

function getSnapshot() {
  const { pin, analysis, inputs, result } = state;
  if (!pin) return { error: 'Drop a pin on the map before saving.' };
  if (!inputs?.propertyName) return { error: 'Enter a property name before saving.' };
  if (!(inputs.area > 0) || !(inputs.price > 0)) return { error: 'Carpet area and purchase price must be greater than zero.' };

  const { propertyName, ...financials } = inputs;
  const category = activeCategory();
  return {
    payload: {
      propertyName,
      location: pin,
      financials,
      area: state.area || category ? {
        locality: state.area?.locality ?? null,
        district: state.area?.district ?? null,
        category: category || null,
      } : null,
      grossYield: round(result.grossYield),
      netYield: round(result.netYield),
      paybackPeriod: round(result.paybackYears, 2),
      locationScore: analysis?.score ?? null,
      landmarkCounts: analysis?.counts ?? null,
    },
  };
}

const SAVED_KEY = 'pya.savedProperties.v1';
const r0 = (v) => (Number.isFinite(v) ? Math.round(v) : null);
const r2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);

function savedPropertiesSummary() {
  let list = [];
  try {
    list = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
  } catch {
    list = [];
  }
  return list.slice(0, 12).map((p) => ({
    name: displayName(p.propertyName),
    location: p.location ? `${r2(p.location.lat)}, ${r2(p.location.lng)}` : null,
    locality: p.area?.locality || null,
    circleCategory: p.area?.category || null,
    carpetAreaSqFt: p.financials?.area ?? null,
    purchasePrice: p.financials?.price ?? null,
    monthlyRent: p.financials?.rent ?? null,
    netYieldPct: r2(p.netYield),
    grossYieldPct: r2(p.grossYield),
    paybackYears: r2(p.paybackPeriod),
    locationScore: p.locationScore ?? null,
    loanPct: p.financials?.ltv ?? 0,
  }));
}

function getAssistantContext() {
  const { pin, analysis, inputs, result, area } = state;
  const category = activeCategory();
  const rates = category ? circleRates(category) : null;
  const loan = result?.loan;
  const exit = result?.exit;
  return {
    screen: 'Commercial Lease & Property Yield Analyzer, Delhi NCR, amounts in INR',
    pin: pin ? { lat: Number(pin.lat.toFixed(5)), lng: Number(pin.lng.toFixed(5)) } : null,
    location: analysis
      ? { accessibilityScore: analysis.score, rating: analysis.rating, landmarkCountsWithin1km: analysis.counts }
      : { note: pin ? 'Location analysis not loaded (may have failed or still loading).' : 'No pin dropped yet.' },
    area: {
      locality: area?.locality ?? null,
      district: area?.district ?? null,
      circleCategory: category || null,
      categorySource: state.categoryOverride ? 'chosen by user' : category ? 'auto-detected' : null,
      circleRatePerSqFtLand: rates ? { residential: r0(rates.residential), commercial: r0(rates.commercial) } : null,
      marketRatePerSqFtEnteredByUser: inputs?.marketRate > 0 ? inputs.marketRate : null,
    },
    inputs: inputs ? {
      propertyName: displayName(inputs.propertyName) || null,
      carpetAreaSqFt: inputs.area,
      purchasePrice: inputs.price,
      priceAdjustmentPct: inputs.priceAdj,
      registrationAndFitOut: inputs.setupCost,
      monthlyRent: inputs.rent,
      monthlyMaintenanceAndTax: inputs.expenses,
      vacancyPct: inputs.vacancy,
      annualRentEscalationPct: inputs.escalation,
      loanInterestRatePct: inputs.loanRate,
      loanPctOfPrice: inputs.ltv,
      loanTenureYears: inputs.tenure,
      priceGrowthPctPerYear: inputs.appreciation,
      sellAfterYears: inputs.exitYear,
      sellingCostsPct: inputs.sellingCost,
    } : null,
    results: result ? {
      verdict: dealVerdict(result).label,
      adjustedPrice: r0(result.price),
      totalInitialCapital: r0(result.totalCapital),
      grossYieldPct: r2(result.grossYield),
      netYieldPct: r2(result.netYield),
      spreadOverLoanRatePts: r2(result.yieldSpread),
      paybackYears: r2(result.paybackYears),
      breakEvenYear: r2(result.breakEvenYear),
      netAnnualCashFlow: r0(result.netAnnualCashFlow),
      pricePerSqFt: r0(result.pricePerSqFt),
      rentPerSqFtPerMonth: r2(result.rentPerSqFt),
      monthly: {
        grossRent: r0(result.monthly.gross),
        vacancyLoss: r0(result.monthly.vacancyLoss),
        maintenanceAndTax: r0(result.monthly.expenses),
        netProfit: r0(result.monthly.netProfit),
      },
      tenYearCumulativeNetCash: r0(result.tenYearCashFlow),
    } : null,
    loan: loan?.active ? {
      loanAmount: r0(loan.amount),
      monthlyCashAfterEmi: r0(loan.monthlyAfterDebt),
      monthlyEmi: r0(loan.emi),
      ownersCashIn: r0(loan.equity),
      cashOnCashPct: r2(loan.cashOnCash),
      dscr: r2(loan.dscr),
      totalInterest: r0(loan.totalInterest),
      balanceAfterYear10: r0(loan.balanceAtHorizon),
    } : { note: 'All-cash purchase (loan set to 0%).' },
    exit: exit ? {
      sellAfterYears: exit.exitYear,
      startingValueBasis: exit.marketBased ? 'market rate × carpet area' : 'adjusted purchase price',
      saleValue: r0(exit.saleValue),
      sellingCosts: r0(exit.sellingCosts),
      loanPaidOffAtSale: r0(exit.loanPayoff),
      cashFromSale: r0(exit.netSaleProceeds),
      totalProfit: r0(exit.totalProfit),
      moneyMultiple: r2(exit.equityMultiple),
      irrOnOwnersCashPct: r2(exit.irr),
      irrWithoutLoanPct: r2(exit.unleveredIrr),
    } : null,
    projection: result?.projection.map((p) => ({
      year: p.year,
      grossRent: r0(p.grossRent),
      netCashFlow: r0(p.netCashFlow),
      cumulative: r0(p.cumulative),
      emi: r0(p.debtService),
      cashAfterEmi: r0(p.leveredCashFlow),
    })) ?? null,
    savedProperties: savedPropertiesSummary(),
  };
}

function loadProperty(property) {
  calculator.setValues({ ltv: 0, tenure: 15, marketRate: '', ...EXIT_DEFAULTS, propertyName: property.propertyName, ...property.financials });
  const { lat, lng } = property.location;
  map.setView([lat, lng], Math.max(map.getZoom(), 15));
  state.categoryOverride = property.area?.category || '';
  dropPin(lat, lng, true);
  document.querySelector('.row-site')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

initTheme();
initCharts();
const calculator = initCalculator(els.calcForm, (inputs, result) => {
  state.inputs = inputs;
  state.result = result;
  renderMetrics(inputs, result);
  renderFinancing(inputs, result);
  renderExit(inputs, result);
  renderBenchmark();
  updateCharts(result);
});
els.resetBtn.addEventListener('click', calculator.reset);
initSavedProperties({ getSnapshot, onLoad: loadProperty });
initBrief(() => state);
const assistant = initAssistant(getAssistantContext);
document.querySelectorAll('[data-ask]').forEach((button) => button.addEventListener('click', () => assistant.ask(button.dataset.ask)));

function initNav() {
  const links = [...document.querySelectorAll('.nav-pills a')];
  const setActive = (id) => links.forEach((a) => a.classList.toggle('active', a.hash === `#${id}`));
  const observer = new IntersectionObserver(
    (entries) => entries.filter((e) => e.isIntersecting).forEach((e) => setActive(e.target.id)),
    { rootMargin: '-45% 0px -50% 0px' },
  );
  for (const link of links) {
    const section = document.querySelector(link.hash);
    if (section) observer.observe(section);
  }
}
initNav();
renderArea();

/* ---------- Shareable link ---------- */

function buildShareUrl() {
  const params = new URLSearchParams();
  if (state.pin) {
    params.set('lat', state.pin.lat.toFixed(5));
    params.set('lng', state.pin.lng.toFixed(5));
  }
  if (state.categoryOverride) params.set('cat', state.categoryOverride);
  for (const el of els.calcForm.elements) {
    if (el.name && el.value !== '') params.set(el.name, el.value);
  }
  return `${location.origin}${location.pathname}?${params}`;
}

function applySharedDeal() {
  const params = new URLSearchParams(location.search);
  if (![...params.keys()].length) return;
  const values = {};
  for (const el of els.calcForm.elements) {
    if (!el.name || !params.has(el.name)) continue;
    const raw = params.get(el.name).slice(0, 120);
    if (el.type === 'text' || Number.isFinite(Number(raw))) values[el.name] = raw;
  }
  calculator.setValues(values);

  const lat = Number(params.get('lat'));
  const lng = Number(params.get('lng'));
  if (params.has('lat') && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    const cat = params.get('cat');
    state.categoryOverride = /^[A-H]$/.test(cat || '') ? cat : '';
    map.setView([lat, lng], 15);
    dropPin(lat, lng, true);
  }
}

const shareBtn = document.getElementById('share-link');
const shareStatus = document.getElementById('save-status');
shareBtn.addEventListener('click', async () => {
  const url = buildShareUrl();
  history.replaceState(null, '', url);
  let copied = false;
  try {
    await navigator.clipboard.writeText(url);
    copied = true;
  } catch {
    copied = false;
  }
  shareStatus.className = `save-status ${copied ? 'good' : ''}`.trim();
  shareStatus.textContent = copied
    ? `Link copied${state.pin ? '' : ' (no pin yet, so it shares the numbers only)'}. Anyone who opens it sees this exact deal.`
    : 'Copying was blocked by the browser. The link is now in the address bar; copy it from there.';
});

applySharedDeal();
