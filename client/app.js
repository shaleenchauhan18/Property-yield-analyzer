import { initCalculator, formatINR, formatPct } from './calculator.js';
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
const toneColor = { good: '#12965a', warn: '#c98a06', bad: '#d23c3c' };

function setStatus(text, tone = '') {
  els.scoreStatus.textContent = text;
  els.scoreStatus.className = `badge ${tone}`.trim();
}

/* ---------- Map ---------- */

const map = L.map('map', { zoomControl: true }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

let marker = null;
let radiusCircle = null;
let activeRequest = null;

function dropPin(lat, lng) {
  state.pin = { lat, lng };
  state.analysis = null;
  const latlng = L.latLng(lat, lng);
  if (marker) marker.setLatLng(latlng);
  else marker = L.marker(latlng).addTo(map);

  if (radiusCircle) radiusCircle.setLatLng(latlng);
  else {
    radiusCircle = L.circle(latlng, {
      radius: 1000, color: '#1f5eff', weight: 1.5, fillOpacity: 0.06, interactive: false,
    }).addTo(map);
  }

  els.coords.innerHTML = `Pinned at <strong>${lat.toFixed(5)}, ${lng.toFixed(5)}</strong> · analyzing a 1 km radius`;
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

  setStatus('Analyzing…');
  els.scoreBody.className = 'score-body empty';
  els.scoreBody.innerHTML = '<div class="loading"><span class="spinner"></span>Querying OpenStreetMap for nearby landmarks…</div>';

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
      <button type="button" class="ghost retry-btn" id="retry-analysis">Retry analysis</button>`;
    document.getElementById('retry-analysis').addEventListener('click', () => analyzeLocation(lat, lng));
  } finally {
    if (activeRequest === controller) activeRequest = null;
  }
}

function renderScore(data) {
  const tone = toneFor(data.score);
  setStatus(`${data.rating}${data.cached ? ' · cached' : ''}`, tone);

  const factors = data.breakdown
    .map((f) => {
      const pct = f.weight > 0 ? (f.points / f.weight) * 100 : 0;
      return `
        <div class="factor">
          <div class="factor-top">
            <span>${escapeHTML(f.label)} <strong>(${f.count})</strong></span>
            <span>${f.points} / ${f.weight}</span>
          </div>
          <div class="bar"><i style="width:${pct}%"></i></div>
        </div>`;
    })
    .join('');

  const fetched = new Date(data.fetchedAt).toLocaleTimeString();
  const staleNote = data.stale ? ' · showing last known data (live source unavailable)' : '';

  els.scoreBody.className = 'score-body';
  els.scoreBody.innerHTML = `
    <div class="score-ring" style="--pct:${data.score};--ring:${toneColor[tone]}">
      <div class="score-ring-inner">
        <div><div class="score-value">${data.score}</div><div class="score-label">out of 100</div></div>
      </div>
    </div>
    <div>${factors}</div>
    <p class="score-meta">Counts within ${data.radiusMeters} m · data fetched ${fetched}${staleNote}</p>`;

  marker?.bindPopup(`<strong>Accessibility: ${data.score}/100</strong><br>${escapeHTML(data.rating)}`).openPopup();
}

/* ---------- Financial dashboard ---------- */

function metric(label, value, sub = '', tone = '') {
  return `<div class="metric ${tone}"><div class="metric-label">${label}</div><div class="metric-value">${value}</div>${
    sub ? `<div class="metric-sub">${sub}</div>` : ''
  }</div>`;
}

function renderMetrics(inputs, r) {
  const netTone = r.netYield >= 6 ? 'good' : r.netYield >= 3.5 ? 'warn' : 'bad';
  const spreadTone = r.yieldSpread >= 0 ? 'good' : 'bad';
  const payback = Number.isFinite(r.paybackYears) ? `${r.paybackYears.toFixed(1)} yrs` : 'Never';
  const paybackTone = !Number.isFinite(r.paybackYears) ? 'bad' : r.paybackYears <= 15 ? 'good' : 'warn';

  els.resultsTitle.textContent = `5 · Yield Summary${inputs.propertyName ? ` — ${inputs.propertyName}` : ''}`;

  els.metrics.innerHTML = [
    metric('Gross Rental Yield', formatPct(r.grossYield), `${formatINR(r.annualRent)} / yr rent`),
    metric('Net Rental Yield', formatPct(r.netYield), `${formatINR(r.netAnnualCashFlow)} / yr net`, netTone),
    metric('Payback Period', payback, `on ${formatINR(r.totalCapital)} capital`, paybackTone),
    metric('Price / Sq. Ft.', formatINR(r.pricePerSqFt), `adj. price ${formatINR(r.price)}`),
    metric('Rent / Sq. Ft. / Mo', formatINR(r.rentPerSqFt), `${formatINR(r.rentPerSqFt * 12)} / sq ft / yr`),
    metric('Spread vs Loan Rate', `${r.yieldSpread >= 0 ? '+' : ''}${formatPct(r.yieldSpread)}`, `net yield − ${formatPct(inputs.loanRate)}`, spreadTone),
    metric('10-Yr Cumulative Cash', formatINR(r.tenYearCashFlow), `with ${inputs.escalation}% annual escalation`, r.tenYearCashFlow >= 0 ? '' : 'bad'),
    metric('Monthly Net Profit', formatINR(r.monthly.netProfit), `after ${inputs.vacancy}% vacancy`, r.monthly.netProfit >= 0 ? '' : 'bad'),
    metric('Total Initial Capital', formatINR(r.totalCapital), 'price + registration & fit-out'),
  ].join('');

  const verdict =
    r.netAnnualCashFlow <= 0 ? ['Negative cash flow', 'bad']
      : r.yieldSpread >= 0 ? ['Positive leverage', 'good']
        : r.netYield >= 3.5 ? ['Yield below loan cost', 'warn']
          : ['Weak yield', 'bad'];
  els.verdict.textContent = verdict[0];
  els.verdict.className = `badge ${verdict[1]}`;

  els.breakEvenNote.innerHTML = r.breakEvenYear == null
    ? `Cumulative cash flow does <strong>not</strong> recover the ${formatINR(r.totalCapital)} invested within 10 years (reaches ${formatPct((r.tenYearCashFlow / r.totalCapital) * 100, 1)} of capital).`
    : `Break-even in <strong>year ${Math.ceil(r.breakEvenYear)}</strong> (≈ ${r.breakEvenYear.toFixed(1)} years with escalation), highlighted on the chart.`;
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
  document.querySelector('.column-finance').scrollIntoView({ behavior: 'smooth', block: 'start' });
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
