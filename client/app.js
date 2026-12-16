import { initCalculator, dealVerdict, formatINR, formatPct } from './calculator.js';
import { initBrief } from './brief.js';
import { initCharts, updateCharts } from './charts.js';
import { initSavedProperties } from './properties.js';
import { escapeHTML } from './utils.js';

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
};

const state = {
  pin: null,
  analysis: null,
  inputs: null,
  result: null,
};

const toneFor = (score) => (score >= 60 ? 'good' : score >= 35 ? 'warn' : 'bad');

function setStatus(text, tone = '') {
  els.scoreStatus.textContent = text;
  els.scoreStatus.className = `status ${tone}`.trim();
}

/* ---------- Map ---------- */

const map = L.map('map', { zoomControl: true }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  className: 'muted-tiles',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

const pinIcon = L.divIcon({ className: 'site-pin', html: '<span></span>', iconSize: [40, 40], iconAnchor: [20, 20], popupAnchor: [0, -14] });

let marker = null;
let radiusCircle = null;
let activeRequest = null;

function dropPin(lat, lng) {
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
    const value = inputs[hint.dataset.hint];
    hint.textContent = value >= 1e5 ? inWords(value) : '';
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
  return {
    payload: {
      propertyName,
      location: pin,
      financials,
      grossYield: round(result.grossYield),
      netYield: round(result.netYield),
      paybackPeriod: round(result.paybackYears, 2),
      locationScore: analysis?.score ?? null,
      landmarkCounts: analysis?.counts ?? null,
    },
  };
}

function loadProperty(property) {
  calculator.setValues({ propertyName: property.propertyName, ...property.financials });
  const { lat, lng } = property.location;
  map.setView([lat, lng], Math.max(map.getZoom(), 15));
  dropPin(lat, lng);
  document.querySelector('.row-site')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

initCharts();
const calculator = initCalculator(els.calcForm, (inputs, result) => {
  state.inputs = inputs;
  state.result = result;
  renderMetrics(inputs, result);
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
