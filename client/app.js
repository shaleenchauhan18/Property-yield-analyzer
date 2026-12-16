import { initCalculator, dealVerdict, dscrTone, formatINR, formatPct } from './calculator.js';
import { initBrief } from './brief.js';
import { initCharts, updateCharts } from './charts.js';
import { initSavedProperties } from './properties.js';
import { escapeHTML } from './utils.js';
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

satellite.addTo(map);
L.control.layers({ Satellite: satellite, Streets: streets }, null, { position: 'bottomleft', collapsed: false }).addTo(map);

const pinIcon = L.divIcon({ className: 'site-pin', html: '<span></span>', iconSize: [40, 40], iconAnchor: [20, 20], popupAnchor: [0, -14] });

let marker = null;
let radiusCircle = null;
let activeRequest = null;

function dropPin(lat, lng, keepCategory = false) {
  state.pin = { lat, lng };
  state.analysis = null;
  const latlng = L.latLng(lat, lng);
  if (marker) marker.setLatLng(latlng);
  else marker = L.marker(latlng, { icon: pinIcon }).addTo(map);

  if (radiusCircle) radiusCircle.setLatLng(latlng);
  else {
    radiusCircle = L.circle(latlng, {
      radius: 1000, color: '#d5f65c', weight: 1.2, dashArray: '4 6', fillColor: '#d5f65c', fillOpacity: 0.07, interactive: false,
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
        <li class="factor">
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
    <p class="score-meta">Within ${data.radiusMeters / 1000} km of the pin · OpenStreetMap data fetched ${fetched}${staleNote}</p>`;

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
  const tile = (label, value, unit, sub, icon) => figure(label, value, unit, sub, false, icon);

  els.areaRates.innerHTML = `
    ${tile('Residential land', rates ? formatINR(rates.residential) : '—', rates ? '/sq ft' : '', rates ? `${inWordsINR(rates.residential * 10.7639)} per sq m` : 'needs a category', 'home')}
    ${tile('Commercial land', rates ? formatINR(rates.commercial) : '—', rates ? '/sq ft' : '', rates ? '3× the residential rate' : 'needs a category', 'shop')}
    ${tile('Agricultural land', area?.inDelhi === false ? '—' : inWordsINR(agri.notified), area?.inDelhi === false ? '' : '/acre', agri.proposed ? `${inWordsINR(agri.proposed)} proposed in 2023` : 'notified rate since 2008', 'leaf')}`;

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

const ICONS = {
  trend: '<svg viewBox="0 0 24 24"><path d="M4 16l5-5 4 4 7-7"/><path d="M15 8h5v5"/></svg>',
  percent: '<svg viewBox="0 0 24 24"><path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
  bank: '<svg viewBox="0 0 24 24"><path d="M4 10h16L12 4z"/><path d="M6 10v7M10 10v7M14 10v7M18 10v7M4 20h16"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M4 11 12 4l8 7"/><path d="M6 10v10h12V10"/><path d="M10 20v-5h4v5"/></svg>',
  shop: '<svg viewBox="0 0 24 24"><path d="M4 9h16l-1.5-5h-13z"/><path d="M5 9v11h14V9"/><path d="M9 20v-6h6v6"/></svg>',
  leaf: '<svg viewBox="0 0 24 24"><path d="M5 19c0-8 5-14 14-14 0 9-6 14-14 14z"/><path d="M5 19 13 11"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z"/><path d="m9 12 2 2 4-4"/></svg>',
};

const figure = (label, value, unit, sub, primary = false, icon = 'trend') => `
  <div class="figure${primary ? ' figure-primary' : ''}">
    <span class="figure-icon" aria-hidden="true">${ICONS[icon]}</span>
    <span class="figure-label">${label}</span>
    <span class="figure-value">${value}${unit ? `<small>${unit}</small>` : ''}</span>
    <span class="figure-sub">${sub}</span>
  </div>`;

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
      ${figure('Cash-on-cash return', pct(L.cashOnCash), Number.isFinite(L.cashOnCash) ? '%' : '', `${formatINR(L.cashAfterDebt)} a year after EMI`, true, 'trend')}
      ${figure('Monthly EMI', formatINR(L.emi), '', `${L.tenure} yrs at ${inputs.loanRate}%`, false, 'bank')}
      ${figure('DSCR', L.dscr.toFixed(2), '×', 'lenders look for 1.25× or more', false, 'shield')}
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

function renderMetrics(inputs, r) {
  const pct = (v) => (Number.isFinite(v) ? v.toFixed(2) : '—');
  const hasPayback = Number.isFinite(r.paybackYears);

  els.resultsTitle.textContent = inputs.propertyName || 'Yield summary';

  els.metrics.innerHTML = `
    <div class="headline">
      ${figure('Net yield', pct(r.netYield), Number.isFinite(r.netYield) ? '%' : '', `${formatINR(r.netAnnualCashFlow)} a year`, true)}
      ${figure('Gross yield', pct(r.grossYield), Number.isFinite(r.grossYield) ? '%' : '', `${formatINR(r.annualRent)} rent`, false, 'percent')}
      ${figure('Payback', hasPayback ? r.paybackYears.toFixed(1) : 'Never', hasPayback ? 'yrs' : '', 'simple, flat rent', false, 'clock')}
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

function loadProperty(property) {
  calculator.setValues({ ltv: 0, tenure: 15, marketRate: '', propertyName: property.propertyName, ...property.financials });
  const { lat, lng } = property.location;
  map.setView([lat, lng], Math.max(map.getZoom(), 15));
  state.categoryOverride = property.area?.category || '';
  dropPin(lat, lng, true);
  document.querySelector('.row-site')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

initCharts();
const calculator = initCalculator(els.calcForm, (inputs, result) => {
  state.inputs = inputs;
  state.result = result;
  renderMetrics(inputs, result);
  renderFinancing(inputs, result);
  renderBenchmark();
  updateCharts(result);
});
els.resetBtn.addEventListener('click', calculator.reset);
initSavedProperties({ getSnapshot, onLoad: loadProperty });
initBrief(() => state);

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
