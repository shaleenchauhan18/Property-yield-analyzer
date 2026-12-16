const crypto = require('crypto');
const mongoose = require('mongoose');
const Property = require('../models/Property');
const { isDatabaseReady } = require('./db');

const MEMORY_LIMIT = 1000;

function toDTO(doc) {
  const [lng, lat] = doc.location.coordinates;
  return {
    id: String(doc._id ?? doc.id),
    clientId: doc.clientId ?? null,
    propertyName: doc.propertyName,
    location: { lat, lng },
    financials: { ...doc.financials },
    locationScore: doc.locationScore ?? null,
    landmarkCounts: doc.landmarkCounts ? { ...doc.landmarkCounts } : null,
    area: doc.area ? { locality: doc.area.locality ?? null, district: doc.area.district ?? null, category: doc.area.category ?? null } : null,
    grossYield: doc.grossYield ?? null,
    netYield: doc.netYield ?? null,
    paybackPeriod: doc.paybackPeriod ?? null,
    createdAt: new Date(doc.createdAt).toISOString(),
  };
}

const memoryStore = {
  name: 'memory',
  records: new Map(),

  async list() {
    return [...this.records.values()].reverse().map(toDTO);
  },

  async findByClientId(clientId) {
    if (!clientId) return null;
    const match = [...this.records.values()].find((r) => r.clientId === clientId);
    return match ? toDTO(match) : null;
  },

  async create(value) {
    const now = new Date();
    const record = { ...value, id: crypto.randomUUID(), createdAt: now, updatedAt: now };
    this.records.set(record.id, record);
    while (this.records.size > MEMORY_LIMIT) this.records.delete(this.records.keys().next().value);
    return toDTO(record);
  },

  async remove(id) {
    if (this.records.delete(id)) return true;
    const match = [...this.records.values()].find((r) => r.clientId === id);
    return match ? this.records.delete(match.id) : false;
  },
};

const mongoStore = {
  name: 'mongo',

  async list() {
    const docs = await Property.find().sort({ createdAt: -1 }).lean();
    return docs.map(toDTO);
  },

  async findByClientId(clientId) {
    if (!clientId) return null;
    const doc = await Property.findOne({ clientId }).lean();
    return doc ? toDTO(doc) : null;
  },

  async create(value) {
    const doc = await Property.create(value);
    return toDTO(doc.toObject());
  },

  async remove(id) {
    const filter = mongoose.isValidObjectId(id) ? { $or: [{ _id: id }, { clientId: id }] } : { clientId: id };
    const { deletedCount } = await Property.deleteOne(filter);
    return deletedCount > 0;
  },
};

const getStore = () => (isDatabaseReady() ? mongoStore : memoryStore);

module.exports = { getStore };
