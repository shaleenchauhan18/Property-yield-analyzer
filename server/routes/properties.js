const crypto = require('crypto');
const express = require('express');
const { getStore } = require('../utils/propertyStore');

const router = express.Router();

const FINANCIAL_RULES = {
  area: { min: 1, required: true },
  price: { min: 1, required: true },
  setupCost: { min: 0 },
  rent: { min: 0 },
  expenses: { min: 0 },
  vacancy: { min: 0, max: 100 },
  escalation: { min: 0, max: 100 },
  loanRate: { min: 0, max: 100 },
  ltv: { min: 0, max: 100 },
  tenure: { min: 0, max: 50 },
  marketRate: { min: 0 },
  appreciation: { min: -50, max: 100, fallback: 5 },
  exitYear: { min: 0, max: 50, fallback: 10 },
  sellingCost: { min: 0, max: 100, fallback: 2 },
  priceAdj: { min: -100, max: 100 },
};

const LANDMARK_KEYS = ['highways', 'transit', 'banking', 'retail'];
const CIRCLE_CATEGORIES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

const optionalText = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const toCoordinate = (v) => (isNum(v) || (typeof v === 'string' && v.trim()) ? Number(v) : NaN);
const optionalNumber = (v) => (v === null || v === undefined ? null : isNum(v) ? v : NaN);

function validateProperty(body) {
  const errors = [];
  const src = body && typeof body === 'object' ? body : {};

  const propertyName = typeof src.propertyName === 'string' ? src.propertyName.trim() : '';
  if (!propertyName) errors.push('propertyName is required');
  else if (propertyName.length > 120) errors.push('propertyName must be 120 characters or fewer');

  const lat = toCoordinate(src.location?.lat);
  const lng = toCoordinate(src.location?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    errors.push('location.lat (-90..90) and location.lng (-180..180) are required');
  }

  const financials = {};
  for (const [key, rule] of Object.entries(FINANCIAL_RULES)) {
    const raw = src.financials?.[key];
    if (raw === undefined || raw === null) {
      if (rule.required) errors.push(`financials.${key} is required`);
      else financials[key] = rule.fallback ?? 0;
      continue;
    }
    if (!isNum(raw) || raw < rule.min || (rule.max !== undefined && raw > rule.max)) {
      errors.push(`financials.${key} must be a number${rule.max !== undefined ? ` between ${rule.min} and ${rule.max}` : ` >= ${rule.min}`}`);
      continue;
    }
    financials[key] = raw;
  }

  const metrics = {};
  for (const key of ['grossYield', 'netYield', 'paybackPeriod', 'locationScore']) {
    const value = optionalNumber(src[key]);
    if (Number.isNaN(value)) errors.push(`${key} must be a finite number or null`);
    else metrics[key] = value;
  }
  if (metrics.paybackPeriod !== null && metrics.paybackPeriod <= 0) metrics.paybackPeriod = null;
  if (metrics.locationScore !== null && (metrics.locationScore < 0 || metrics.locationScore > 100)) {
    errors.push('locationScore must be between 0 and 100');
  }

  let landmarkCounts = null;
  if (src.landmarkCounts) {
    landmarkCounts = {};
    for (const key of LANDMARK_KEYS) {
      const v = src.landmarkCounts[key];
      if (!Number.isInteger(v) || v < 0) errors.push(`landmarkCounts.${key} must be a non-negative integer`);
      else landmarkCounts[key] = v;
    }
  }

  let area = null;
  if (src.area) {
    const category = src.area.category ?? null;
    if (category !== null && !CIRCLE_CATEGORIES.includes(category)) errors.push('area.category must be one of A to H or null');
    else {
      area = { locality: optionalText(src.area.locality, 120), district: optionalText(src.area.district, 60), category };
    }
  }

  const clientId =
    typeof src.clientId === 'string' && src.clientId && src.clientId.length <= 64 ? src.clientId : crypto.randomUUID();

  return {
    errors,
    value: {
      clientId,
      propertyName,
      location: { type: 'Point', coordinates: [lng, lat] },
      financials,
      landmarkCounts,
      area,
      ...metrics,
    },
  };
}

router.get('/', async (_req, res, next) => {
  try {
    const store = getStore();
    res.json({ storage: store.name, properties: await store.list() });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  const { errors, value } = validateProperty(req.body);
  if (errors.length) return res.status(400).json({ error: 'Invalid property', details: errors });

  try {
    const store = getStore();
    const existing = await store.findByClientId(value.clientId);
    if (existing) return res.status(200).json({ storage: store.name, property: existing });
    const property = await store.create(value);
    return res.status(201).json({ storage: store.name, property });
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const removed = await getStore().remove(req.params.id);
    if (!removed) return res.status(404).json({ error: 'Property not found' });
    return res.status(204).end();
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
