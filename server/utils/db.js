const mongoose = require('mongoose');

mongoose.set('bufferCommands', false);
mongoose.set('strictQuery', true);

let lastError = null;

async function connectDatabase(uri = process.env.MONGO_URI) {
  if (!uri) {
    console.log('[db] MONGO_URI not set: using in-memory property storage');
    return false;
  }

  mongoose.connection.on('error', (err) => {
    lastError = err.message;
  });

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    await require('../models/Property').syncIndexes();
    mongoose.connection.on('disconnected', () => console.warn('[db] MongoDB disconnected: falling back to in-memory storage'));
    mongoose.connection.on('reconnected', () => console.log('[db] MongoDB reconnected'));
    console.log('[db] Connected to MongoDB');
    return true;
  } catch (err) {
    lastError = err.message;
    console.warn(`[db] MongoDB connection failed (${err.message}): using in-memory property storage`);
    await mongoose.disconnect().catch(() => {});
    return false;
  }
}

const isDatabaseReady = () => mongoose.connection.readyState === 1;

const databaseStatus = () => ({
  configured: Boolean(process.env.MONGO_URI),
  connected: isDatabaseReady(),
  lastError,
});

module.exports = { connectDatabase, isDatabaseReady, databaseStatus };
