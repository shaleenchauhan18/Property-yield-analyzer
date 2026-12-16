import { EXIT_DEFAULTS, computeYield, formatINR, formatPct } from './calculator.js';
import { loadProperties, saveProperty, deleteProperty } from './storage.js';
import { displayName, escapeHTML } from './utils.js';
import { circleRates } from './areaPrices.js';

const MAX_COMPARE = 3;

const STORAGE_LABELS = {
  mongo: ['Synced · MongoDB', 'good'],
  memory: ['Synced · this browser', 'warn'],
  offline: ['Offline · this browser', 'bad'],
};

const effectivePrice = (p) => p.financials.price * (1 + (p.financials.priceAdj || 0) / 100);
const formatYears = (v) => (Number.isFinite(v) ? `${v.toFixed(1)} yrs` : 'Never');
const formatScore = (v) => (Number.isFinite(v) ? `${Math.round(v)} / 100` : 'Not scored');
const pricePerSqFt = (p) => effectivePrice(p) / p.financials.area;
const premium = (p, base) => (base > 0 ? ((pricePerSqFt(p) - base) / base) * 100 : NaN);
const circleOf = (p) => circleRates(p.area?.category)?.commercial ?? 0;
const signedPct = (v) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(0)}%` : '—');
const resultOf = (p) => computeYield({ ltv: 0, tenure: 0, ...EXIT_DEFAULTS, ...p.financials });
const loanOf = (p) => resultOf(p).loan;
const exitOf = (p) => resultOf(p).exit;
const compactINR = (v) => (Math.abs(v) >= 1e7 ? `${v < 0 ? '−' : ''}₹${(Math.abs(v) / 1e7).toFixed(2)} crore` : `${v < 0 ? '−' : ''}₹${(Math.abs(v) / 1e5).toFixed(2)} lakh`);
const withLoan = (fn, fallback = 'No loan') => (p) => {
  const loan = loanOf(p);
  return loan.active ? fn(loan, p) : fallback;
};

const COMPARE_ROWS = [
  { label: 'Location', render: (p) => `${p.location.lat.toFixed(4)}, ${p.location.lng.toFixed(4)}` },
  { label: 'Carpet area', render: (p) => `${p.financials.area.toLocaleString('en-IN')} sq. ft.` },
  { label: 'Purchase price (adjusted)', render: (p) => formatINR(effectivePrice(p)) },
  { label: 'Total initial capital', render: (p) => formatINR(effectivePrice(p) + p.financials.setupCost) },
  { label: 'Monthly rent', render: (p) => formatINR(p.financials.rent) },
  { label: 'Price per sq ft', render: (p) => formatINR(effectivePrice(p) / p.financials.area) },
  { label: 'Vacancy · escalation', render: (p) => `${p.financials.vacancy}% · ${p.financials.escalation}%` },
  { label: 'Gross yield', render: (p) => formatPct(p.grossYield) },
  { label: 'Net yield', value: (p) => p.netYield, best: 'max', render: (p) => formatPct(p.netYield) },
  { label: 'Payback period', value: (p) => p.paybackPeriod, best: 'min', render: (p) => formatYears(p.paybackPeriod) },
  { label: 'Location score', value: (p) => p.locationScore, best: 'max', render: (p) => formatScore(p.locationScore) },
  { label: 'Circle category', render: (p) => (p.area?.category ? `${p.area.category}${p.area.locality ? ` · ${p.area.locality}` : ''}` : '—') },
  { label: 'Market rate', render: (p) => (p.financials.marketRate > 0 ? `${formatINR(p.financials.marketRate)} / sq ft` : 'Not entered') },
  { label: 'Price vs market rate', value: (p) => premium(p, p.financials.marketRate), best: 'min', render: (p) => signedPct(premium(p, p.financials.marketRate)) },
  { label: 'Price vs circle rate', render: (p) => signedPct(premium(p, circleOf(p))) },
  { label: 'Loan · tenure', render: withLoan((l, p) => `${l.ltv}% · ${l.tenure} yrs at ${p.financials.loanRate}%`, 'All cash') },
  { label: 'Monthly EMI', render: withLoan((l) => formatINR(l.emi), '₹0') },
  { label: 'Cash-on-cash return', value: (p) => loanOf(p).cashOnCash, best: 'max', render: (p) => formatPct(loanOf(p).cashOnCash) },
  { label: 'DSCR', value: (p) => loanOf(p).dscr ?? NaN, best: 'max', render: withLoan((l) => `${l.dscr.toFixed(2)}×`) },
  { label: 'Growth · sell after', render: (p) => { const x = exitOf(p); return `${x.appreciation}% a year · ${x.exitYear} yrs`; } },
  { label: 'Sale value', render: (p) => compactINR(exitOf(p).saleValue) },
  { label: 'Total profit', value: (p) => exitOf(p).totalProfit, best: 'max', render: (p) => compactINR(exitOf(p).totalProfit) },
  { label: 'IRR on your cash', value: (p) => exitOf(p).irr ?? NaN, best: 'max', render: (p) => formatPct(exitOf(p).irr ?? NaN) },
  { label: 'Money multiple', value: (p) => exitOf(p).equityMultiple, best: 'max', render: (p) => `${exitOf(p).equityMultiple.toFixed(2)}×` },
  {
    label: 'Roads · transit · banks · retail',
    render: (p) => {
      const c = p.landmarkCounts;
      return c ? `${c.highways} · ${c.transit} · ${c.banking} · ${c.retail}` : '—';
    },
  },
];

function bestIndexes(properties, row) {
  if (!row.best || properties.length < 2) return new Set();
  const values = properties.map((p) => row.value(p));
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return new Set();
  const target = row.best === 'max' ? Math.max(...finite) : Math.min(...finite);
  return new Set(values.flatMap((v, i) => (v === target ? [i] : [])));
}

export function initSavedProperties({ getSnapshot, onLoad }) {
  const els = {
    list: document.getElementById('saved-list'),
    badge: document.getElementById('storage-badge'),
    saveBtn: document.getElementById('save-property'),
    saveStatus: document.getElementById('save-status'),
    compareBtn: document.getElementById('compare-btn'),
    dialog: document.getElementById('compare-dialog'),
    table: document.getElementById('compare-table'),
    csvBtn: document.getElementById('compare-csv'),
  };

  let properties = [];
  const selected = new Set();

  const setStorage = (mode) => {
    const [label, tone] = STORAGE_LABELS[mode] || STORAGE_LABELS.offline;
    els.badge.textContent = label;
    els.badge.className = `status ${tone}`;
  };

  const flash = (message, tone = '') => {
    els.saveStatus.textContent = message;
    els.saveStatus.className = `save-status ${tone}`.trim();
  };

  function renderList() {
    for (const id of selected) if (!properties.some((p) => p.id === id)) selected.delete(id);

    if (!properties.length) {
      els.list.innerHTML = '<li class="saved-empty">No saved properties yet. Pin a site, shape the deal, then choose <strong>Save property</strong>.</li>';
    } else {
      const full = selected.size >= MAX_COMPARE;
      els.list.innerHTML = properties
        .map((p) => {
          const checked = selected.has(p.id);
          return `
          <li class="saved-item${checked ? ' selected' : ''}" data-id="${escapeHTML(p.id)}">
            <input type="checkbox" aria-label="Select ${escapeHTML(displayName(p.propertyName))} for comparison"
              ${checked ? 'checked' : ''} ${!checked && full ? 'disabled' : ''} />
            <div class="saved-main">
              <div class="saved-name">${escapeHTML(displayName(p.propertyName))}${p.pendingSync ? '<span class="tag">Not synced</span>' : ''}</div>
              <div class="saved-sub">${p.location.lat.toFixed(4)}° N, ${p.location.lng.toFixed(4)}° E · saved ${new Date(p.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</div>
            </div>
            <div class="saved-stats">
              <div class="saved-stat"><span>Net yield</span><strong>${formatPct(p.netYield)}</strong></div>
              <div class="saved-stat"><span>Payback</span><strong>${formatYears(p.paybackPeriod)}</strong></div>
              <div class="saved-stat"><span>Score</span><strong>${Number.isFinite(p.locationScore) ? Math.round(p.locationScore) : '—'}</strong></div>
            </div>
            <div class="saved-actions">
              <button type="button" class="btn btn-quiet btn-sm" data-action="load">Load</button>
              <button type="button" class="btn btn-quiet btn-sm danger" data-action="delete" aria-label="Delete ${escapeHTML(displayName(p.propertyName))}">Delete</button>
            </div>
          </li>`;
        })
        .join('');
    }

    els.compareBtn.textContent = selected.size ? `Compare ${selected.size} of ${MAX_COMPARE}` : 'Compare';
    els.compareBtn.disabled = selected.size < 2;
  }

  function renderComparison() {
    const chosen = properties.filter((p) => selected.has(p.id));
    const head = chosen.map((p) => `<th scope="col">${escapeHTML(displayName(p.propertyName))}</th>`).join('');
    const body = COMPARE_ROWS.map((row) => {
      const best = bestIndexes(chosen, row);
      const cells = chosen
        .map((p, i) => `<td class="${best.has(i) ? 'best' : ''}">${escapeHTML(row.render(p))}${best.has(i) ? '<span class="star" role="img" aria-label="best in row"></span>' : ''}</td>`)
        .join('');
      return `<tr class="${row.best ? 'key-row' : ''}"><th scope="row">${row.label}</th>${cells}</tr>`;
    }).join('');
    els.table.innerHTML = `<thead><tr><th scope="col">Metric</th>${head}</tr></thead><tbody>${body}</tbody>`;
    const title = document.getElementById('compare-title');
    if (title) title.textContent = `${chosen.length} properties, side by side`;
  }

  els.list.addEventListener('change', (e) => {
    if (e.target.type !== 'checkbox') return;
    const id = e.target.closest('.saved-item').dataset.id;
    if (e.target.checked && selected.size < MAX_COMPARE) selected.add(id);
    else selected.delete(id);
    renderList();
  });

  els.list.addEventListener('click', async (e) => {
    const button = e.target.closest('button[data-action]');
    if (!button) return;
    const property = properties.find((p) => p.id === button.closest('.saved-item').dataset.id);
    if (!property) return;

    if (button.dataset.action === 'load') {
      onLoad(property);
      flash(`Loaded “${displayName(property.propertyName)}”.`);
      return;
    }

    if (!window.confirm(`Delete “${displayName(property.propertyName)}”? This cannot be undone.`)) return;
    button.disabled = true;
    try {
      await deleteProperty(property);
      properties = properties.filter((p) => p.id !== property.id);
      renderList();
      flash(`Deleted “${displayName(property.propertyName)}”.`);
    } catch (err) {
      button.disabled = false;
      flash(`Delete failed: ${err.message}`, 'bad');
    }
  });

  els.saveBtn.addEventListener('click', async () => {
    const snapshot = getSnapshot();
    if (snapshot.error) {
      flash(snapshot.error, 'bad');
      return;
    }
    els.saveBtn.disabled = true;
    try {
      const { storage, property } = await saveProperty(snapshot.payload);
      properties = [property, ...properties.filter((p) => p.id !== property.id)];
      setStorage(storage);
      renderList();
      flash(storage === 'offline' ? 'Saved in this browser; will sync when the server is reachable.' : `Saved “${displayName(property.propertyName)}”.`, 'good');
    } catch (err) {
      flash(`Save failed: ${err.message}`, 'bad');
    } finally {
      els.saveBtn.disabled = false;
    }
  });

  els.compareBtn.addEventListener('click', () => {
    renderComparison();
    els.dialog.showModal();
  });

  els.csvBtn.addEventListener('click', () => {
    const chosen = properties.filter((p) => selected.has(p.id));
    const cell = (v) => {
      const text = String(v ?? '').replace(/\u2212/g, '-');
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const lines = [
      ['Metric', ...chosen.map((p) => displayName(p.propertyName))],
      ...COMPARE_ROWS.map((row) => {
        const best = bestIndexes(chosen, row);
        return [row.label, ...chosen.map((p, i) => `${row.render(p)}${best.has(i) ? ' (best)' : ''}`)];
      }),
      [],
      ['Exported', new Date().toLocaleString('en-IN')],
      ['Note', 'Indicative analysis only, not investment advice. (best) marks the strongest value in each highlighted row.'],
    ];
    const csv = '\ufeff' + lines.map((line) => line.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = Object.assign(document.createElement('a'), {
      href: url,
      download: `property-comparison-${new Date().toISOString().slice(0, 10)}.csv`,
    });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  els.dialog.addEventListener('click', (e) => {
    if (e.target === els.dialog || e.target.closest('[data-close]')) els.dialog.close();
  });

  (async () => {
    const result = await loadProperties();
    properties = result.properties;
    setStorage(result.storage);
    renderList();
  })();

  renderList();
}
