import mongoose from 'mongoose';

const confirmationItemSchema = new mongoose.Schema(
  {
    dishId: { type: String, required: true },
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true },
    lineTotal: { type: Number, required: true },
  },
  { _id: false }
);

const confirmationSchema = new mongoose.Schema(
  {
    confirmationId: { type: String, required: true, unique: true, index: true },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    restaurantId: { type: String, required: true },
    cartHash: { type: String, required: true },
    items: { type: [confirmationItemSchema], required: true },
    address: {
      text: { type: String, required: true },
      lat: { type: Number, required: true },
      lng: { type: Number, required: true },
    },
    total: { type: Number, required: true },
    etaMinutes: { type: Number, required: true },
    highValueStepConfirmed: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true, index: true },
    consumedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const Confirmation = mongoose.model('Confirmation', confirmationSchema);
