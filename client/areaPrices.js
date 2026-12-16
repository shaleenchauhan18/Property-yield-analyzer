import { formatINR } from './calculator.js';
import { escapeHTML } from './utils.js';

const SQFT_PER_SQM = 10.7639;
const ACRE_LAKH = 1e5;

export const CIRCLE_SOURCE = 'Delhi Revenue Department circle rates, notified 2014';

export const CATEGORY_RATES = {
  A: { land: 774000, construction: 21960 },
  B: { land: 245520, construction: 17400 },
  C: { land: 159840, construction: 13920 },
  D: { land: 127680, construction: 11160 },
  E: { land: 70080, construction: 9360 },
  F: { land: 56640, construction: 8220 },
  G: { land: 46200, construction: 6960 },
  H: { land: 23280, construction: 3480 },
};

export const LAND_USE_FACTOR = { residential: 1, industrial: 2, commercial: 3 };

const AGRICULTURAL_NOTIFIED_PER_ACRE = 53 * ACRE_LAKH;

const AGRICULTURAL_PROPOSED_PER_ACRE = {
  'South Delhi': 5e7,
  'New Delhi': 5e7,
  'North Delhi': 3e7,
  'West Delhi': 3e7,
  'North West Delhi': 3e7,
  'South West Delhi': 3e7,
  'Central Delhi': 2.5e7,
  'South East Delhi': 2.5e7,
  'East Delhi': 2.25e7,
  Shahdara: 2.25e7,
};

const COLONIES = {
  A: ['Friends Colony', 'New Friends Colony', 'Golf Links', 'Kalindi Colony', 'Lodhi Road', 'Maharani Bagh', 'Shanti Niketan',
    'Panchshila Park', 'Nehru Place', 'Rajendra Place', 'Sunder Nagar', 'Vasant Vihar', 'Anand Niketan', 'Basant Lok', 'Bhikaji Cama Place'],
  B: ['Anand Lok', 'Andrews Ganj', 'Sarvapriya Vihar', 'Defence Colony', 'Greater Kailash', 'Green Park', 'Gulmohar Park', 'Hauz Khas',
    'Hamdard Nagar', 'Neeti Bagh', 'Munirka Vihar', 'Nehru Enclave', 'Panchsheel Park', 'Safdarjung Enclave', 'Pamposh Enclave',
    'Nizamuddin East', 'Maurice Nagar'],
  C: ['Civil Lines', 'Alaknanda', 'Chittaranjan Park', 'Jhandewalan', 'East of Kailash', 'Lajpat Nagar', 'Malviya Nagar', 'Masjid Moth',
    'East Patel Nagar', 'Kailash Hills', 'Kalkaji', 'Punjabi Bagh', 'Som Vihar', 'Munirka', 'Nizamuddin West', 'Vasant Kunj',
    'Panchsheel Extension'],
  D: ['Jasola Vihar', 'Kirti Nagar', 'Karol Bagh', 'Anand Vihar', 'Daryaganj', 'Rajinder Nagar', 'Rajouri Garden', 'Dwarka', 'Gagan Vihar',
    'Indraprastha Extension', 'East End Apartments', 'Hudson Lines', 'Jangpura Extension', 'Janakpuri'],
  E: ['Gagan Vihar Extension', 'Mahavir Nagar', 'Moti Nagar', 'Paharganj', 'Pandav Nagar', 'Rohini', 'Hauz Qazi', 'Jama Masjid',
    'Khirki Extension', 'Madhuban Enclave', 'Sarai Rohilla', 'Kashmere Gate'],
  F: ['Majnu ka Tila', 'Nand Nagri', 'Mukherjee Park Extension', 'Uttam Nagar', 'Dilshad Colony', 'Dilshad Garden', 'Ambedkar Colony',
    'Ganesh Nagar', 'Govindpuri', 'Anand Parbat', 'Zakir Nagar', 'Hari Nagar', 'Arjun Nagar', 'Daya Basti', 'Madhu Vihar'],
  G: ['Dakshinpuri', 'Dashrathpuri', 'Vivek Vihar', 'Tagore Garden', 'Jahangirpuri', 'Ambedkar Nagar', 'Hari Nagar Extension'],
  H: ['Sultanpur Majra'],
};

const normalise = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');

const COLONY_INDEX = Object.entries(COLONIES)
  .flatMap(([category, names]) => names.map((name) => ({ category, name, key: normalise(name) })))
  .sort((a, b) => b.key.length - a.key.length);

function matchColony(candidates) {
  for (const raw of candidates) {
    const key = normalise(raw);
    if (key.length < 4) continue;
    const hit = COLONY_INDEX.find((c) => key === c.key || key.startsWith(c.key) || c.key.startsWith(key));
    if (hit) return { ...hit, matchedFrom: raw };
  }
  return null;
}

const perSqFt = (perSqM) => perSqM / SQFT_PER_SQM;

export function circleRates(category) {
  const rate = CATEGORY_RATES[category];
  if (!rate) return null;
  return {
    residential: perSqFt(rate.land * LAND_USE_FACTOR.residential),
    commercial: perSqFt(rate.land * LAND_USE_FACTOR.commercial),
    construction: perSqFt(rate.construction),
  };
}

export async function lookupLocality(lat, lng, signal) {
  const params = new URLSearchParams({ format: 'jsonv2', lat, lon: lng, zoom: 16, addressdetails: 1 });
  const res = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Reverse geocoding failed (${res.status})`);
  const { address = {} } = await res.json();
  const candidates = [address.neighbourhood, address.residential, address.quarter, address.suburb, address.city_district].filter(Boolean);
  const match = matchColony(candidates);
  return {
    inDelhi: address.state === 'Delhi' || address.state === 'National Capital Territory of Delhi',
    locality: match?.name || address.suburb || address.neighbourhood || address.city_district || address.city || address.state || 'Unknown area',
    district: address.state_district || null,
    state: address.state || null,
    detectedCategory: match?.category || null,
  };
}

export function agriculturalRates(district) {
  return {
    notified: AGRICULTURAL_NOTIFIED_PER_ACRE,
    proposed: AGRICULTURAL_PROPOSED_PER_ACRE[district] ?? null,
  };
}

export function inWordsINR(value) {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e7) return `₹${(value / 1e7).toFixed(2)} crore`;
  if (value >= 1e5) return `₹${(value / 1e5).toFixed(2)} lakh`;
  return formatINR(value);
}

export function compareToBenchmarks(pricePerSqFt, { circleCommercial, market }) {
  const diff = (base) => (base > 0 && pricePerSqFt > 0 ? ((pricePerSqFt - base) / base) * 100 : null);
  return { vsCircle: diff(circleCommercial), vsMarket: diff(market) };
}

export const describeLocality = (area) =>
  area ? `${escapeHTML(area.locality)}${area.district ? ` · ${escapeHTML(area.district)}` : ''}` : '';
