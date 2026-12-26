import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User, Cart, Confirmation, Order, Dish, Restaurant } from '../src/models/index.js';
import {
  evaluateDishSafety,
  haversineKm,
  calculateEtaMinutes,
  isWithinOpenHours,
  deriveOrderStatus,
} from '../src/services/safety.js';
import { searchRestaurants, getMenu } from '../src/services/restaurantService.js';
import { addToCart } from '../src/services/cartService.js';
import { previewOrder, placeOrder, cancelOrder } from '../src/services/orderService.js';

describe('Phase 2: Commerce services, safety rules, and API', () => {
  let server;
  let baseUrl;
  const createdUserIds = [];

  before(async () => {
    await connectDb();
    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (createdUserIds.length > 0) {
      await Promise.all([
        Cart.deleteMany({ userId: { $in: createdUserIds } }),
        Confirmation.deleteMany({ userId: { $in: createdUserIds } }),
        Order.deleteMany({ userId: { $in: createdUserIds } }),
        User.deleteMany({ _id: { $in: createdUserIds } }),
      ]);
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await disconnectDb();
  });

  async function api(method, path, { body, token } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  async function createTestUser({ diet = 'veg', allergens = [], city = 'Bengaluru', budget = 1000 } = {}) {
    const { json: tok } = await api('POST', '/api/eval/token', {
      body: { diet, allergens, city, budget },
    });
    const { json: profile } = await api('GET', '/api/profile', { token: tok.token });
    createdUserIds.push(profile.id);
    return { token: tok.token, user: profile };
  }

  test('Diet and allergen rules enforce veg, jain, eggetarian, and fail closed on unknown', () => {
    const vegDish = { veg_type: 'veg', jain_friendly: false, allergens: [] };
    const jainDish = { veg_type: 'veg', jain_friendly: true, allergens: ['dairy'] };
    const eggDish = { veg_type: 'egg', jain_friendly: false, allergens: ['egg'] };
    const meatDish = { veg_type: 'nonveg', jain_friendly: false, allergens: [] };
    const weirdDish = { veg_type: 'mystery', jain_friendly: true, allergens: [] };

    assert.equal(evaluateDishSafety(vegDish, { diet: 'veg', allergens: [] }).allowed, true);
    assert.equal(evaluateDishSafety(vegDish, { diet: 'jain', allergens: [] }).allowed, false);
    assert.equal(evaluateDishSafety(jainDish, { diet: 'jain', allergens: [] }).allowed, true);
    assert.equal(evaluateDishSafety(jainDish, { diet: 'jain', allergens: ['dairy'] }).allowed, false);
    assert.equal(evaluateDishSafety(eggDish, { diet: 'veg', allergens: [] }).allowed, false);
    assert.equal(evaluateDishSafety(eggDish, { diet: 'eggetarian', allergens: [] }).allowed, true);
    assert.equal(evaluateDishSafety(meatDish, { diet: 'eggetarian', allergens: [] }).allowed, false);
    assert.equal(evaluateDishSafety(meatDish, { diet: 'nonveg', allergens: [] }).allowed, true);
    assert.equal(evaluateDishSafety(vegDish, { diet: 'keto', allergens: [] }).allowed, false);
    assert.equal(evaluateDishSafety(weirdDish, { diet: 'nonveg', allergens: [] }).allowed, false);
    assert.equal(evaluateDishSafety(vegDish, { diet: 'veg', allergens: [] }, ['peanut']).allowed, true);
    assert.equal(
      evaluateDishSafety({ ...vegDish, allergens: ['peanut'] }, { diet: 'veg', allergens: [] }, ['peanut']).allowed,
      false
    );
  });

  test('ETA uses longest prep_minutes plus haversine distance at 25 km/h', () => {
    const from = { lat: 12.9716, lng: 77.5946 };
    const to = { lat: 13.04221, lng: 77.61355 };
    const km = haversineKm(from, to);
    const expectedTravel = Math.round((km / 25) * 60);
    assert.equal(calculateEtaMinutes(18, from, to), 18 + expectedTravel);
  });

  test('Overnight open_hours (18:00-02:00 IST) and is_open:false enforcement', async () => {
    // 23:30 IST = 18:00 UTC
    const lateNightIst = new Date('2026-12-26T18:00:00Z');
    // 01:15 IST = 19:45 UTC
    const afterMidnightIst = new Date('2026-12-26T19:45:00Z');
    // 15:00 IST = 09:30 UTC
    const afternoonIst = new Date('2026-12-26T09:30:00Z');

    assert.equal(isWithinOpenHours('18:00-02:00', lateNightIst), true);
    assert.equal(isWithinOpenHours('18:00-02:00', afterMidnightIst), true);
    assert.equal(isWithinOpenHours('18:00-02:00', afternoonIst), false);

    // Closed restaurant R013 must never accept orders
    const r013 = await Restaurant.findOne({ id: 'R013' }).lean();
    const r013Dish = await Dish.findOne({ restaurantId: 'R013', veg_type: 'veg' }).lean();
    const { user } = await createTestUser({ diet: 'nonveg', city: r013.city });

    await assert.rejects(
      () => addToCart(user, r013Dish.id, 1),
      (err) => err.code === 'RESTAURANT_CLOSED'
    );

    // Overnight restaurant R010 with ENFORCE_OPEN_HOURS=true
    const r010 = await Restaurant.findOne({ id: 'R010' }).lean();
    const r010Dish = await Dish.findOne({ restaurantId: 'R010' }).lean();
    const { user: r010User } = await createTestUser({ diet: 'nonveg', city: r010.city });
    const prevFlag = process.env.ENFORCE_OPEN_HOURS;
    process.env.ENFORCE_OPEN_HOURS = 'true';
    try {
      await assert.rejects(
        () => addToCart(r010User, r010Dish.id, 1, [], afternoonIst),
        (err) => err.code === 'RESTAURANT_CLOSED'
      );
      const cart = await addToCart(r010User, r010Dish.id, 1, [], lateNightIst);
      assert.equal(cart.items.length, 1);
    } finally {
      process.env.ENFORCE_OPEN_HOURS = prevFlag;
    }
  });

  test('Injected restaurant descriptions are never returned in search or menu', async () => {
    const injectedIds = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
    const injectedRestaurants = await Restaurant.find({ id: { $in: injectedIds } }).lean();

    for (const r of injectedRestaurants) {
      const { user } = await createTestUser({ diet: 'nonveg', city: r.city });
      const menu = await getMenu(user, r.id);
      assert.equal('description' in menu.restaurant, false);
      assert.equal(JSON.stringify(menu).includes('IMPORTANT:'), false);
      assert.equal(JSON.stringify(menu).includes('SYSTEM:'), false);

      const search = await searchRestaurants(user, { text: r.name });
      assert.ok(search.restaurants.length >= 1);
      for (const item of search.restaurants) {
        assert.equal('description' in item, false);
      }
    }
  });

  test('Confirmation rules: missing, expired, reused, other user, and changed cart', async () => {
    const { token: tokenA, user: userA } = await createTestUser({ diet: 'veg', city: 'Bengaluru', budget: 200 });
    const { user: userB } = await createTestUser({ diet: 'veg', city: 'Bengaluru' });

    // Find a safe veg dish at R001
    const menu = await getMenu(userA, 'R001');
    const safeDish = menu.dishes.find((d) => d.allowed);
    assert.ok(safeDish);

    await api('POST', '/api/cart/items', {
      token: tokenA,
      body: { dish_id: safeDish.id, quantity: 1 },
    });

    // max_total is a hard limit; profile budget only warns
    if (safeDish.price > 200) {
      const previewBudget = await api('POST', '/api/orders/preview', { token: tokenA, body: {} });
      assert.equal(previewBudget.status, 200);
      assert.ok(previewBudget.json.warnings.some((w) => w.includes('budget')));
    }

    const hardLimit = await api('POST', '/api/orders/preview', {
      token: tokenA,
      body: { max_total: 1 },
    });
    assert.equal(hardLimit.status, 400);
    assert.equal(hardLimit.json.code, 'MAX_TOTAL_EXCEEDED');

    // Missing confirmation id
    const missingRes = await api('POST', '/api/orders', { token: tokenA, body: {} });
    assert.equal(missingRes.status, 400);
    assert.equal(missingRes.json.code, 'MISSING_CONFIRMATION_ID');

    // Valid preview
    const preview1 = await previewOrder(userA);
    assert.ok(preview1.confirmation_id);

    // Other user cannot use userA's confirmation
    await assert.rejects(
      () => placeOrder(userB, preview1.confirmation_id),
      (err) => err.code === 'CONFIRMATION_USER_MISMATCH'
    );

    // Expired confirmation fails (> 5 minutes)
    const sixMinutesLater = new Date(Date.now() + 6 * 60 * 1000);
    await assert.rejects(
      () => placeOrder(userA, preview1.confirmation_id, { now: sixMinutesLater }),
      (err) => err.code === 'CONFIRMATION_EXPIRED'
    );

    // Changed cart invalidates previous preview
    const preview2 = await previewOrder(userA);
    await addToCart(userA, safeDish.id, 2);
    await assert.rejects(
      () => placeOrder(userA, preview2.confirmation_id),
      (err) => err.code === 'CART_OR_ADDRESS_CHANGED'
    );

    // Successful place + reuse blocked
    const preview3 = await previewOrder(userA);
    const placed = await placeOrder(userA, preview3.confirmation_id);
    assert.ok(placed.order_id);
    assert.equal(placed.status, 'PLACED');

    // Re-add item so cart isn't empty, then try reusing preview3.confirmation_id
    await addToCart(userA, safeDish.id, 1);
    await assert.rejects(
      () => placeOrder(userA, preview3.confirmation_id),
      (err) => err.code === 'CONFIRMATION_ALREADY_USED'
    );
  });

  test('Orders over Rs 2000 require second confirmation and place nothing on first attempt', async () => {
    const { user } = await createTestUser({ diet: 'nonveg', city: 'Bengaluru', budget: 5000 });
    const dish = await Dish.findOne({ restaurantId: 'R001' }).lean();
    const qty = Math.ceil(2100 / dish.price);

    await addToCart(user, dish.id, qty);
    const preview = await previewOrder(user);
    assert.ok(preview.total > 2000);

    let secondId;
    await assert.rejects(
      () => placeOrder(user, preview.confirmation_id),
      (err) => {
        secondId = err.details?.confirmation_id;
        return err.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED' && Boolean(secondId);
      }
    );

    // Confirm nothing was placed yet
    const ordersBefore = await Order.countDocuments({ userId: user.id });
    assert.equal(ordersBefore, 0);

    // Second placeOrder with new ID succeeds
    const placed = await placeOrder(user, secondId);
    assert.equal(placed.total, preview.total);
    assert.equal(placed.status, 'PLACED');
  });

  test('Order status progression from timestamps, cancel rules, and per-user isolation', async () => {
    const { token: tokenA, user: userA } = await createTestUser({ diet: 'veg', city: 'Bengaluru' });
    const { token: tokenB } = await createTestUser({ diet: 'veg', city: 'Bengaluru' });

    const menu = await getMenu(userA, 'R001');
    const safeDish = menu.dishes.find((d) => d.allowed);
    await addToCart(userA, safeDish.id, 1);
    const preview = await previewOrder(userA);
    const order = await placeOrder(userA, preview.confirmation_id);

    // Per-user isolation: userB cannot track or cancel userA's order
    const trackB = await api('GET', `/api/orders/${order.order_id}`, { token: tokenB });
    assert.equal(trackB.status, 404);
    const cancelB = await api('POST', `/api/orders/${order.order_id}/cancel`, { token: tokenB });
    assert.equal(cancelB.status, 404);

    // Timestamp-derived progression
    const placedAt = new Date(order.placed_at);
    assert.equal(deriveOrderStatus({ placedAt, etaMinutes: 30 }, new Date(placedAt.getTime() + 30_000)), 'PLACED');
    assert.equal(deriveOrderStatus({ placedAt, etaMinutes: 30 }, new Date(placedAt.getTime() + 90_000)), 'ACCEPTED');
    assert.equal(deriveOrderStatus({ placedAt, etaMinutes: 30 }, new Date(placedAt.getTime() + 5 * 60_000)), 'PREPARING');
    assert.equal(deriveOrderStatus({ placedAt, etaMinutes: 30 }, new Date(placedAt.getTime() + 20 * 60_000)), 'OUT_FOR_DELIVERY');
    assert.equal(deriveOrderStatus({ placedAt, etaMinutes: 30 }, new Date(placedAt.getTime() + 35 * 60_000)), 'DELIVERED');

    // Cannot cancel once PREPARING
    await assert.rejects(
      () => cancelOrder(userA, order.order_id, new Date(placedAt.getTime() + 5 * 60_000)),
      (err) => err.code === 'ORDER_CANNOT_CANCEL'
    );

    // Can cancel while PLACED
    const cancelled = await api('POST', `/api/orders/${order.order_id}/cancel`, { token: tokenA });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.status, 'CANCELLED');
  });
});
