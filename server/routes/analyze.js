const express = require('express');
const TTLCache = require('../utils/cache');

const router = express.Router();

const RADIUS_M = 1000;
const OVERPASS_TIMEOUT_MS = Number(process.env.OVERPASS_TIMEOUT_MS) || 20000;
const OVERPASS_ENDPOINTS = (process.env.OVERPASS_URLS ||
  'https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter')
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean);

const cache = new TTLCache({
  ttlMs: (Number(process.env.CACHE_TTL_MINUTES) || 30) * 60 * 1000,
});

const FACTORS = [
  { key: 'highways', label: 'Primary / Trunk Roads', weight: 25, saturation: 10 },
  { key: 'transit', label: 'Metro / Rail Stations', weight: 30, saturation: 2 },
  { key: 'banking', label: 'Banks / ATMs', weight: 15, saturation: 8 },
  { key: 'retail', label: 'Retail & Food Outlets', weight: 30, saturation: 60 },
];

function buildQuery(lat, lng) {
  const around = `(around:${RADIUS_M},${lat},${lng})`;
  return `[out:json][timeout:${Math.ceil(OVERPASS_TIMEOUT_MS / 1000)}];
way["highway"~"^(primary|trunk)$"]${around};out count;
nwr["railway"~"^(station|halt)$"]${around};out count;
nwr["amenity"~"^(bank|atm)$"]${around};out count;
(nwr["shop"]${around};nwr["amenity"~"^(restaurant|cafe)$"]${around};);out count;`;
}

async function queryOverpass(query) {
  let lastError;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'PropertyYieldAnalyzer/1.0',
        },
        body: new URLSearchParams({ data: query }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Overpass responded ${res.status} at ${endpoint}`);
      if (!(res.headers.get('content-type') || '').includes('json')) {
        const body = await res.text();
        const remark = body.match(/Error<\/strong>:\s*([^<]{0,160})/)?.[1]?.trim();
        throw new Error(`Overpass returned a non-JSON response at ${endpoint}${remark ? `: ${remark}` : ''}`);
      }
      return await res.json();
    } catch (err) {
      lastError = err.name === 'AbortError' ? new Error(`Overpass timed out at ${endpoint}`) : err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

function parseCounts(data) {
  const totals = (data?.elements || [])
    .filter((el) => el.type === 'count')
    .map((el) => Number.parseInt(el.tags?.total, 10) || 0);
  if (totals.length !== FACTORS.length) {
    throw new Error('Unexpected Overpass response shape');
  }
  return Object.fromEntries(FACTORS.map((f, i) => [f.key, totals[i]]));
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

router.post('/location', async (req, res) => {
  const coords = parseCoordinates(req.body);
  if (!coords) {
    return res.status(400).json({ error: 'Body must include numeric lat (-90..90) and lng (-180..180).' });
  }

  const key = TTLCache.keyFor(coords.lat, coords.lng);
  const cached = cache.get(key);
  if (cached) return res.json({ ...cached, cached: true });

  try {
    const counts = parseCounts(await queryOverpass(buildQuery(coords.lat, coords.lng)));
    const result = {
      location: coords,
      cacheKey: key,
      radiusMeters: RADIUS_M,
      counts,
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
      error: 'Geospatial data is temporarily unavailable (OpenStreetMap Overpass did not respond). Please try again shortly.',
      detail: err.message,
    });
  }
});

router.get('/cache/stats', (_req, res) => res.json({ entries: cache.size }));

module.exports = router;
