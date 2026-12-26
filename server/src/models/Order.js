import mongoose from 'mongoose';

const orderItemSchema = new mongoose.Schema(
  {
    dishId: { type: String, required: true },
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true },
    lineTotal: { type: Number, required: true },
    veg_type: { type: String, required: true },
    jain_friendly: { type: Boolean, required: true },
    allergens: { type: [String], default: [] },
    prep_minutes: { type: Number, required: true },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    restaurantId: { type: String, required: true },
    restaurantName: { type: String, required: true },
    items: { type: [orderItemSchema], required: true },
    total: { type: Number, required: true },
    etaMinutes: { type: Number, required: true },
    address: {
      text: { type: String, required: true },
      lat: { type: Number, required: true },
      lng: { type: Number, required: true },
    },
    placedAt: { type: Date, required: true, default: Date.now },
    cancelledAt: { type: Date, default: null },
    confirmationId: { type: String, required: true },
  },
  { timestamps: true }
);

export const Order = mongoose.model('Order', orderSchema);
