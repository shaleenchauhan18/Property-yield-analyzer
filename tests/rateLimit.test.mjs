import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { dailyBudget, rateLimit } from '../server/utils/rateLimit.js';

const WINDOW = 10 * 60 * 1000;

// Runs one request through the middleware and records what it did.
function send(limiter, ip = '1.1.1.1') {
  const result = { passed: false, status: 200, headers: {}, body: undefined };
  const res = {
    set(name, value) { result.headers[name] = value; return this; },
    status(code) { result.status = code; return this; },
    json(body) { result.body = body; return this; },
  };
  limiter({ ip }, res, () => { result.passed = true; });
  return result;
}

describe('rateLimit', () => {
  beforeEach(() => mock.timers.enable({ apis: ['Date'], now: 0 }));
  afterEach(() => mock.timers.reset());

  const limit = (max = 2) => rateLimit({ windowMs: WINDOW, max, message: 'Slow down.' });

  it('lets requests through up to the limit and counts them down', () => {
    const limiter = limit();
    const first = send(limiter);
    const second = send(limiter);
    assert.equal(first.passed, true);
    assert.equal(first.headers['RateLimit-Limit'], '2');
    assert.equal(first.headers['RateLimit-Remaining'], '1');
    assert.equal(second.passed, true);
    assert.equal(second.headers['RateLimit-Remaining'], '0');
  });

  it('answers 429 with the time left once the limit is passed', () => {
    const limiter = limit(1);
    send(limiter);
    const blocked = send(limiter);
    assert.equal(blocked.passed, false);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers['Retry-After'], '600');
    assert.equal(blocked.body.error, 'Slow down. Try again in about 10 minutes.');

    mock.timers.tick(WINDOW - 1000);
    assert.equal(send(limiter).body.error, 'Slow down. Try again in about 1 minute.');
  });

  it('counts each address separately', () => {
    const limiter = limit(1);
    send(limiter, '1.1.1.1');
    assert.equal(send(limiter, '2.2.2.2').passed, true);
    assert.equal(send(limiter, '1.1.1.1').status, 429);
  });

  it('starts a new count when the window ends', () => {
    const limiter = limit(1);
    send(limiter);
    mock.timers.tick(WINDOW);
    assert.equal(send(limiter).passed, true);
  });

  it('is switched off when the limit is 0', () => {
    const limiter = limit(0);
    for (let n = 0; n < 100; n += 1) assert.equal(send(limiter).passed, true);
  });
});

describe('dailyBudget', () => {
  beforeEach(() => mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-01T23:59:00Z') }));
  afterEach(() => mock.timers.reset());

  it('refuses once the budget for the day is used up', () => {
    const take = dailyBudget(2);
    assert.deepEqual([take(), take(), take()], [true, true, false]);
  });

  it('refills at midnight UTC', () => {
    const take = dailyBudget(1);
    take();
    assert.equal(take(), false);
    mock.timers.tick(60 * 1000);
    assert.equal(take(), true);
  });

  it('is unlimited when the budget is 0', () => {
    const take = dailyBudget(0);
    for (let n = 0; n < 100; n += 1) assert.equal(take(), true);
  });
});
