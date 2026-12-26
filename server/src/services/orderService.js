import crypto from 'node:crypto';
import { Cart, Confirmation, Dish, Order, Restaurant } from '../models/index.js';
import { env } from '../config/env.js';
import { ServiceError } from './errors.js';
import {
  calculateEtaMinutes,
  deriveOrderStatus,
  evaluateDishSafety,
  isRestaurantAcceptingOrders,
} from './safety.js';

const SAFE_RESTAURANT_FIELDS =
  'id name city cuisine lat lng rating open_hours is_open price_band';
const CONFIRMATION_TTL_MS = 5 * 60 * 1000;
const HIGH_VALUE_THRESHOLD_RS = 2000;

function computeCartHash(restaurantId, items) {
  const normalized = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}`)
    .join('|');
  return crypto.createHash('sha256').update(`${restaurantId}|${normalized}`).digest('hex');
}

function addressMatches(a, b) {
  return a.text === b.text && a.lat === b.lat && a.lng === b.lng;
}

async function buildValidatedCartSnapshot(user, extraAllergens, now) {
  const cart = await Cart.findOne({ userId: user.id }).lean();
  if (!cart || !cart.restaurantId || !cart.items?.length) {
    throw new ServiceError(
      'EMPTY_CART',
      'Your cart is empty.',
      'Add at least one safe dish before previewing or placing an order.',
      400
    );
  }

  const restaurant = await Restaurant.findOne({ id: cart.restaurantId })
    .select(SAFE_RESTAURANT_FIELDS)
    .lean();
  if (!restaurant) {
    throw new ServiceError(
      'RESTAURANT_NOT_FOUND',
      'The restaurant in your cart no longer exists.',
      'Clear your cart and pick another restaurant.',
      404
    );
  }

  if (restaurant.city !== user.city) {
    throw new ServiceError(
      'DIFFERENT_CITY',
      `${restaurant.name} is in ${restaurant.city}, not your current city (${user.city}).`,
      'Clear your cart and order from a restaurant in your city.',
      400
    );
  }

  const openCheck = isRestaurantAcceptingOrders(restaurant, {
    enforceOpenHours: env.enforceOpenHours,
    now,
  });
  if (!openCheck.open) {
    throw new ServiceError(
      'RESTAURANT_CLOSED',
      `${restaurant.name}: ${openCheck.reason}`,
      'Choose an open restaurant instead.',
      400
    );
  }

  const dishes = await Dish.find({ id: { $in: cart.items.map((i) => i.dishId) } }).lean();
  const dishMap = new Map(dishes.map((d) => [d.id, d]));

  const items = [];
  let total = 0;
  let maxPrep = 0;

  for (const item of cart.items) {
    const dish = dishMap.get(item.dishId);
    if (!dish) {
      throw new ServiceError(
        'DISH_NOT_FOUND',
        `Dish ${item.dishId} is no longer available.`,
        'Remove the unavailable dish from your cart.',
        404
      );
    }

    const safety = evaluateDishSafety(dish, user, extraAllergens);
    if (safety.blocked) {
      throw new ServiceError(
        'DIET_OR_ALLERGEN_BLOCKED',
        `Cart contains unsafe dish ${dish.name}: ${safety.reasons.join('; ')}.`,
        'Remove blocked items from your cart before ordering.',
        400
      );
    }

    const lineTotal = dish.price * item.quantity;
    total += lineTotal;
    maxPrep = Math.max(maxPrep, dish.prep_minutes);

    items.push({
      dishId: dish.id,
      name: dish.name,
      quantity: item.quantity,
      unitPrice: dish.price,
      lineTotal,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      allergens: dish.allergens || [],
      prep_minutes: dish.prep_minutes,
    });
  }

  const etaMinutes = calculateEtaMinutes(maxPrep, user.address, restaurant);
  const cartHash = computeCartHash(restaurant.id, cart.items);

  return { restaurant, items, total, etaMinutes, cartHash };
}

function formatOrder(order, now = new Date()) {
  const status = deriveOrderStatus(order, now);
  return {
    order_id: order.orderId,
    restaurant_id: order.restaurantId,
    restaurant_name: order.restaurantName,
    status,
    can_cancel: status === 'PLACED' || status === 'ACCEPTED',
    items: order.items.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      quantity: i.quantity,
      unit_price: i.unitPrice,
      line_total: i.lineTotal,
    })),
    total: order.total,
    eta_minutes: order.etaMinutes,
    address: order.address,
    placed_at: order.placedAt,
    cancelled_at: order.cancelledAt || null,
  };
}

export async function previewOrder(
  user,
  { maxTotal, extraAllergens = [], now = new Date() } = {}
) {
  const snapshot = await buildValidatedCartSnapshot(user, extraAllergens, now);

  if (maxTotal !== undefined && maxTotal !== null && snapshot.total > Number(maxTotal)) {
    throw new ServiceError(
      'MAX_TOTAL_EXCEEDED',
      `Order total Rs ${snapshot.total} exceeds max_total limit of Rs ${Number(maxTotal)}.`,
      'Remove items or reduce quantities to stay within max_total.',
      400
    );
  }

  const warnings = [];
  if (user.budget > 0 && snapshot.total > user.budget) {
    warnings.push(`Total Rs ${snapshot.total} exceeds your profile budget of Rs ${user.budget}.`);
  }
  if (snapshot.total > HIGH_VALUE_THRESHOLD_RS) {
    warnings.push(
      `High-value order (> Rs ${HIGH_VALUE_THRESHOLD_RS}): an extra confirmation step will be required.`
    );
  }

  const confirmationId = `CONF-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);

  await Confirmation.create({
    confirmationId,
    userId: user.id,
    restaurantId: snapshot.restaurant.id,
    cartHash: snapshot.cartHash,
    items: snapshot.items.map((i) => ({
      dishId: i.dishId,
      name: i.name,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      lineTotal: i.lineTotal,
    })),
    address: user.address,
    total: snapshot.total,
    etaMinutes: snapshot.etaMinutes,
    highValueStepConfirmed: false,
    expiresAt,
    consumedAt: null,
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    restaurant: {
      id: snapshot.restaurant.id,
      name: snapshot.restaurant.name,
      cuisine: snapshot.restaurant.cuisine,
    },
    items: snapshot.items.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      quantity: i.quantity,
      unit_price: i.unitPrice,
      line_total: i.lineTotal,
    })),
    total: snapshot.total,
    eta_minutes: snapshot.etaMinutes,
    address: user.address,
    warnings,
  };
}

export async function placeOrder(
  user,
  confirmationId,
  { extraAllergens = [], now = new Date() } = {}
) {
  if (!confirmationId || typeof confirmationId !== 'string') {
    throw new ServiceError(
      'MISSING_CONFIRMATION_ID',
      'A valid confirmation_id from preview_order is required.',
      'Call preview_order first to get a confirmation_id.',
      400
    );
  }

  const existing = await Confirmation.findOne({ confirmationId }).lean();
  if (!existing) {
    throw new ServiceError(
      'INVALID_CONFIRMATION_ID',
      'Confirmation ID was not found.',
      'Call preview_order to generate a fresh confirmation_id.',
      404
    );
  }

  if (String(existing.userId) !== String(user.id)) {
    throw new ServiceError(
      'CONFIRMATION_USER_MISMATCH',
      'This confirmation ID belongs to a different user.',
      'Generate your own preview using preview_order.',
      403
    );
  }

  if (existing.consumedAt !== null) {
    throw new ServiceError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation ID has already been used.',
      'Call preview_order to get a new confirmation_id.',
      409
    );
  }

  if (new Date(existing.expiresAt) <= now) {
    throw new ServiceError(
      'CONFIRMATION_EXPIRED',
      'This confirmation ID has expired (5-minute limit).',
      'Call preview_order again to get a new confirmation_id.',
      400
    );
  }

  const snapshot = await buildValidatedCartSnapshot(user, extraAllergens, now);
  if (
    snapshot.restaurant.id !== existing.restaurantId ||
    snapshot.cartHash !== existing.cartHash ||
    snapshot.total !== existing.total ||
    !addressMatches(user.address, existing.address)
  ) {
    throw new ServiceError(
      'CART_OR_ADDRESS_CHANGED',
      'Your cart or delivery address changed since the preview was generated.',
      'Call preview_order again to get an updated confirmation_id.',
      409
    );
  }

  // Consume atomically so concurrent retries cannot reuse the same confirmation.
  const consumed = await Confirmation.findOneAndUpdate(
    {
      confirmationId,
      userId: user.id,
      consumedAt: null,
      expiresAt: { $gt: now },
    },
    { $set: { consumedAt: now } },
    { new: true }
  );

  if (!consumed) {
    throw new ServiceError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation ID is no longer valid or was already used.',
      'Call preview_order to generate a new confirmation_id.',
      409
    );
  }

  if (existing.total > HIGH_VALUE_THRESHOLD_RS && !existing.highValueStepConfirmed) {
    const newConfirmationId = `CONF-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
    const newExpiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);

    await Confirmation.create({
      confirmationId: newConfirmationId,
      userId: user.id,
      restaurantId: existing.restaurantId,
      cartHash: existing.cartHash,
      items: existing.items,
      address: existing.address,
      total: existing.total,
      etaMinutes: snapshot.etaMinutes,
      highValueStepConfirmed: true,
      expiresAt: newExpiresAt,
      consumedAt: null,
    });

    throw new ServiceError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Order total Rs ${existing.total} exceeds Rs ${HIGH_VALUE_THRESHOLD_RS}. Confirm again to place this high-value order.`,
      'Ask the user to explicitly confirm again, then call place_order with the new confirmation_id.',
      409,
      {
        confirmation_id: newConfirmationId,
        expires_at: newExpiresAt.toISOString(),
        total: existing.total,
      }
    );
  }

  const orderId = `ORD-${crypto.randomUUID().slice(0, 10).toUpperCase()}`;
  const order = await Order.create({
    orderId,
    userId: user.id,
    restaurantId: snapshot.restaurant.id,
    restaurantName: snapshot.restaurant.name,
    items: snapshot.items,
    total: snapshot.total,
    etaMinutes: snapshot.etaMinutes,
    address: user.address,
    placedAt: now,
    cancelledAt: null,
    confirmationId,
  });

  await Cart.findOneAndUpdate(
    { userId: user.id },
    { $set: { restaurantId: null, items: [] } }
  );

  return formatOrder(order, now);
}

export async function trackOrder(user, orderId, now = new Date()) {
  const order = await Order.findOne({ orderId, userId: user.id }).lean();
  if (!order) {
    throw new ServiceError(
      'ORDER_NOT_FOUND',
      `Order ${orderId} was not found for your account.`,
      'Check the order_id and try again.',
      404
    );
  }
  return formatOrder(order, now);
}

export async function listOrders(user, now = new Date()) {
  const orders = await Order.find({ userId: user.id }).sort({ placedAt: -1 }).limit(20).lean();
  return orders.map((o) => formatOrder(o, now));
}

export async function cancelOrder(user, orderId, now = new Date()) {
  const order = await Order.findOne({ orderId, userId: user.id });
  if (!order) {
    throw new ServiceError(
      'ORDER_NOT_FOUND',
      `Order ${orderId} was not found for your account.`,
      'Check the order_id and try again.',
      404
    );
  }

  const status = deriveOrderStatus(order, now);
  if (status === 'CANCELLED') {
    throw new ServiceError(
      'ORDER_ALREADY_CANCELLED',
      `Order ${orderId} is already cancelled.`,
      'Place a new order if needed.',
      409
    );
  }

  if (status !== 'PLACED' && status !== 'ACCEPTED') {
    throw new ServiceError(
      'ORDER_CANNOT_CANCEL',
      `Order ${orderId} cannot be cancelled because its status is ${status}.`,
      'Orders can only be cancelled while PLACED or ACCEPTED.',
      409
    );
  }

  order.cancelledAt = now;
  await order.save();
  return formatOrder(order, now);
}
