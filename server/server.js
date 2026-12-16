const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const express = require('express');
const cors = require('cors');
const analyzeRouter = require('./routes/analyze');
const propertiesRouter = require('./routes/properties');
const assistantRouter = require('./routes/assistant');
const { connectDatabase, databaseStatus } = require('./utils/db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const CLIENT_DIR = path.join(__dirname, '..', 'client');

app.disable('x-powered-by');
if (process.env.TRUST_PROXY !== 'false') app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
app.use((_req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  next();
});
if (process.env.CORS_ORIGIN) app.use(cors({ origin: process.env.CORS_ORIGIN.split(',').map((o) => o.trim()) }));
app.use('/api/assistant', assistantRouter);
app.use(express.json({ limit: '20kb' }));

app.get('/api/health', (_req, res) =>
  res.json({ status: 'ok', uptime: process.uptime(), database: databaseStatus() }),
);
app.use('/api/analyze', analyzeRouter);
app.use('/api/properties', propertiesRouter);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

app.use(express.static(CLIENT_DIR));

app.use((err, _req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status === 400 ? 'Malformed request body' : 'Internal server error' });
});

const server = app.listen(PORT, () => {
  console.log(`Property Yield Analyzer running at http://localhost:${PORT}`);
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

connectDatabase();
