import mongoose from 'mongoose';

const dishSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    restaurantId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    veg_type: { type: String, required: true, enum: ['veg', 'egg', 'nonveg'] },
    jain_friendly: { type: Boolean, required: true, default: false },
    spice_level: { type: Number, required: true, min: 0, max: 5 },
    allergens: { type: [String], default: [] },
    price: { type: Number, required: true, min: 0 },
    prep_minutes: { type: Number, required: true, min: 0 },
    rating: { type: Number, required: true },
  },
  { timestamps: false }
);

export const Dish = mongoose.model('Dish', dishSchema);
