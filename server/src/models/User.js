import mongoose from 'mongoose';
import { VALID_CITIES, VALID_DIETS } from '../config/cities.js';

const addressSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: { type: String, required: true },
    address: { type: addressSchema, required: true },
    city: { type: String, required: true, enum: VALID_CITIES },
    diet: { type: String, required: true, enum: VALID_DIETS, default: 'veg' },
    allergens: { type: [String], default: [] },
    budget: { type: Number, default: 1000, min: 0 },
  },
  { timestamps: true }
);

export const User = mongoose.model('User', userSchema);
