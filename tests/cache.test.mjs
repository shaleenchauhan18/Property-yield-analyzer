import { beforeEach, describe, it, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import TTLCache from '../server/utils/cache.js';

const TTL = 1000;

describe('TTLCache', () => {
  beforeEach(() => mock.timers.enable({ apis: ['Date'], now: 0 }));
  afterEach(() => mock.timers.reset());

  it('returns a value until its time to live has passed', () => {
    const cache = new TTLCache({ ttlMs: TTL });
    cache.set('a', 1);
    mock.timers.tick(TTL);
    assert.equal(cache.get('a'), 1);
    mock.timers.tick(1);
    assert.equal(cache.get('a'), undefined);
  });

  it('still serves an expired value as a stale read', () => {
    const cache = new TTLCache({ ttlMs: TTL });
    cache.set('a', 1);
    mock.timers.tick(TTL + 1);
    assert.equal(cache.getStale('a'), 1);
  });

  it('keeps expired entries for stale reads when other keys are written', () => {
    const cache = new TTLCache({ ttlMs: TTL });
    cache.set('a', 1);
    mock.timers.tick(TTL + 1);
    cache.set('b', 2);
    assert.equal(cache.getStale('a'), 1);
    assert.equal(cache.size, 2);
  });

  it('restarts the time to live when a key is written again', () => {
    const cache = new TTLCache({ ttlMs: TTL });
    cache.set('a', 1);
    mock.timers.tick(TTL);
    cache.set('a', 2);
    mock.timers.tick(TTL);
    assert.equal(cache.get('a'), 2);
  });

  it('evicts the least recently written entry beyond the maximum size', () => {
    const cache = new TTLCache({ ttlMs: TTL, maxEntries: 2 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('a', 3);
    cache.set('c', 4);
    assert.equal(cache.size, 2);
    assert.equal(cache.getStale('b'), undefined);
    assert.equal(cache.get('a'), 3);
    assert.equal(cache.get('c'), 4);
  });

  it('builds one key for coordinates that round to the same spot', () => {
    assert.equal(TTLCache.keyFor(28.61391, 77.20899), '28.614,77.209');
    assert.equal(TTLCache.keyFor('28.6141', '77.2091'), '28.614,77.209');
  });
});
