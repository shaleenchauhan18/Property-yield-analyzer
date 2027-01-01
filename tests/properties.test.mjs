import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import propertiesRouter from '../server/routes/properties.js';
import propertyStore from '../server/utils/propertyStore.js';

// The router is mounted on its own app and no database is ever connected, so these tests always use the in-memory store.
const store = propertyStore.getStore();
let server;
let base;

const PROPERTY = {
  clientId: 'test-1',
  propertyName: 'Connaught Place Unit',
  location: { lat: 28.6315, lng: 77.2167 },
  financials: { area: 1200, price: 15_000_000, rent: 90_000 },
  netYield: 5.44,
  paybackPeriod: 18.4,
  locationScore: 100,
  landmarkCounts: { highways: 111, transit: 6, banking: 113, retail: 509 },
};
const property = (changes = {}) => ({ ...PROPERTY, ...changes });

async function call(method, path = '', body) {
  const res = await fetch(base + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function rejects(body, field) {
  const res = await call('POST', '', body);
  assert.equal(res.status, 400);
  assert.ok(res.body.details.some((d) => d.includes(field)), `no error mentions ${field}: ${res.body.details}`);
  assert.equal(store.records.size, 0);
}

before(async () => {
  assert.equal(store.name, 'memory');
  const app = express();
  app.use(express.json());
  app.use('/api/properties', propertiesRouter);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/properties`;
});
after(() => server.close());
beforeEach(() => store.records.clear());

describe('GET /api/properties', () => {
  it('starts empty and lists the newest property first', async () => {
    assert.deepEqual(await call('GET'), { status: 200, body: { storage: 'memory', properties: [] } });
    await call('POST', '', property({ clientId: 'a', propertyName: 'First' }));
    await call('POST', '', property({ clientId: 'b', propertyName: 'Second' }));
    const { body } = await call('GET');
    assert.deepEqual(body.properties.map((p) => p.propertyName), ['Second', 'First']);
  });
});

describe('POST /api/properties', () => {
  it('saves a property and fills in default assumptions', async () => {
    const { status, body } = await call('POST', '', property({ propertyName: '  Karol Bagh  ' }));
    assert.equal(status, 201);
    assert.equal(body.property.propertyName, 'Karol Bagh');
    assert.deepEqual(body.property.location, PROPERTY.location);
    assert.deepEqual(body.property.landmarkCounts, PROPERTY.landmarkCounts);
    assert.equal(body.property.financials.appreciation, 5);
    assert.equal(body.property.financials.exitYear, 10);
    assert.equal(body.property.financials.vacancy, 0);
    assert.ok(body.property.id);
  });

  it('returns the existing property when the same save is sent twice', async () => {
    const first = await call('POST', '', property());
    const second = await call('POST', '', property());
    assert.equal(second.status, 200);
    assert.equal(second.body.property.id, first.body.property.id);
    assert.equal(store.records.size, 1);
  });

  it('accepts a property that has not been scored', async () => {
    const { status, body } = await call('POST', '', property({ locationScore: null, landmarkCounts: null }));
    assert.equal(status, 201);
    assert.equal(body.property.locationScore, null);
    assert.equal(body.property.landmarkCounts, null);
  });

  it('rejects a missing or overlong name', async () => {
    await rejects(property({ propertyName: '   ' }), 'propertyName');
    await rejects(property({ propertyName: 'x'.repeat(121) }), 'propertyName');
  });

  it('rejects missing, blank or impossible coordinates', async () => {
    await rejects(property({ location: undefined }), 'location');
    await rejects(property({ location: { lat: null, lng: null } }), 'location');
    await rejects(property({ location: { lat: '', lng: '' } }), 'location');
    await rejects(property({ location: { lat: 91, lng: 77 } }), 'location');
  });

  it('rejects invalid figures', async () => {
    await rejects(property({ financials: { area: 1200 } }), 'financials.price');
    await rejects(property({ financials: { ...PROPERTY.financials, rent: '90000' } }), 'financials.rent');
    await rejects(property({ financials: { ...PROPERTY.financials, vacancy: 101 } }), 'financials.vacancy');
    await rejects(property({ locationScore: 101 }), 'locationScore');
    await rejects(property({ landmarkCounts: { ...PROPERTY.landmarkCounts, retail: -1 } }), 'landmarkCounts.retail');
  });
});

describe('DELETE /api/properties/:id', () => {
  it('deletes by server id or by client id', async () => {
    const { body } = await call('POST', '', property());
    assert.equal((await call('DELETE', `/${body.property.id}`)).status, 204);
    await call('POST', '', property());
    assert.equal((await call('DELETE', '/test-1')).status, 204);
    assert.equal(store.records.size, 0);
  });

  it('returns 404 for an unknown id and leaves the rest alone', async () => {
    await call('POST', '', property());
    assert.equal((await call('DELETE', '/unknown')).status, 404);
    assert.equal(store.records.size, 1);
  });
});
