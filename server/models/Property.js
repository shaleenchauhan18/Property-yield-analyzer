const mongoose = require('mongoose');

const { Schema } = mongoose;

const pointSchema = new Schema(
  {
    type: { type: String, enum: ['Point'], default: 'Point', required: true },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: ([lng, lat] = []) =>
          Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90,
        message: 'coordinates must be [lng, lat] within valid ranges',
      },
    },
  },
  { _id: false },
);

const financialsSchema = new Schema(
  {
    area: { type: Number, required: true, min: 1 },
    price: { type: Number, required: true, min: 1 },
    setupCost: { type: Number, default: 0, min: 0 },
    rent: { type: Number, default: 0, min: 0 },
    expenses: { type: Number, default: 0, min: 0 },
    vacancy: { type: Number, default: 0, min: 0, max: 100 },
    escalation: { type: Number, default: 0, min: 0, max: 100 },
    loanRate: { type: Number, default: 0, min: 0, max: 100 },
    ltv: { type: Number, default: 0, min: 0, max: 100 },
    tenure: { type: Number, default: 0, min: 0, max: 50 },
    marketRate: { type: Number, default: 0, min: 0 },
    appreciation: { type: Number, default: 5, min: -50, max: 100 },
    exitYear: { type: Number, default: 10, min: 0, max: 50 },
    sellingCost: { type: Number, default: 2, min: 0, max: 100 },
    priceAdj: { type: Number, default: 0, min: -100, max: 100 },
  },
  { _id: false },
);

const landmarkCountsSchema = new Schema(
  {
    highways: { type: Number, min: 0 },
    transit: { type: Number, min: 0 },
    banking: { type: Number, min: 0 },
    retail: { type: Number, min: 0 },
  },
  { _id: false },
);

const areaSchema = new Schema(
  {
    locality: { type: String, default: null, maxlength: 120 },
    district: { type: String, default: null, maxlength: 60 },
    category: { type: String, enum: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', null], default: null },
  },
  { _id: false },
);

const propertySchema = new Schema(
  {
    clientId: { type: String, index: { unique: true, sparse: true } },
    propertyName: { type: String, required: true, trim: true, maxlength: 120 },
    location: { type: pointSchema, required: true },
    financials: { type: financialsSchema, required: true },
    locationScore: { type: Number, min: 0, max: 100, default: null },
    landmarkCounts: { type: landmarkCountsSchema, default: null },
    area: { type: areaSchema, default: null },
    grossYield: { type: Number, default: null },
    netYield: { type: Number, default: null },
    paybackPeriod: { type: Number, default: null },
  },
  { timestamps: true },
);

propertySchema.index({ location: '2dsphere' });

module.exports = mongoose.models.Property || mongoose.model('Property', propertySchema);
