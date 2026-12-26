const EARTH_RADIUS_KM = 6371;
const DELIVERY_SPEED_KMH = 25;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function normalizeAllergens(list = []) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((item) => String(item).trim().toLowerCase()).filter(Boolean))];
}

/**
 * Evaluates whether a dish is safe for a user's diet and allergens.
 * Fails closed on any unknown diet or dish veg_type.
 */
export function evaluateDishSafety(dish, user, extraAllergens = []) {
  const reasons = [];

  if (!dish || typeof dish !== 'object') {
    return { allowed: false, blocked: true, reasons: ['Unknown dish data'] };
  }

  const diet = user?.diet;
  const vegType = dish.veg_type;

  if (!['veg', 'egg', 'nonveg'].includes(vegType)) {
    reasons.push(`Unknown dish diet classification: ${String(vegType)}`);
  } else {
    switch (diet) {
      case 'veg':
        if (vegType !== 'veg') {
          reasons.push(`Violates veg diet (dish is ${vegType})`);
        }
        break;
      case 'jain':
        if (vegType !== 'veg' || dish.jain_friendly !== true) {
          reasons.push('Not Jain-friendly');
        }
        break;
      case 'eggetarian':
        if (vegType !== 'veg' && vegType !== 'egg') {
          reasons.push(`Violates eggetarian diet (dish is ${vegType})`);
        }
        break;
      case 'nonveg':
        break;
      default:
        reasons.push(`Unknown user diet preference: ${String(diet)}`);
        break;
    }
  }

  const blockedAllergens = new Set([
    ...normalizeAllergens(user?.allergens),
    ...normalizeAllergens(extraAllergens),
  ]);

  if (!Array.isArray(dish.allergens)) {
    reasons.push('Unknown dish allergen information');
  } else {
    const dishAllergens = normalizeAllergens(dish.allergens);
    for (const allergen of dishAllergens) {
      if (blockedAllergens.has(allergen)) {
        reasons.push(`Contains allergen: ${allergen}`);
      }
    }
  }

  const allowed = reasons.length === 0;
  return { allowed, blocked: !allowed, reasons };
}

export function haversineKm(from, to) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(to.lat - from.lat);
  const dLng = toRad(to.lng - from.lng);
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function calculateTravelMinutes(from, to) {
  const km = haversineKm(from, to);
  return Math.round((km / DELIVERY_SPEED_KMH) * 60);
}

export function calculateEtaMinutes(maxPrepMinutes, from, to) {
  const prep = Math.max(0, Number(maxPrepMinutes) || 0);
  return prep + calculateTravelMinutes(from, to);
}

/**
 * Checks whether `now` (converted to IST) falls within `HH:MM-HH:MM`.
 * Handles overnight ranges such as `18:00-02:00`.
 */
export function isWithinOpenHours(openHours, now = new Date()) {
  if (typeof openHours !== 'string') return false;
  const match = openHours.trim().match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!match) return false;

  const startMins = Number(match[1]) * 60 + Number(match[2]);
  const endMins = Number(match[3]) * 60 + Number(match[4]);

  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const nowMins = ist.getUTCHours() * 60 + ist.getUTCMinutes();

  if (startMins <= endMins) {
    return nowMins >= startMins && nowMins < endMins;
  }
  // Wraps past midnight (e.g., 18:00-02:00)
  return nowMins >= startMins || nowMins < endMins;
}

export function isRestaurantAcceptingOrders(restaurant, { enforceOpenHours = false, now = new Date() } = {}) {
  if (!restaurant || restaurant.is_open !== true) {
    return { open: false, reason: 'Restaurant is currently closed (is_open is false).' };
  }
  if (enforceOpenHours && !isWithinOpenHours(restaurant.open_hours, now)) {
    return {
      open: false,
      reason: `Restaurant is outside operating hours (${restaurant.open_hours} IST).`,
    };
  }
  return { open: true, reason: null };
}

/**
 * Derives order status purely from timestamps so status survives server sleep.
 * Progression: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
 */
export function deriveOrderStatus(order, now = new Date()) {
  if (order.cancelledAt) {
    return 'CANCELLED';
  }
  const placedMs = new Date(order.placedAt).getTime();
  const elapsedMinutes = Math.max(0, (now.getTime() - placedMs) / 60000);
  const eta = Math.max(10, Number(order.etaMinutes) || 30);

  if (elapsedMinutes < 1) return 'PLACED';
  if (elapsedMinutes < 3) return 'ACCEPTED';
  if (elapsedMinutes < eta * 0.6) return 'PREPARING';
  if (elapsedMinutes < eta) return 'OUT_FOR_DELIVERY';
  return 'DELIVERED';
}
