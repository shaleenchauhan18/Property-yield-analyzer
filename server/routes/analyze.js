const express = require('express');
const TTLCache = require('../utils/cache');
const { rateLimit } = require('../utils/rateLimit');

const router = express.Router();

const RADIUS_M = 1000;
const OVERPASS_TIMEOUT_MS = Number(process.env.OVERPASS_TIMEOUT_MS) || 30000;
const TOTAL_BUDGET_MS = Number(process.env.OVERPASS_BUDGET_MS) || 60000;
const MAX_ATTEMPTS = 6;
const RETRY_DELAY_MS = 1500;
const ENDPOINT_COOLDOWN_MS = 5 * 60 * 1000;
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const OVERPASS_ENDPOINTS = (process.env.OVERPASS_URLS ||
  [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ].join(','))
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean);

const endpointHealth = new Map(OVERPASS_ENDPOINTS.map((e) => [e, { lastSuccess: 0, lastFailure: 0 }]));

const cache = new TTLCache({
  ttlMs: (Number(process.env.CACHE_TTL_MINUTES) || 30) * 60 * 1000,
});

const FACTORS = [
  { key: 'highways', label: 'Major roads', weight: 25, saturation: 30, maxPoints: 120 },
  { key: 'transit', label: 'Metro & rail stations', weight: 30, saturation: 2, maxPoints: 40 },
  { key: 'banking', label: 'Banks & ATMs', weight: 15, saturation: 8, maxPoints: 120 },
  { key: 'retail', label: 'Retail & food outlets', weight: 30, saturation: 60, maxPoints: 250 },
];

function buildQuery(lat, lng) {
  const around = `(around:${RADIUS_M},${lat},${lng})`;
  const sets = [
    `way["highway"~"^(motorway|trunk|primary|secondary)(_link)?$"]${around};`,
    `nwr["railway"~"^(station|halt)$"]${around};`,
    `nwr["amenity"~"^(bank|atm)$"]${around};`,
    `(nwr["shop"]${around};nwr["amenity"~"^(restaurant|cafe)$"]${around};);`,
  ];
  const body = sets.map((set, i) => `${set}out count;out tags center ${FACTORS[i].maxPoints};`).join('\n');
  return `[out:json][timeout:${Math.ceil(OVERPASS_TIMEOUT_MS / 1000) - 5}];\n${body}`;
}

function endpointOrder() {
  const now = Date.now();
  const rank = (e) => {
    const { lastSuccess, lastFailure } = endpointHealth.get(e);
    if (lastSuccess > lastFailure) return 0;
    if (now - lastFailure > ENDPOINT_COOLDOWN_MS) return 1;
    return lastSuccess ? 2 : 3;
  };
  return [...OVERPASS_ENDPOINTS].sort((a, b) =>
    rank(a) - rank(b) || endpointHealth.get(b).lastSuccess - endpointHealth.get(a).lastSuccess);
}

class OverpassError extends Error {
  constructor(message, retryable) {
    super(message);
    this.retryable = retryable;
  }
}

async function attempt(endpoint, query, timeoutMs) {
  const host = new URL(endpoint).host;
  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'PropertyYieldAnalyzer/1.0',
      },
      body: new URLSearchParams({ data: query }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') throw new OverpassError(`${host}: timed out`, true);
    throw new OverpassError(`${host}: ${err.cause?.code || err.message}`, false);
  }

  if (!res.ok) throw new OverpassError(`${host}: HTTP ${res.status}`, RETRYABLE_STATUS.has(res.status));
  if (!(res.headers.get('content-type') || '').includes('json')) {
    const remark = (await res.text()).match(/Error<\/strong>:\s*([^<]{0,160})/)?.[1]?.trim();
    const isTimeout = /timeout|timed out/i.test(remark || '');
    throw new OverpassError(`${host}: ${remark || 'non-JSON response'}`, isTimeout);
  }
  return res.json();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function queryOverpass(query) {
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const failures = [];
  const dead = new Set();

  for (let n = 0; n < MAX_ATTEMPTS; n += 1) {
    const candidates = endpointOrder().filter((e) => !dead.has(e));
    const remaining = deadline - Date.now();
    if (!candidates.length || remaining < 3000) break;

    const endpoint = candidates[0];
    try {
      const data = await attempt(endpoint, query, Math.min(OVERPASS_TIMEOUT_MS, remaining));
      endpointHealth.get(endpoint).lastSuccess = Date.now();
      return data;
    } catch (err) {
      endpointHealth.get(endpoint).lastFailure = Date.now();
      failures.push(err.message);
      if (!err.retryable) dead.add(endpoint);
      else if (candidates.length === 1 || endpointHealth.get(endpoint).lastSuccess) await sleep(RETRY_DELAY_MS);
    }
  }
  throw new Error(`All Overpass servers failed: ${failures.join('; ')}`);
}

const KIND_TAGS = ['highway', 'railway', 'amenity', 'shop'];

function toPoint(el) {
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const tags = el.tags || {};
  const kindTag = KIND_TAGS.find((t) => tags[t]);
  const kind = kindTag ? `${tags[kindTag]}`.replace(/_/g, ' ') : '';
  const name = tags.name || tags.ref || '';
  return [Number(lat.toFixed(6)), Number(lng.toFixed(6)), name.slice(0, 60), kind.slice(0, 30)];
}

function parseResult(data) {
  const totals = [];
  const points = [];
  for (const el of data?.elements || []) {
    if (el.type === 'count') {
      totals.push(Number.parseInt(el.tags?.total, 10) || 0);
      points.push([]);
    } else if (points.length) {
      const point = toPoint(el);
      if (point) points[points.length - 1].push(point);
    }
  }
  if (totals.length !== FACTORS.length) {
    throw new Error('Unexpected Overpass response shape');
  }
  return {
    counts: Object.fromEntries(FACTORS.map((f, i) => [f.key, totals[i]])),
    points: Object.fromEntries(FACTORS.map((f, i) => [f.key, points[i]])),
  };
}

function scoreLocation(counts) {
  const breakdown = FACTORS.map(({ key, label, weight, saturation }) => {
    const count = Math.max(0, counts[key] || 0);
    const ratio = saturation > 0 ? Math.min(count / saturation, 1) : 0;
    return { key, label, count, weight, points: Math.round(ratio * weight * 10) / 10 };
  });
  const score = Math.round(breakdown.reduce((sum, f) => sum + f.points, 0));
  return { score: Math.min(100, Math.max(0, score)), rating: ratingFor(score), breakdown };
}

function ratingFor(score) {
  if (score >= 80) return 'Excellent';
  if (score >= 60) return 'Good';
  if (score >= 40) return 'Moderate';
  if (score >= 20) return 'Limited';
  return 'Poor';
}

function parseCoordinates(body) {
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);
  const valid =
    Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  return valid ? { lat, lng } : null;
}

router.post('/location', rateLimit({
  windowMs: 10 * 60 * 1000,
  max: Number(process.env.ANALYZE_LIMIT ?? 60),
  message: 'Too many location analyses from your connection.',
}), async (req, res) => {
  const coords = parseCoordinates(req.body);
  if (!coords) {
    return res.status(400).json({ error: 'Body must include numeric lat (-90..90) and lng (-180..180).' });
  }

  const key = TTLCache.keyFor(coords.lat, coords.lng);
  const cached = cache.get(key);
  if (cached) return res.json({ ...cached, cached: true });

  try {
    const { counts, points } = parseResult(await queryOverpass(buildQuery(coords.lat, coords.lng)));
    const result = {
      location: coords,
      cacheKey: key,
      radiusMeters: RADIUS_M,
      counts,
      points,
      ...scoreLocation(counts),
      fetchedAt: new Date().toISOString(),
    };
    cache.set(key, result);
    return res.json({ ...result, cached: false });
  } catch (err) {
    console.error(`[analyze] ${key}: ${err.message}`);
    const stale = cache.getStale(key);
    if (stale) return res.json({ ...stale, cached: true, stale: true });
    return res.status(504).json({
      error: 'None of the public OpenStreetMap (Overpass) servers could be reached from this network. This is an outage on their side or a block on this connection, not a problem with the location. Try again in a few minutes.',
      detail: err.message,
    });
  }
});

router.get('/cache/stats', (_req, res) => res.json({ entries: cache.size }));

module.exports = router;
