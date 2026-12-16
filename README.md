# Commercial Lease & Property Yield Analyzer

A full-stack web app that helps business owners and investors judge a commercial property in one place. It scores how accessible a site is, using live OpenStreetMap data, and models the rental yield, payback and 10-year cash flow of the deal, with sliders to stress-test the assumptions.

![Dashboard overview](docs/screenshots/dashboard.png)
<!-- Screenshot placeholder: add docs/screenshots/dashboard.png -->

---

## Contents

- [The problem](#the-problem)
- [Features](#features)
- [Tech stack](#tech-stack)
- [System architecture](#system-architecture)
- [Geospatial engine and Overpass caching](#geospatial-engine-and-overpass-caching)
- [Financial model and formulas](#financial-model-and-formulas)
- [Persistence and offline fallback](#persistence-and-offline-fallback)
- [API reference](#api-reference)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Project structure](#project-structure)
- [Screenshots](#screenshots)
- [Limitations and roadmap](#limitations-and-roadmap)

---

## The problem

Before buying or leasing a commercial unit, such as a shop, showroom or office, an investor usually needs answers to two separate questions:

1. **Is the location any good?** Footfall and accessibility drive rent and vacancy. This usually means walking the area or relying on a broker's opinion.
2. **Does the deal pay?** Gross yield is quoted everywhere, but vacancy, maintenance, property tax and set-up costs eat into returns, and few people model how rent escalation changes the payback.

The two answers usually live in different tools: a map in one tab and a spreadsheet in another. This app combines them. You drop a pin, get an objective accessibility score from open map data, model the deal in Indian rupees (lakh/crore formatting), stress-test it, save it, compare it with other sites, and export a one-page investment brief.

## Features

| Area | What it does |
|---|---|
| **Interactive map** | Leaflet map centred on New Delhi, with place search (Nominatim), click-to-drop-pin and a 1 km analysis radius. |
| **Location Accessibility Score** | A weighted 0–100 score from nearby major roads, metro/rail stations, banks/ATMs and retail/food outlets, with a per-factor breakdown and raw counts. |
| **Yield calculator** | Live gross and net yield, payback period, price and rent per sq. ft., spread against the loan rate, and a deal verdict. |
| **Stress testing** | Sliders for vacancy (0–25%), annual rent escalation (0–15%) and purchase price (−20% to +20%). Every figure updates instantly. |
| **Charts** | A 10-year cumulative cash flow vs capital invested chart with the break-even year marked, and a doughnut of monthly rent allocation. |
| **Saved properties** | Save, reload and delete properties. MongoDB is used when configured; otherwise in-memory storage mirrored to the browser's `localStorage`. |
| **Comparison** | Compare up to 3 saved properties side by side. The best net yield, shortest payback and highest location score are highlighted. |
| **Investment brief** | A print-optimised one-page A4 summary that saves to PDF through the browser's print dialog. See the [sample brief](docs/sample-investment-brief.pdf). |

## Tech stack

- **Frontend:** vanilla HTML5, CSS3 (responsive two-column grid, `@media print`), vanilla JavaScript ES modules, [Leaflet.js](https://leafletjs.com/) 1.9 and [Chart.js](https://www.chartjs.org/) 4 from CDNs. There is no build step.
- **Backend:** Node.js 18+ (native `fetch`), Express 5, Mongoose 9, `dotenv`, `cors`.
- **Data sources:** the [OpenStreetMap Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) for proximity counts and [Nominatim](https://nominatim.org/) for place search. Both are free and need no API key.

## System architecture

```mermaid
flowchart LR
    subgraph Browser["Browser (vanilla JS)"]
        Map["app.js<br/>Leaflet map, search, pin"]
        Calc["calculator.js<br/>yield model and sliders"]
        Charts["charts.js<br/>Chart.js"]
        Saved["properties.js<br/>saved list and compare"]
        Brief["brief.js<br/>print brief"]
        Store["storage.js<br/>API client and localStorage sync"]
        LS[("localStorage")]
    end

    subgraph Server["Node.js / Express"]
        Static["Static file server<br/>/client"]
        Analyze["POST /api/analyze/location"]
        Props["/api/properties<br/>GET, POST, DELETE"]
        Cache[("TTL cache<br/>in memory")]
        Repo{"propertyStore<br/>Mongo or memory"}
    end

    Nominatim["Nominatim<br/>geocoding"]
    Overpass["Overpass API<br/>4 public mirrors"]
    Mongo[("MongoDB<br/>optional")]

    Map -- search --> Nominatim
    Map -- "lat, lng" --> Analyze
    Analyze <--> Cache
    Analyze -- "on cache miss" --> Overpass
    Calc --> Charts
    Calc --> Brief
    Saved --> Store
    Store <--> LS
    Store --> Props
    Props --> Repo
    Repo -- "MONGO_URI set and connected" --> Mongo
```

**Request flow for a pin drop:**

1. The user clicks the map. `app.js` places a marker, draws the 1 km radius and sends `POST /api/analyze/location { lat, lng }`. Any earlier in-flight request is cancelled with an `AbortController`.
2. The server rounds the coordinates to 3 decimals and checks the TTL cache.
3. On a cache miss it sends a single Overpass query that returns four counts, scores them and caches the result.
4. The client renders the score ring and factor bars. The finance panel runs on its own, so the calculator works even if the map data is unavailable.

## Geospatial engine and Overpass caching

### The query

Each analysis makes **one** Overpass request with four `out count` statements. Overpass returns only counts, not geometry, which keeps responses tiny:

```text
[out:json][timeout:25];
way["highway"~"^(motorway|trunk|primary)(_link)?$"](around:1000,LAT,LNG);out count;
nwr["railway"~"^(station|halt)$"](around:1000,LAT,LNG);out count;
nwr["amenity"~"^(bank|atm)$"](around:1000,LAT,LNG);out count;
(nwr["shop"](around:1000,LAT,LNG);nwr["amenity"~"^(restaurant|cafe)$"](around:1000,LAT,LNG););out count;
```

> **Note:** `motorway` is included alongside `trunk|primary` because India's national highways (such as NH48 through Delhi) are mostly tagged `highway=motorway` in OpenStreetMap. Without it, sites right next to them scored 0 for road access.

### Scoring

Each factor scores linearly up to a **saturation** count, beyond which more landmarks add nothing. A count of zero scores zero cleanly, so no division can produce `NaN`.

| Factor | Weight | Full marks at |
|---|---:|---:|
| Metro / rail stations | 30 | 2 stations |
| Retail and food outlets | 30 | 60 outlets |
| Major roads (motorway / trunk / primary) | 25 | 10 road segments |
| Banks / ATMs | 15 | 8 |

```text
points(f) = weight(f) × min(count(f) / saturation(f), 1)
score     = round(Σ points(f))                 → clamped to 0–100
rating    = Excellent ≥ 80 · Good ≥ 60 · Moderate ≥ 40 · Limited ≥ 20 · Poor
```

### Caching design

Public Overpass servers are shared, rate-limited and sometimes down, so the server protects them and itself in three layers:

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Express
    participant K as TTL cache
    participant O as Overpass mirrors

    C->>S: POST /api/analyze/location {lat, lng}
    S->>K: get("28.632,77.217")
    alt fresh entry
        K-->>S: result
        S-->>C: 200 {..., cached: true}
    else miss or expired
        S->>O: query (preferred mirror first)
        alt success
            O-->>S: 4 counts
            S->>K: set(key, result, TTL)
            S-->>C: 200 {..., cached: false}
        else every mirror failed
            S->>K: getStale(key)
            alt stale entry exists
                S-->>C: 200 {..., stale: true}
            else nothing cached
                S-->>C: 504 {error, detail: reason per mirror}
            end
        end
    end
```

1. **TTL cache** (`server/utils/cache.js`)
   - **Key:** coordinates rounded to **3 decimal places**, about 110 m of latitude. Clicks a few metres apart share one result.
   - **Expiry:** entries expire after `CACHE_TTL_MINUTES` (default 30).
   - **Size:** the cache holds at most 500 entries and evicts the oldest first.
2. **Stale fallback:** expired entries are kept until evicted. If every mirror fails, the last known result is returned with `stale: true`, rather than an error.
3. **Mirror failover with health tracking** (`server/routes/analyze.js`)
   - **Mirrors:** four public endpoints, tried in order of recent health. The mirror that last succeeded goes first, and one that just failed is pushed back for 5 minutes.
   - **Retries:** gateway errors (`429/502/503/504`) and timeouts are retried. Unreachable hosts and broken mirrors are skipped for the rest of that request.
   - **Time limit:** each attempt has a 30 s timeout, and the whole request has a 60 s budget, so a request can't hang.
   - **Errors:** the 504 response lists the exact reason each mirror failed, which makes outages easy to diagnose.

## Financial model and formulas

All calculations run in the browser (`client/calculator.js`) and update on every keystroke or slider move.

**Inputs:** carpet area *A*, purchase price *P*, price adjustment *adj* (slider), registration and fit-out cost *F*, monthly rent *R*, monthly maintenance and property tax *M*, vacancy *v*, annual escalation *g*, loan rate *i*.

```text
Adjusted price            P′  = P × (1 + adj)
Total initial capital     C   = P′ + F

Annual rent               AR  = 12 × R
Effective annual rent     ER  = AR × (1 − v)
Annual expenses           E   = 12 × M
Net annual cash flow      NCF = ER − E

Gross rental yield (%)        = AR / P′ × 100
Net rental yield (%)          = NCF / C × 100
Payback period (years)        = C / NCF              (shown as "Never" if NCF ≤ 0)
Price per sq. ft.             = P′ / A
Rent per sq. ft. per month    = R / A
Spread vs loan rate (pp)      = Net yield − i

10-year projection, for year n = 1 … 10:
  Gross rentₙ                 = AR × (1 + g)^(n−1)
  Net cash flowₙ              = Gross rentₙ × (1 − v) − E
  Cumulativeₙ                 = Σ Net cash flow₁…ₙ

Break-even year               = first n where Cumulativeₙ ≥ C
                                (interpolated within the year for the fractional value)
```

The **simple payback** (`C / NCF`) assumes flat rent. The **break-even year** on the chart and the brief includes escalation, so it is usually earlier. Both are shown on purpose.

**Deal verdict:**

| Condition | Verdict |
|---|---|
| NCF ≤ 0 | Negative cash flow |
| Net yield ≥ loan rate | Positive leverage: borrowing to buy adds to returns |
| Net yield ≥ 3.5% | Yield below loan cost |
| Otherwise | Weak yield |

**Monthly rent allocation (doughnut chart):** gross monthly rent is split into vacancy loss (`R × v`), maintenance and tax (`M`) and net profit (`R × (1 − v) − M`). Each slice has a floor of zero, so a loss-making deal still draws correctly.

## Persistence and offline fallback

The app never needs a database to run:

| Situation | Server storage | Browser |
|---|---|---|
| `MONGO_URI` set and reachable | MongoDB (`Property` model, `2dsphere` index on `location`) | Mirrors the list in `localStorage` |
| `MONGO_URI` unset, or MongoDB unreachable at start-up | In-memory `Map` (lost on restart) | Mirrors the list, and **re-uploads** it after a server restart |
| Server unreachable | — | Saves locally, marked *not synced*, and uploads on the next successful load |

- **Mongoose settings:** Mongoose runs with `bufferCommands: false`, so a dead connection fails fast instead of hanging requests. Each request picks the store from `mongoose.connection.readyState`.
- **Duplicate protection:** every property carries a `clientId` generated in the browser, which makes `POST /api/properties` idempotent. Sending the same save twice, or re-syncing after a restart, never creates duplicates.

**Stored document shape:**

```js
{
  clientId, propertyName,
  location: { type: 'Point', coordinates: [lng, lat] },   // 2dsphere indexed
  financials: { area, price, setupCost, rent, expenses, vacancy, escalation, loanRate, priceAdj },
  locationScore, landmarkCounts: { highways, transit, banking, retail },
  grossYield, netYield, paybackPeriod,
  createdAt, updatedAt
}
```

## API reference

| Method | Endpoint | Body / params | Response |
|---|---|---|---|
| `GET` | `/api/health` | — | `{ status, uptime, database: { configured, connected, lastError } }` |
| `POST` | `/api/analyze/location` | `{ lat, lng }` | `{ score, rating, breakdown[], counts, radiusMeters, cached, stale?, fetchedAt }`. `400` for bad coordinates, `504` if every mirror fails |
| `GET` | `/api/analyze/cache/stats` | — | `{ entries }` |
| `GET` | `/api/properties` | — | `{ storage: 'mongo' \| 'memory', properties[] }` |
| `POST` | `/api/properties` | property object (see above) | `201 { storage, property }`. `200` if the `clientId` already exists, `400 { error, details[] }` if invalid |
| `DELETE` | `/api/properties/:id` | server `id` or `clientId` | `204`, or `404` if not found |

Example:

```bash
curl -X POST http://localhost:3000/api/analyze/location \
  -H "Content-Type: application/json" \
  -d '{"lat":28.6315,"lng":77.2167}'
```

## Getting started

**Prerequisites:** Node.js 18 or newer (for native `fetch`). MongoDB is optional.

```bash
git clone <your-repo-url> property-yield-analyzer
cd property-yield-analyzer
npm install
cp server/.env.example server/.env    # optional: edit PORT / MONGO_URI
npm start
```

Open **http://localhost:3000**.

- `npm run dev` restarts the server automatically when files change (`node --watch`).
- To use MongoDB, set `MONGO_URI` in `server/.env`, for example `mongodb://127.0.0.1:27017/property-yield-analyzer` or a MongoDB Atlas connection string. The *Saved Properties* badge shows **MongoDB** when it's connected.

**Exporting a brief:** set up a deal, then click **Export Investment Brief** → **Print / Save PDF**, and choose *Save as PDF* as the destination. Pressing `Ctrl+P` anywhere in the app also prints the brief instead of the dashboard.

## Configuration

All variables are optional and live in `server/.env`:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `MONGO_URI` | *(unset)* | MongoDB connection string. Unset means in-memory storage |
| `CACHE_TTL_MINUTES` | `30` | How long a location analysis stays fresh |
| `OVERPASS_URLS` | 4 public mirrors | Comma-separated Overpass endpoints, in order of preference |
| `OVERPASS_TIMEOUT_MS` | `30000` | Timeout for a single Overpass attempt |
| `OVERPASS_BUDGET_MS` | `60000` | Total time allowed across all retries and mirrors |

## Project structure

```text
├── client/
│   ├── index.html          Dashboard layout, compare dialog, brief overlay
│   ├── style.css           Responsive layout and @media print styles
│   ├── app.js              Map, search, pin analysis, app state, wiring
│   ├── calculator.js       Yield model, projection, inputs and sliders
│   ├── charts.js           Chart.js cash flow and allocation charts
│   ├── properties.js       Saved list, selection, comparison table
│   ├── storage.js          API client and localStorage sync
│   ├── brief.js            Investment brief renderer and print handling
│   └── utils.js            HTML escaping
├── server/
│   ├── server.js           Express app, static hosting, start-up
│   ├── routes/
│   │   ├── analyze.js      Overpass query, failover, scoring
│   │   └── properties.js   Validation and CRUD routes
│   ├── models/
│   │   └── Property.js     Mongoose schema with 2dsphere index
│   ├── utils/
│   │   ├── cache.js        TTL cache with stale reads
│   │   ├── db.js           MongoDB connection and status
│   │   └── propertyStore.js  Mongo and in-memory repositories
│   └── .env.example
├── docs/
│   ├── sample-investment-brief.pdf
│   └── screenshots/
└── package.json
```

## Screenshots

> Placeholders: capture these and save them to `docs/screenshots/` with the file names below.

| View | File |
|---|---|
| Dashboard with a scored location | ![Dashboard](docs/screenshots/dashboard.png) |
| Location Accessibility breakdown | ![Accessibility score](docs/screenshots/accessibility-score.png) |
| Stress-test sliders and yield summary | ![Yield summary](docs/screenshots/yield-summary.png) |
| 10-year cash flow and rent allocation charts | ![Charts](docs/screenshots/charts.png) |
| Side-by-side property comparison | ![Comparison](docs/screenshots/comparison.png) |
| Investment brief (print preview) | ![Investment brief](docs/screenshots/investment-brief.png) |

## Limitations and roadmap

**Known limitations**

- **Overpass availability:** the public Overpass servers are volunteer-run and can be slow or unavailable. The failover, retries and stale cache soften this, but a brand-new location can still fail during an outage. The calculator keeps working regardless.
- **OSM tagging:** scores reflect how well an area is mapped in OpenStreetMap. Some city-centre arterials are tagged `secondary` and don't count as major roads.
- **Financial scope:** the model leaves out loan amortisation, income tax, GST on rent, depreciation and capital appreciation. The loan rate is used only as a hurdle rate.
- **In-memory storage:** without MongoDB, the server's copy is lost on restart and is rebuilt from each browser's `localStorage`.

**Possible next steps**

- Loan amortisation with LTV and EMI, and cash-on-cash return and IRR
- Escalating maintenance costs and a lease lock-in or rent-free period
- "Find similar sites nearby" using the `2dsphere` index (`$near` queries)
- Isochrone-based reachability (for example, a 10-minute walk) instead of a fixed radius
- Automated tests for the calculator and API routes, and CI

---

*Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. This tool gives an indicative analysis only and is not investment advice.*
