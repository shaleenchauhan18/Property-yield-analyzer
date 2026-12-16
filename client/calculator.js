export const PROJECTION_YEARS = 10;

const NUMERIC_FIELDS = [
  'area', 'price', 'setupCost', 'rent', 'expenses', 'loanRate', 'ltv', 'tenure', 'marketRate', 'appreciation', 'exitYear', 'sellingCost', 'vacancy', 'escalation', 'priceAdj',
];

export const EXIT_DEFAULTS = { appreciation: 5, exitYear: 10, sellingCost: 2 };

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

export function monthlyInstalment(principal, annualRate, years) {
  const n = Math.round(years * 12);
  if (!(principal > 0) || !(n > 0)) return 0;
  const r = annualRate / 1200;
  if (r === 0) return principal / n;
  const growth = (1 + r) ** n;
  return (principal * r * growth) / (growth - 1);
}

export function irr(flows) {
  const npv = (rate) => flows.reduce((sum, flow, t) => sum + flow / (1 + rate) ** t, 0);
  let lo = -0.99;
  let hi = 10;
  let fLo = npv(lo);
  if (!Number.isFinite(fLo) || fLo * npv(hi) > 0) return null;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-6 || hi - lo < 1e-9) return mid * 100;
    if (fLo * fMid < 0) hi = mid;
    else {
      lo = mid;
      fLo = fMid;
    }
  }
  return ((lo + hi) / 2) * 100;
}

function computeExit(inputs, { price, totalCapital, projection, equity }) {
  const pick = (key) => (Number.isFinite(inputs[key]) ? inputs[key] : EXIT_DEFAULTS[key]);
  const exitYear = Math.min(PROJECTION_YEARS, Math.max(1, Math.round(pick('exitYear') || EXIT_DEFAULTS.exitYear)));
  const growth = pick('appreciation') / 100;
  const sellingRate = Math.min(pick('sellingCost'), 100) / 100;
  const marketBased = inputs.marketRate > 0 && inputs.area > 0;
  const baseValue = marketBased ? inputs.marketRate * inputs.area : price;

  const saleValue = baseValue * (1 + growth) ** exitYear;
  const sellingCosts = saleValue * sellingRate;
  const held = projection.slice(0, exitYear);
  const loanPayoff = held[held.length - 1].loanBalance;
  const netSaleProceeds = saleValue - sellingCosts - loanPayoff;
  const rentCash = held.reduce((sum, row) => sum + row.leveredCashFlow, 0);
  const unleveredRent = held.reduce((sum, row) => sum + row.netCashFlow, 0);

  const equityFlows = [-equity, ...held.map((row) => row.leveredCashFlow)];
  equityFlows[exitYear] += netSaleProceeds;
  const assetFlows = [-totalCapital, ...held.map((row) => row.netCashFlow)];
  assetFlows[exitYear] += saleValue - sellingCosts;

  const totalProfit = equityFlows.reduce((sum, flow) => sum + flow, 0);
  return {
    exitYear,
    appreciation: growth * 100,
    sellingCostPct: sellingRate * 100,
    marketBased,
    baseValue,
    saleValue,
    sellingCosts,
    loanPayoff,
    netSaleProceeds,
    rentCash,
    capitalGain: saleValue - sellingCosts - totalCapital,
    totalProfit,
    equityMultiple: equity > 0 ? (totalProfit + equity) / equity : NaN,
    irr: equity > 0 ? irr(equityFlows) : null,
    unleveredIrr: totalCapital > 0 ? irr(assetFlows) : null,
    unleveredProfit: unleveredRent + saleValue - sellingCosts - totalCapital,
  };
}

function balanceAfter(principal, annualRate, emi, months) {
  if (!(principal > 0) || emi === 0) return 0;
  const r = annualRate / 1200;
  const balance = r === 0 ? principal - emi * months : principal * (1 + r) ** months - (emi * ((1 + r) ** months - 1)) / r;
  return Math.max(balance, 0);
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

  const ltv = Math.min(inputs.ltv ?? 0, 100);
  const tenure = inputs.tenure ?? 0;
  const loanAmount = tenure > 0 ? price * (ltv / 100) : 0;
  const emi = monthlyInstalment(loanAmount, inputs.loanRate, tenure);
  const loanMonths = Math.round(tenure * 12);
  const equity = totalCapital - loanAmount;

  const projection = [];
  let cumulative = 0;
  let leveredCumulative = 0;
  for (let year = 1; year <= PROJECTION_YEARS; year += 1) {
    const grossRent = annualRent * (1 + escalationRate) ** (year - 1);
    const loss = grossRent * vacancyRate;
    const netCashFlow = grossRent - loss - annualExpenses;
    cumulative += netCashFlow;

    const startMonth = (year - 1) * 12;
    const paidMonths = Math.max(0, Math.min(12, loanMonths - startMonth));
    const debtService = emi * paidMonths;
    const openingBalance = balanceAfter(loanAmount, inputs.loanRate, emi, Math.min(startMonth, loanMonths));
    const loanBalance = balanceAfter(loanAmount, inputs.loanRate, emi, Math.min(startMonth + 12, loanMonths));
    const principalPaid = openingBalance - loanBalance;
    const leveredCashFlow = netCashFlow - debtService;
    leveredCumulative += leveredCashFlow;

    projection.push({
      year,
      grossRent,
      vacancyLoss: loss,
      expenses: annualExpenses,
      netCashFlow,
      cumulative,
      debtService,
      interest: debtService - principalPaid,
      principal: principalPaid,
      loanBalance,
      leveredCashFlow,
      leveredCumulative,
    });
  }

  const annualDebtService = emi * Math.min(12, loanMonths);
  const cashAfterDebt = netAnnualCashFlow - annualDebtService;
  const loan = {
    active: loanAmount > 0,
    ltv,
    tenure,
    amount: loanAmount,
    emi,
    annualDebtService,
    equity,
    cashAfterDebt,
    monthlyAfterDebt: cashAfterDebt / 12,
    cashOnCash: safeDiv(cashAfterDebt, equity) * 100,
    dscr: annualDebtService > 0 ? netAnnualCashFlow / annualDebtService : null,
    totalInterest: emi * loanMonths - loanAmount,
    balanceAtHorizon: projection[projection.length - 1].loanBalance,
    equityBreakEvenYear: findBreakEven(projection, equity, 'leveredCashFlow', 'leveredCumulative'),
    tenYearCashFlow: leveredCumulative,
  };

  const exit = computeExit(inputs, { price, totalCapital, projection, equity });

  return {
    exit,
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
    loan,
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
  if (result.loan?.active && result.loan.dscr < 1) return { label: 'EMI exceeds rent income', tone: 'bad' };
  if (result.yieldSpread >= 0) return { label: 'Positive leverage', tone: 'good' };
  if (result.netYield >= 3.5) return { label: 'Yield below loan cost', tone: 'warn' };
  return { label: 'Weak yield', tone: 'bad' };
}

export function dscrTone(dscr) {
  if (dscr == null) return '';
  if (dscr >= 1.25) return 'good';
  return dscr >= 1 ? 'warn' : 'bad';
}

function findBreakEven(projection, capital, flowKey = 'netCashFlow', cumulativeKey = 'cumulative') {
  if (capital <= 0) return 0;
  let previous = 0;
  for (const row of projection) {
    const flow = row[flowKey];
    const total = row[cumulativeKey];
    if (total >= capital) {
      const fraction = flow > 0 ? (capital - previous) / flow : 1;
      return row.year - 1 + fraction;
    }
    previous = total;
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
