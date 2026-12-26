import { Cart, Dish, Restaurant } from '../models/index.js';
import { env } from '../config/env.js';
import { ServiceError } from './errors.js';
import {
  calculateEtaMinutes,
  evaluateDishSafety,
  isRestaurantAcceptingOrders,
} from './safety.js';

const SAFE_RESTAURANT_FIELDS =
  'id name city cuisine lat lng rating open_hours is_open price_band';

export async function viewCart(user, extraAllergens = []) {
  const cart = await Cart.findOne({ userId: user.id }).lean();
  if (!cart || !cart.restaurantId || !cart.items?.length) {
    return {
      restaurant: null,
      items: [],
      subtotal: 0,
      total: 0,
      eta_minutes: null,
      warnings: [],
    };
  }

  const [restaurant, dishes] = await Promise.all([
    Restaurant.findOne({ id: cart.restaurantId }).select(SAFE_RESTAURANT_FIELDS).lean(),
    Dish.find({ id: { $in: cart.items.map((i) => i.dishId) } }).lean(),
  ]);

  if (!restaurant) {
    return {
      restaurant: null,
      items: [],
      subtotal: 0,
      total: 0,
      eta_minutes: null,
      warnings: ['Previous restaurant is no longer available.'],
    };
  }

  const dishMap = new Map(dishes.map((d) => [d.id, d]));
  const items = [];
  let total = 0;
  let maxPrep = 0;
  const warnings = [];

  for (const item of cart.items) {
    const dish = dishMap.get(item.dishId);
    if (!dish) continue;
    const lineTotal = dish.price * item.quantity;
    total += lineTotal;
    maxPrep = Math.max(maxPrep, dish.prep_minutes);

    const safety = evaluateDishSafety(dish, user, extraAllergens);
    if (safety.blocked) {
      warnings.push(`${dish.name}: ${safety.reasons.join(', ')}`);
    }

    items.push({
      dish_id: dish.id,
      name: dish.name,
      quantity: item.quantity,
      unit_price: dish.price,
      line_total: lineTotal,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      allergens: dish.allergens || [],
      prep_minutes: dish.prep_minutes,
      allowed: safety.allowed,
      blocked: safety.blocked,
      block_reasons: safety.reasons,
    });
  }

  if (user.budget > 0 && total > user.budget) {
    warnings.push(`Cart total Rs ${total} exceeds your profile budget of Rs ${user.budget}.`);
  }

  const etaMinutes =
    items.length > 0 ? calculateEtaMinutes(maxPrep, user.address, restaurant) : null;

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      is_open: restaurant.is_open,
      open_hours: restaurant.open_hours,
    },
    items,
    subtotal: total,
    total,
    eta_minutes: etaMinutes,
    warnings,
  };
}

export async function addToCart(user, dishId, quantity, extraAllergens = [], now = new Date()) {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new ServiceError(
      'INVALID_QUANTITY',
      'Quantity must be a whole number 0 or greater.',
      'Pass quantity >= 1 to set item count, or 0 to remove the item.',
      400
    );
  }

  const dish = await Dish.findOne({ id: dishId }).lean();
  if (!dish) {
    throw new ServiceError(
      'DISH_NOT_FOUND',
      `Dish ${dishId} was not found.`,
      'Use get_menu to check valid dish IDs.',
      404
    );
  }

  let cart = await Cart.findOne({ userId: user.id });

  if (quantity === 0) {
    if (!cart) {
      return viewCart(user, extraAllergens);
    }
    cart.items = cart.items.filter((i) => i.dishId !== dishId);
    if (cart.items.length === 0) {
      cart.restaurantId = null;
    }
    await cart.save();
    return viewCart(user, extraAllergens);
  }

  const restaurant = await Restaurant.findOne({ id: dish.restaurantId })
    .select(SAFE_RESTAURANT_FIELDS)
    .lean();

  if (!restaurant) {
    throw new ServiceError(
      'RESTAURANT_NOT_FOUND',
      `Restaurant for dish ${dishId} was not found.`,
      'Search for another restaurant.',
      404
    );
  }

  if (restaurant.city !== user.city) {
    throw new ServiceError(
      'DIFFERENT_CITY',
      `${restaurant.name} is in ${restaurant.city}, not your city (${user.city}).`,
      `Choose a restaurant in ${user.city}.`,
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
      'Choose another open restaurant.',
      400
    );
  }

  const safety = evaluateDishSafety(dish, user, extraAllergens);
  if (safety.blocked) {
    throw new ServiceError(
      'DIET_OR_ALLERGEN_BLOCKED',
      `Cannot add ${dish.name}: ${safety.reasons.join('; ')}.`,
      'Pick a dish that matches your diet and allergen restrictions.',
      400
    );
  }

  if (!cart) {
    cart = new Cart({ userId: user.id, restaurantId: restaurant.id, items: [] });
  }

  if (cart.restaurantId && cart.restaurantId !== restaurant.id && cart.items.length > 0) {
    throw new ServiceError(
      'CART_RESTAURANT_CONFLICT',
      `Your cart already contains items from restaurant ${cart.restaurantId}.`,
      'Remove existing items (quantity 0) or clear your cart before adding from another restaurant.',
      409
    );
  }

  cart.restaurantId = restaurant.id;
  const existing = cart.items.find((i) => i.dishId === dishId);
  if (existing) {
    existing.quantity = quantity;
  } else {
    cart.items.push({ dishId, quantity });
  }

  await cart.save();
  return viewCart(user, extraAllergens);
}

export async function clearCart(userId) {
  await Cart.findOneAndUpdate(
    { userId },
    { $set: { restaurantId: null, items: [] } },
    { upsert: true }
  );
  return {
    restaurant: null,
    items: [],
    subtotal: 0,
    total: 0,
    eta_minutes: null,
    warnings: [],
  };
}
