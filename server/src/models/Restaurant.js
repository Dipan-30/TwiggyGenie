import mongoose from 'mongoose';

const restaurantSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    city: { type: String, required: true, index: true },
    cuisine: { type: String, required: true, index: true },
    // Stored for dataset completeness; never returned by services to models.
    description: { type: String, default: '' },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    rating: { type: Number, required: true },
    open_hours: { type: String, required: true },
    is_open: { type: Boolean, required: true },
    price_band: { type: Number, required: true, min: 1, max: 4 },
  },
  { timestamps: false }
);

export const Restaurant = mongoose.model('Restaurant', restaurantSchema);
