export const PROJECTION_YEARS = 10;

const NUMERIC_FIELDS = [
  'area', 'price', 'setupCost', 'rent', 'expenses', 'loanRate', 'vacancy', 'escalation', 'priceAdj',
];

const inrFull = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const inrCompact = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 2,
});

export const formatINR = (value) => (Number.isFinite(value) ? inrFull.format(value) : '—');
export const formatINRCompact = (value) => (Number.isFinite(value) ? inrCompact.format(value) : '—');
export const formatPct = (value, digits = 2) => (Number.isFinite(value) ? `${value.toFixed(digits)}%` : '—');

const toNumber = (raw) => {
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
};

export function readInputs(form) {
  const data = new FormData(form);
  const inputs = { propertyName: String(data.get('propertyName') || '').trim() };
  for (const field of NUMERIC_FIELDS) inputs[field] = Math.max(field === 'priceAdj' ? -100 : 0, toNumber(data.get(field)));
  return inputs;
}

export function computeYield(inputs) {
  const price = inputs.price * (1 + inputs.priceAdj / 100);
  const totalCapital = price + inputs.setupCost;
  const vacancyRate = Math.min(inputs.vacancy, 100) / 100;
  const escalationRate = inputs.escalation / 100;

  const annualRent = inputs.rent * 12;
  const vacancyLoss = annualRent * vacancyRate;
  const effectiveAnnualRent = annualRent - vacancyLoss;
  const annualExpenses = inputs.expenses * 12;
  const netAnnualCashFlow = effectiveAnnualRent - annualExpenses;

  const safeDiv = (a, b) => (b > 0 ? a / b : NaN);

  const grossYield = safeDiv(annualRent, price) * 100;
  const netYield = safeDiv(netAnnualCashFlow, totalCapital) * 100;
  const paybackYears = netAnnualCashFlow > 0 ? totalCapital / netAnnualCashFlow : Infinity;

  const projection = [];
  let cumulative = 0;
  for (let year = 1; year <= PROJECTION_YEARS; year += 1) {
    const grossRent = annualRent * (1 + escalationRate) ** (year - 1);
    const loss = grossRent * vacancyRate;
    const netCashFlow = grossRent - loss - annualExpenses;
    cumulative += netCashFlow;
    projection.push({ year, grossRent, vacancyLoss: loss, expenses: annualExpenses, netCashFlow, cumulative });
  }

  return {
    price,
    totalCapital,
    annualRent,
    vacancyLoss,
    effectiveAnnualRent,
    annualExpenses,
    netAnnualCashFlow,
    grossYield,
    netYield,
    paybackYears,
    yieldSpread: netYield - inputs.loanRate,
    pricePerSqFt: safeDiv(price, inputs.area),
    rentPerSqFt: safeDiv(inputs.rent, inputs.area),
    projection,
    breakEvenYear: findBreakEven(projection, totalCapital),
    tenYearCashFlow: cumulative,
    monthly: {
      gross: inputs.rent,
      vacancyLoss: inputs.rent * vacancyRate,
      expenses: inputs.expenses,
      netProfit: inputs.rent * (1 - vacancyRate) - inputs.expenses,
    },
  };
}

export function dealVerdict(result) {
  if (result.netAnnualCashFlow <= 0) return { label: 'Negative cash flow', tone: 'bad' };
  if (result.yieldSpread >= 0) return { label: 'Positive leverage', tone: 'good' };
  if (result.netYield >= 3.5) return { label: 'Yield below loan cost', tone: 'warn' };
  return { label: 'Weak yield', tone: 'bad' };
}

function findBreakEven(projection, capital) {
  if (capital <= 0) return 0;
  let previous = 0;
  for (const { year, netCashFlow, cumulative } of projection) {
    if (cumulative >= capital) {
      const fraction = netCashFlow > 0 ? (capital - previous) / netCashFlow : 1;
      return year - 1 + fraction;
    }
    previous = cumulative;
  }
  return null;
}

export function initCalculator(form, onChange) {
  const defaults = new Map(
    [...form.elements].filter((el) => el.name).map((el) => [el, el.value]),
  );

  const outputs = {
    vacancy: document.getElementById('vacancy-out'),
    escalation: document.getElementById('escalation-out'),
    priceAdj: document.getElementById('priceAdj-out'),
  };

  const update = () => {
    for (const el of form.elements) {
      if (el.type === 'number') el.classList.toggle('invalid', el.value !== '' && !el.checkValidity());
    }
    const inputs = readInputs(form);
    outputs.vacancy.textContent = `${inputs.vacancy}%`;
    outputs.escalation.textContent = `${inputs.escalation}%`;
    outputs.priceAdj.textContent = `${inputs.priceAdj > 0 ? '+' : ''}${inputs.priceAdj}%`;
    onChange(inputs, computeYield(inputs));
  };

  for (const el of form.elements) el.addEventListener('input', update);
  form.addEventListener('submit', (e) => e.preventDefault());

  const reset = () => {
    for (const [el, value] of defaults) el.value = value;
    update();
  };

  const setValues = (values) => {
    for (const [name, value] of Object.entries(values)) {
      const el = form.elements.namedItem(name);
      if (el && value !== undefined && value !== null) el.value = value;
    }
    update();
  };

  update();
  return { update, reset, setValues };
}
