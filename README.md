# Commercial Lease & Property Yield Analyzer

A full-stack web app that helps business owners and investors judge a commercial property in one place. It scores how accessible a site is, using live OpenStreetMap data, benchmarks the price against Delhi's government circle rates, and models the rental yield, loan EMI, 10-year cash flow and total return on sale, with sliders to stress-test every assumption.

**Live demo:** [property-yield-analyzer.onrender.com](https://property-yield-analyzer.onrender.com). It runs on Render's free plan, so the first visit after a quiet spell can take up to a minute while the server wakes up.

![Demo: searching for Connaught Place, scoring the site, stress-testing the deal and switching to the dark theme](docs/demo.gif)

---

## Contents

- [The problem](#the-problem)
- [Features](#features)
- [Tech stack](#tech-stack)
- [System architecture](#system-architecture)
- [Geospatial engine and Overpass caching](#geospatial-engine-and-overpass-caching)
- [Financial model and formulas](#financial-model-and-formulas)
- [AI deal assistant](#ai-deal-assistant)
- [Persistence and offline fallback](#persistence-and-offline-fallback)
- [API reference](#api-reference)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Deploying to Render (free)](#deploying-to-render-free)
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
| **Interactive map** | Leaflet map centred on New Delhi with Esri satellite imagery (or a muted street map), place search (Nominatim), click-to-drop-pin and a 1 km analysis radius. |
| **Location Accessibility Score** | A weighted 0–100 score from nearby major roads, metro/rail stations, banks/ATMs and retail/food outlets, with a per-factor breakdown. Each landmark is plotted on the map as a colour-coded dot with its name on hover. |
| **Area prices** | Reverse-geocodes the pin to a Delhi locality and circle-rate category (A–H) and shows the government minimum value for residential and commercial land per sq. ft. and agricultural land per acre. The user can override the category and enter a market rate seen on listing sites; the app compares the purchase price with both. |
| **Yield calculator** | Live gross and net yield, payback period, price and rent per sq. ft., spread against the loan rate, and a deal verdict. |
| **Loan and EMI** | Loan amount (% of price) and tenure drive the monthly EMI, cash after EMI, cash-on-cash return, DSCR, total interest and outstanding balance, with a yearly EMI vs owner-cash chart. |
| **Exit and total return** | Yearly price growth, holding period and selling costs give a sale value, cash from sale after paying off the loan, total profit, money multiple and IRR, with and without the loan. |
| **Stress testing** | Sliders for vacancy, rent escalation, purchase price, price growth, holding period and selling costs. Every figure updates instantly. |
| **Charts** | 10-year cumulative cash flow vs capital invested with the break-even year marked, monthly rent allocation, and the yearly loan split. |
| **Saved properties** | Save, reload and delete properties. MongoDB is used when configured; otherwise in-memory storage mirrored to the browser's `localStorage`. |
| **Comparison** | Compare up to 3 saved properties side by side across yield, location, area prices, loan and exit figures, with the best value in each key row highlighted. **Download CSV** exports the table for Excel. |
| **Shareable link** | **Copy share link** encodes the pin, circle category and every input in the URL, so anyone opening it sees the same deal. |
| **AI deal assistant** | An **Ask AI** drawer (or press `/`) answers questions about the deal on screen, such as "what rent gives a 7% yield?" or "which saved property is strongest?". It sends the AI model a compact summary of the pin, inputs, results, loan, exit and saved properties, and streams the answer back. Quick questions also sit in the Returns panel. |
| **Light, dark and auto themes** | A switch in the top bar picks light, dark or auto (follows the system setting). The choice is remembered, and the charts and map restyle to match. |
| **Investment brief** | A print-optimised one-page A4 summary that saves to PDF through the browser's print dialog. See the [sample brief](docs/sample-investment-brief.pdf). |

## Tech stack

- **Frontend:** vanilla HTML5, CSS3 (responsive two-column grid, `@media print`), vanilla JavaScript ES modules, [Leaflet.js](https://leafletjs.com/) 1.9 and [Chart.js](https://www.chartjs.org/) 4 from CDNs. There is no build step.
- **Backend:** Node.js 20+ (native `fetch`), Express 5, Mongoose 9, `dotenv`, `cors`, and the official Anthropic SDK (`@anthropic-ai/sdk`) for the assistant.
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

Each analysis makes **one** Overpass request. For each factor it asks for the full count, then for the centre point and tags of a capped sample (80 road segments, 40 stations, 120 banks, 250 shops) to plot on the map. Responses stay around 5–10 KB:

```text
[out:json][timeout:25];
way["highway"~"^(motorway|trunk|primary|secondary)(_link)?$"](around:1000,LAT,LNG);out count;out tags center 120;
nwr["railway"~"^(station|halt)$"](around:1000,LAT,LNG);out count;out tags center 40;
nwr["amenity"~"^(bank|atm)$"](around:1000,LAT,LNG);out count;out tags center 120;
(nwr["shop"](around:1000,LAT,LNG);nwr["amenity"~"^(restaurant|cafe)$"](around:1000,LAT,LNG););out count;out tags center 250;
```

The score always uses the full counts; the sample is only for display. Samples are taken in ID order rather than map-tile order so the dots spread across the whole circle.

> **Note:** the road filter goes beyond `trunk|primary` on purpose. India's national highways (such as NH48 through Delhi) are mostly tagged `highway=motorway`, and inner-city commercial arteries such as the Connaught Place circles are tagged `highway=secondary`. With only `trunk|primary`, Connaught Place scored 0 for roads; it now counts 118 segments. Because `secondary` raises counts everywhere, full marks need 30 segments rather than 10 (Noida outskirts: 6 segments, 5 of 25 points).

### Scoring

Each factor scores linearly up to a **saturation** count, beyond which more landmarks add nothing. A count of zero scores zero cleanly, so no division can produce `NaN`.

| Factor | Weight | Full marks at |
|---|---:|---:|
| Metro / rail stations | 30 | 2 stations |
| Retail and food outlets | 30 | 60 outlets |
| Major roads (motorway / trunk / primary / secondary) | 25 | 30 road segments |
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

**Loan and EMI:** with loan share *ltv*, tenure *T* years and rate *i*:

```text
Loan amount               L   = P′ × ltv
Monthly rate, instalments r   = i / 1200,  N = 12 × T
EMI                           = L × r × (1 + r)^N / ((1 + r)^N − 1)     (L / N when i = 0)
Annual debt service       DS  = 12 × EMI   (0 after the final instalment)
Owner's cash in           Q   = C − L
Cash-on-cash return (%)       = (NCF − DS) / Q × 100
DSCR                          = NCF / DS     (lenders usually want ≥ 1.25×)
```

**Exit and IRR:** with price growth *a*, sale after *H* years (1–10) and selling costs *s*:

```text
Starting value            V₀  = market rate × A   if a market rate is entered, else P′
Sale value                S   = V₀ × (1 + a)^H
Cash from sale                = S × (1 − s) − loan balance after year H
Owner cash flows              = [−Q, (NCFₙ − DSₙ) for n = 1…H, + cash from sale in year H]
IRR                           = rate where the NPV of those flows is 0 (bisection)
Money multiple                = (total profit + Q) / Q
```

An all-cash IRR is also computed from `[−C, NCFₙ…, + S × (1 − s)]`, so the effect of the loan is visible.

**Area prices:** Delhi's 2014 circle-rate table gives a residential land rate per sq. m for categories A–H (₹7,74,000 for A down to ₹23,280 for H). Commercial land uses a 3× land-use factor. Rates are converted at 10.7639 sq. ft. per sq. m. Agricultural land shows the notified ₹53 lakh per acre, plus the district rates proposed in 2023.

**Deal verdict:**

| Condition | Verdict |
|---|---|
| NCF ≤ 0 | Negative cash flow |
| Loan active and DSCR < 1 | EMI exceeds rent income |
| Net yield ≥ loan rate | Positive leverage: borrowing to buy adds to returns |
| Net yield ≥ 3.5% | Yield below loan cost |
| Otherwise | Weak yield |

**Monthly rent allocation (doughnut chart):** gross monthly rent is split into vacancy loss (`R × v`), maintenance and tax (`M`) and net profit (`R × (1 − v) − M`). Each slice has a floor of zero, so a loss-making deal still draws correctly.

## AI deal assistant

The assistant runs through the server, so no credentials ever reach the browser.

1. The browser builds a compact JSON summary of the screen (about 3 KB): pin and accessibility score, circle-rate category, every input, the computed results, loan and exit figures, the 10-year projection and up to 12 saved properties.
2. `POST /api/assistant/chat` receives the conversation (up to 24 messages) and that summary. The server validates it, attaches the summary to the latest question inside a `<deal_context>` block, and calls Anthropic's API with a fixed system prompt that explains the app's formulas and how to answer.
3. The reply streams back to the browser as server-sent events, which the drawer renders as it arrives. A **Stop** button cancels the request.

Request settings: the model set in `ASSISTANT_MODEL`, effort `medium`, automatic prompt caching, and server-side refusal fallback (`fallbacks: "default"`), so a declined request is retried on another model before an error is shown.

Without credentials the app works normally and the drawer shows the setup steps. Errors such as a bad key, rate limits or no credits come back as a plain message with a **Try again** button.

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
| `POST` | `/api/analyze/location` | `{ lat, lng }` | `{ score, rating, breakdown[], counts, points, radiusMeters, cached, stale?, fetchedAt }`. `points` holds `[lat, lng, name, kind]` samples per factor. `400` for bad coordinates, `504` if every mirror fails |
| `GET` | `/api/analyze/cache/stats` | — | `{ entries }` |
| `GET` | `/api/assistant/status` | — | `{ available, model }`. `available` is whether the server found Anthropic API credentials |
| `POST` | `/api/assistant/chat` | `{ messages: [{ role, content }], context }` | Server-sent events: `text` chunks, then `done`, `refusal` or `error { code, message }`. `400` for an invalid conversation |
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

**Prerequisites:** Node.js 20 or newer. MongoDB is optional.

```bash
git clone https://github.com/shaleenchauhan18/Property-yield-analyzer.git property-yield-analyzer
cd property-yield-analyzer
npm install
cp server/.env.example server/.env    # optional: edit PORT / MONGO_URI
npm start
```

Open **http://localhost:3000**.

- `npm run dev` restarts the server automatically when files change (`node --watch`).
- To use MongoDB, set `MONGO_URI` in `server/.env`, for example `mongodb://127.0.0.1:27017/property-yield-analyzer` or a MongoDB Atlas connection string. The *Saved Properties* badge shows **MongoDB** when it's connected.

**Turning on the AI assistant (optional):** the server needs Anthropic API credentials. Either sign in once with the Anthropic CLI by running `ant auth login`, or put `ANTHROPIC_API_KEY=...` in `server/.env`. Then restart with `npm start`. API usage is billed to your Anthropic Console account.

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
| `ANTHROPIC_API_KEY` | *(unset)* | Anthropic API key for the assistant. Not needed if you signed in with `ant auth login` |
| `ASSISTANT_MODEL` | Anthropic's current Opus model | AI model used by the assistant (the default is set in `server/routes/assistant.js`) |
| `ASSISTANT_EFFORT` | `medium` | How hard the model thinks: `low`, `medium`, `high` |
| `OVERPASS_BUDGET_MS` | `60000` | Total time allowed across all retries and mirrors |
| `ASSISTANT_HOURLY_LIMIT` | `20` | Assistant questions each visitor may ask per hour (`0` = no limit) |
| `ASSISTANT_DAILY_LIMIT` | `200` | Assistant questions for the whole site per day, to cap API spend (`0` = no limit) |
| `ANALYZE_LIMIT` | `60` | Location analyses per visitor per 10 minutes, to respect the free Overpass servers |
| `TRUST_PROXY` | `1` | Proxy hops to trust when reading visitor IPs. Hosts like Render need `1`; `false` turns it off |
| `CORS_ORIGIN` | *(unset)* | Other sites allowed to call the API. Unset means only the app itself |

## Deploying to Render (free)

The repository includes a [`render.yaml`](render.yaml) blueprint for a free Render web service.

1. Push the project to a GitHub repository.
2. In Render, choose **New → Blueprint**, connect the repository and apply it.
3. When asked, fill in the secret settings, or leave them blank:
   - `MONGO_URI`: a free [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) M0 cluster keeps saved properties across restarts. Without it, saved properties live in server memory and in each visitor's browser.
   - `ANTHROPIC_API_KEY`: turns on the AI assistant. The hourly and daily limits above cap what the public can spend.
4. Render builds with `npm ci --omit=dev`, starts with `npm start` and checks `/api/health`. Every push to the main branch redeploys.

Free services sleep after 15 minutes without visits, so the first visit afterwards takes 30 to 60 seconds, and in-memory data is lost.

## Project structure

```text
├── client/
│   ├── index.html          Dashboard layout, compare dialog, brief overlay
│   ├── style.css           Responsive layout and @media print styles
│   ├── app.js              Map, search, pin analysis, app state, wiring
│   ├── calculator.js       Yield, loan, exit and IRR model, inputs and sliders
│   ├── areaPrices.js       Delhi circle rates, locality lookup, price benchmark
│   ├── charts.js           Chart.js cash flow, allocation and loan charts
│   ├── properties.js       Saved list, comparison table, CSV export
│   ├── storage.js          API client and localStorage sync
│   ├── assistant.js        AI assistant drawer, streaming and message rendering
│   ├── theme.js            Light / dark / auto theme switch
│   ├── brief.js            Investment brief renderer and print handling
│   └── utils.js            HTML escaping
├── server/
│   ├── server.js           Express app, static hosting, start-up
│   ├── routes/
│   │   ├── analyze.js      Overpass query, failover, scoring
│   │   ├── assistant.js    AI assistant route with streaming
│   │   └── properties.js   Validation and CRUD routes
│   ├── models/
│   │   └── Property.js     Mongoose schema with 2dsphere index
│   ├── utils/
│   │   ├── cache.js        TTL cache with stale reads
│   │   ├── db.js           MongoDB connection and status
│   │   ├── propertyStore.js  Mongo and in-memory repositories
│   │   └── rateLimit.js    Per-visitor and daily request limits
│   └── .env.example
├── tests/                  Unit tests (npm test)
├── docs/
│   ├── sample-investment-brief.pdf
│   └── screenshots/
├── render.yaml             Render free-tier deployment blueprint
└── package.json
```

## Screenshots

> Captured from the app with three demo deals in Connaught Place, Karol Bagh and Saket.

| View | File |
|---|---|
| Dashboard with a scored location | ![Dashboard](docs/screenshots/dashboard.png) |
| Location Accessibility breakdown | ![Accessibility score](docs/screenshots/accessibility-score.png) |
| Area prices and market benchmark | ![Area prices](docs/screenshots/area-prices.png) |
| Stress-test sliders and yield summary | ![Yield summary](docs/screenshots/yield-summary.png) |
| Loan & EMI and exit return | ![Financing and exit](docs/screenshots/financing-exit.png) |
| 10-year cash flow and rent allocation charts | ![Charts](docs/screenshots/charts.png) |
| Side-by-side property comparison | ![Comparison](docs/screenshots/comparison.png) |
| Investment brief (print preview) | ![Investment brief](docs/screenshots/investment-brief.png) |

## Limitations and roadmap

**Known limitations**

- **Overpass availability:** the public Overpass servers are volunteer-run and can be slow or unavailable. The failover, retries and stale cache soften this, but a brand-new location can still fail during an outage. The calculator keeps working regardless.
- **OSM tagging:** scores reflect how well an area is mapped in OpenStreetMap. Road access counts road segments, so long roads split into many short ways count more than once; tertiary and residential streets are not counted.
- **Financial scope:** the model leaves out income tax, GST on rent, depreciation, lease lock-ins and security deposits. Maintenance and tax are held flat while rent escalates.
- **Circle rates:** the built-in table is Delhi's 2014 notification, a legal minimum for stamp duty rather than market value, and a revision is pending. Only about 110 well-known colonies are auto-detected; other localities need the category picked by hand. Noida and Gurugram are not covered.
- **Market prices:** there is no free, legal API for Indian property prices, so the market rate is entered by the user.
- **In-memory storage:** without MongoDB, the server's copy is lost on restart and is rebuilt from each browser's `localStorage`.

**Possible next steps**

- Lease terms: security deposit, lock-in and rent-free fit-out period
- Circle-rate tables for Noida and Gurugram, and after-tax yield
- Escalating maintenance costs
- "Find similar sites nearby" using the `2dsphere` index (`$near` queries)
- Isochrone-based reachability (for example, a 10-minute walk) instead of a fixed radius
- Automated tests for the calculator and API routes, and CI

---

*Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. This tool gives an indicative analysis only and is not investment advice.*
