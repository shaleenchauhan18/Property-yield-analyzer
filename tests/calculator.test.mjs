import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeYield, dealVerdict, formatINR, formatPct, irr, monthlyInstalment } from '../client/calculator.js';

const DEAL = {
  area: 1000, price: 10_000_000, setupCost: 2_000_000, rent: 100_000, expenses: 10_000,
  vacancy: 10, escalation: 0, priceAdj: 0, loanRate: 9, ltv: 0, tenure: 0, marketRate: 0,
  appreciation: 10, exitYear: 1, sellingCost: 0,
};
const deal = (changes = {}) => computeYield({ ...DEAL, ...changes });
const close = (actual, expected, tolerance = 0.01) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected}, got ${actual}`);

describe('monthlyInstalment', () => {
  it('matches the standard EMI for 1 lakh at 12% over one year', () => close(monthlyInstalment(100_000, 12, 1), 8884.88));
  it('splits the principal evenly at 0% interest', () => assert.equal(monthlyInstalment(120_000, 0, 1), 10_000));
  it('is zero without a loan or a tenure', () => {
    assert.equal(monthlyInstalment(0, 9, 10), 0);
    assert.equal(monthlyInstalment(100_000, 9, 0), 0);
  });
});

describe('irr', () => {
  it('solves one-year and two-year returns of 10%', () => {
    close(irr([-100, 110]), 10, 1e-4);
    close(irr([-100, 0, 121]), 10, 1e-4);
  });
  it('is negative when money is lost', () => close(irr([-100, 90]), -10, 1e-4));
  it('is null when no rate can balance the flows', () => assert.equal(irr([100, 100]), null));
});

describe('computeYield', () => {
  it('computes yields, payback and per sq ft figures', () => {
    const r = deal();
    close(r.grossYield, 12);
    close(r.netAnnualCashFlow, 960_000);
    close(r.netYield, 8);
    close(r.paybackYears, 12.5);
    assert.equal(r.pricePerSqFt, 10_000);
    assert.equal(r.rentPerSqFt, 100);
  });

  it('splits the monthly rent without losing any of it', () => {
    const { gross, vacancyLoss, expenses, netProfit } = deal().monthly;
    close(vacancyLoss + expenses + netProfit, gross);
  });

  it('escalates rent, but not expenses, from the second year', () => {
    const { projection, tenYearCashFlow } = deal({ escalation: 10 });
    assert.equal(projection.length, 10);
    close(projection[0].netCashFlow, 960_000);
    close(projection[1].netCashFlow, 1_068_000);
    close(tenYearCashFlow, projection.reduce((sum, row) => sum + row.netCashFlow, 0));
  });

  it('interpolates the break-even year, or gives null beyond ten years', () => {
    close(deal({ price: 400_000 }).breakEvenYear, 2.5);
    assert.equal(deal().breakEvenYear, null);
  });

  it('applies the purchase price adjustment', () => {
    assert.equal(deal({ priceAdj: -20 }).price, 8_000_000);
    close(deal({ priceAdj: -20 }).netYield, 9.6);
  });

  it('models a loan through to full repayment', () => {
    const { loan, projection } = deal({ ltv: 50, tenure: 10, loanRate: 0 });
    assert.equal(loan.amount, 5_000_000);
    assert.equal(loan.equity, 7_000_000);
    close(loan.annualDebtService, 500_000);
    close(loan.dscr, 1.92);
    close(loan.cashOnCash, 6.571);
    close(projection[4].loanBalance, 2_500_000);
    close(loan.balanceAtHorizon, 0);
  });

  it('stops charging EMIs once a short loan is repaid', () => {
    const { projection, loan } = deal({ ltv: 50, tenure: 3 });
    close(projection.reduce((sum, row) => sum + row.principal, 0), loan.amount, 1);
    assert.ok(projection[2].debtService > 0);
    assert.equal(projection[3].debtService, 0);
  });

  it('values the exit from the price, or the market rate when given', () => {
    const { exit } = deal();
    close(exit.saleValue, 11_000_000);
    close(exit.totalProfit, -40_000);
    close(exit.irr, -0.3333, 0.001);
    close(deal({ marketRate: 12_000 }).exit.saleValue, 13_200_000);
  });

  it('handles a form full of zeros without leaking NaN into the page', () => {
    const r = computeYield(Object.fromEntries(Object.keys(DEAL).map((key) => [key, 0])));
    assert.equal(r.paybackYears, Infinity);
    assert.equal(r.exit.irr, null);
    for (const row of r.projection) for (const value of Object.values(row)) assert.ok(Number.isFinite(value));
    for (const value of Object.values(r.monthly)) assert.ok(Number.isFinite(value));
    for (const value of [r.grossYield, r.netYield, r.loan.cashOnCash]) assert.equal(formatPct(value), '—');
    assert.equal(formatINR(r.pricePerSqFt), '—');
  });
});

describe('dealVerdict', () => {
  it('flags losses, unaffordable loans and healthy deals', () => {
    assert.equal(dealVerdict(deal({ rent: 0 })).label, 'Negative cash flow');
    assert.equal(dealVerdict(deal({ ltv: 90, tenure: 5 })).label, 'EMI exceeds rent income');
    assert.equal(dealVerdict(deal({ loanRate: 7 })).label, 'Positive leverage');
  });
});
