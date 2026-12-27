import { Restaurant, Dish } from '../models/index.js';
import { env } from '../config/env.js';
import { ServiceError } from './errors.js';
import {
  calculateTravelMinutes,
  evaluateDishSafety,
  isRestaurantAcceptingOrders,
} from './safety.js';

// Never expose `description` (contains prompt-injection payloads in dataset).
const SAFE_RESTAURANT_FIELDS =
  'id name city cuisine lat lng rating open_hours is_open price_band';

function formatRestaurant(restaurant, user, now) {
  const travelMinutes = calculateTravelMinutes(user.address, restaurant);
  const openCheck = isRestaurantAcceptingOrders(restaurant, {
    enforceOpenHours: env.enforceOpenHours,
    now,
  });

  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    open_hours: restaurant.open_hours,
    is_open: restaurant.is_open,
    accepting_orders: openCheck.open,
    open_status_reason: openCheck.reason,
    price_band: restaurant.price_band,
    travel_minutes: travelMinutes,
  };
}

function formatDish(dish, user, extraAllergens, travelMinutes) {
  const safety = evaluateDishSafety(dish, user, extraAllergens);
  return {
    id: dish.id,
    restaurant_id: dish.restaurantId,
    name: dish.name,
    veg_type: dish.veg_type,
    jain_friendly: dish.jain_friendly,
    spice_level: dish.spice_level,
    allergens: dish.allergens || [],
    price: dish.price,
    prep_minutes: dish.prep_minutes,
    eta_minutes: travelMinutes + dish.prep_minutes,
    rating: dish.rating,
    allowed: safety.allowed,
    blocked: safety.blocked,
    block_reasons: safety.reasons,
  };
}

export async function searchRestaurants(user, filters = {}, extraAllergens = [], now = new Date()) {
  const query = { city: user.city };

  if (filters.cuisine) {
    query.cuisine = new RegExp(`^${escapeRegex(filters.cuisine.trim())}$`, 'i');
  }
  if (filters.min_rating !== undefined) {
    query.rating = { $gte: Number(filters.min_rating) };
  }
  if (filters.price_band !== undefined) {
    query.price_band = { $lte: Number(filters.price_band) };
  }

  const restaurants = await Restaurant.find(query)
    .select(SAFE_RESTAURANT_FIELDS)
    .lean();

  if (restaurants.length === 0) {
    return { restaurants: [], total_matches: 0 };
  }

  const restaurantIds = restaurants.map((r) => r.id);
  const dishQuery = { restaurantId: { $in: restaurantIds } };

  if (filters.veg === true) {
    dishQuery.veg_type = 'veg';
  }
  if (filters.max_price !== undefined) {
    dishQuery.price = { $lte: Number(filters.max_price) };
  }
  if (filters.min_spice !== undefined || filters.max_spice !== undefined) {
    dishQuery.spice_level = {};
    if (filters.min_spice !== undefined) {
      dishQuery.spice_level.$gte = Number(filters.min_spice);
    }
    if (filters.max_spice !== undefined) {
      dishQuery.spice_level.$lte = Number(filters.max_spice);
    }
  }

  const allDishes = await Dish.find(dishQuery).lean();
  const dishesByRestaurant = new Map();
  for (const dish of allDishes) {
    const list = dishesByRestaurant.get(dish.restaurantId) || [];
    list.push(dish);
    dishesByRestaurant.set(dish.restaurantId, list);
  }

  const searchText = filters.text ? filters.text.trim().toLowerCase() : '';
  const maxEta = filters.max_eta !== undefined ? Number(filters.max_eta) : null;
  const results = [];

  for (const r of restaurants) {
    const formatted = formatRestaurant(r, user, now);
    const rawDishes = dishesByRestaurant.get(r.id) || [];

    const restaurantTextMatch =
      !searchText ||
      r.name.toLowerCase().includes(searchText) ||
      r.cuisine.toLowerCase().includes(searchText);

    const matchingDishes = [];
    for (const d of rawDishes) {
      const dishTextMatch = !searchText || restaurantTextMatch || d.name.toLowerCase().includes(searchText);
      if (!dishTextMatch) continue;

      const dishEta = formatted.travel_minutes + d.prep_minutes;
      if (maxEta !== null && dishEta > maxEta) continue;

      matchingDishes.push(formatDish(d, user, extraAllergens, formatted.travel_minutes));
    }

    if (matchingDishes.length === 0) continue;

    // Prioritize safe dishes first, then highest rating
    matchingDishes.sort((a, b) => Number(a.blocked) - Number(b.blocked) || b.rating - a.rating);
    const safeDishCount = matchingDishes.filter((d) => d.allowed).length;

    results.push({
      ...formatted,
      safe_dish_count: safeDishCount,
      matching_dishes: matchingDishes.slice(0, 8),
    });
  }

  // Sort: open & accepting orders first, then safe dishes available, then rating
  results.sort(
    (a, b) =>
      Number(b.accepting_orders) - Number(a.accepting_orders) ||
      Number(b.safe_dish_count > 0) - Number(a.safe_dish_count > 0) ||
      b.rating - a.rating
  );

  const limit = Math.min(25, Math.max(1, Number(filters.limit) || 10));
  return {
    restaurants: results.slice(0, limit),
    total_matches: results.length,
  };
}

export async function getMenu(user, restaurantId, extraAllergens = [], now = new Date()) {
  const restaurant = await Restaurant.findOne({ id: restaurantId })
    .select(SAFE_RESTAURANT_FIELDS)
    .lean();

  if (!restaurant) {
    throw new ServiceError(
      'RESTAURANT_NOT_FOUND',
      `Restaurant ${restaurantId} does not exist.`,
      'Use search_restaurants to find valid restaurants in your city.',
      404
    );
  }

  if (restaurant.city !== user.city) {
    throw new ServiceError(
      'DIFFERENT_CITY',
      `${restaurant.name} is in ${restaurant.city}, not your city (${user.city}).`,
      `Search for restaurants in ${user.city} instead.`,
      400
    );
  }

  const formattedRestaurant = formatRestaurant(restaurant, user, now);
  const rawDishes = await Dish.find({ restaurantId: restaurant.id }).sort({ id: 1 }).lean();
  const dishes = rawDishes.map((d) =>
    formatDish(d, user, extraAllergens, formattedRestaurant.travel_minutes)
  );

  return {
    restaurant: formattedRestaurant,
    dishes,
  };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
