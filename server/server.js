const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const express = require('express');
const cors = require('cors');
const analyzeRouter = require('./routes/analyze');
const propertiesRouter = require('./routes/properties');
const { connectDatabase, databaseStatus } = require('./utils/db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const CLIENT_DIR = path.join(__dirname, '..', 'client');

app.use(cors());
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

app.listen(PORT, () => {
  console.log(`Property Yield Analyzer running at http://localhost:${PORT}`);
});

connectDatabase();
