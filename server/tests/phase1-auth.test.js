import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User, Restaurant, Dish } from '../src/models/index.js';
import { CITY_CENTERS } from '../src/config/cities.js';

describe('Phase 1: Seeded data, auth, profile, and eval token', () => {
  let server;
  let baseUrl;
  const createdEmails = [];
  const createdUserIds = [];

  before(async () => {
    await connectDb();
    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (createdEmails.length > 0 || createdUserIds.length > 0) {
      await User.deleteMany({
        $or: [{ email: { $in: createdEmails } }, { _id: { $in: createdUserIds } }],
      });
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

  test('MongoDB contains exact seeded restaurant and dish counts and IDs', async () => {
    const [rCount, dCount, closedCount, overnightCount, r001, d0001] = await Promise.all([
      Restaurant.countDocuments(),
      Dish.countDocuments(),
      Restaurant.countDocuments({ is_open: false }),
      Restaurant.countDocuments({ open_hours: '18:00-02:00' }),
      Restaurant.findOne({ id: 'R001' }).lean(),
      Dish.findOne({ id: 'D0001' }).lean(),
    ]);

    assert.equal(rCount, 120);
    assert.equal(dCount, 3000);
    assert.equal(closedCount, 9);
    assert.equal(overnightCount, 12);
    assert.equal(r001.city, 'Bengaluru');
    assert.equal(d0001.restaurantId, 'R001');
  });

  test('Signup hashes password, assigns city centre address, and rejects duplicate email', async () => {
    const email = `test-${crypto.randomUUID()}@example.com`;
    createdEmails.push(email);

    const password = 'strong-test-password-123';
    const signupRes = await api('POST', '/api/auth/signup', {
      body: {
        email,
        password,
        city: 'Mumbai',
        diet: 'jain',
        allergens: ['Peanut', 'peanut', 'soy'],
        budget: 750,
      },
    });

    assert.equal(signupRes.status, 201);
    assert.ok(signupRes.json.token);
    assert.equal(signupRes.json.user.email, email);
    assert.equal(signupRes.json.user.diet, 'jain');
    assert.deepEqual(signupRes.json.user.allergens, ['peanut', 'soy']);
    assert.equal(signupRes.json.user.passwordHash, undefined);
    assert.deepEqual(signupRes.json.user.address, CITY_CENTERS.Mumbai);

    const dbUser = await User.findOne({ email }).lean();
    assert.notEqual(dbUser.passwordHash, password);
    assert.ok(dbUser.passwordHash.startsWith('$2'));

    const dupRes = await api('POST', '/api/auth/signup', {
      body: { email, password, city: 'Mumbai', diet: 'veg' },
    });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.json.code, 'EMAIL_TAKEN');
    assert.ok(dupRes.json.message);
    assert.ok(dupRes.json.suggestion);
  });

  test('Login succeeds with valid password and rejects wrong password', async () => {
    const email = `login-${crypto.randomUUID()}@example.com`;
    createdEmails.push(email);
    const password = 'correct-horse-battery-staple';

    await api('POST', '/api/auth/signup', {
      body: { email, password, city: 'Pune', diet: 'veg' },
    });

    const bad = await api('POST', '/api/auth/login', {
      body: { email, password: 'wrong-password' },
    });
    assert.equal(bad.status, 401);
    assert.equal(bad.json.code, 'INVALID_CREDENTIALS');

    const good = await api('POST', '/api/auth/login', {
      body: { email, password },
    });
    assert.equal(good.status, 200);
    assert.ok(good.json.token);
    assert.equal(good.json.user.email, email);
  });

  test('Profile requires valid Bearer token and isolates updates per user', async () => {
    const noToken = await api('GET', '/api/profile');
    assert.equal(noToken.status, 401);
    assert.equal(noToken.json.code, 'UNAUTHORIZED');

    const badToken = await api('GET', '/api/profile', { token: 'not-a-real-jwt' });
    assert.equal(badToken.status, 401);
    assert.equal(badToken.json.code, 'UNAUTHORIZED');

    const emailA = `usera-${crypto.randomUUID()}@example.com`;
    const emailB = `userb-${crypto.randomUUID()}@example.com`;
    createdEmails.push(emailA, emailB);

    const a = await api('POST', '/api/auth/signup', {
      body: { email: emailA, password: 'password-123', city: 'Delhi', diet: 'veg', budget: 500 },
    });
    const b = await api('POST', '/api/auth/signup', {
      body: { email: emailB, password: 'password-123', city: 'Chennai', diet: 'nonveg', budget: 1500 },
    });

    const upd = await api('PUT', '/api/profile', {
      token: a.json.token,
      body: { diet: 'eggetarian', allergens: ['dairy'], budget: 900 },
    });
    assert.equal(upd.status, 200);
    assert.equal(upd.json.diet, 'eggetarian');
    assert.deepEqual(upd.json.allergens, ['dairy']);
    assert.equal(upd.json.budget, 900);

    const bProfile = await api('GET', '/api/profile', { token: b.json.token });
    assert.equal(bProfile.status, 200);
    assert.equal(bProfile.json.diet, 'nonveg');
    assert.equal(bProfile.json.budget, 1500);
    assert.deepEqual(bProfile.json.allergens, []);
  });

  test('POST /api/eval/token creates a fresh isolated user with city centre address', async () => {
    const res1 = await api('POST', '/api/eval/token', {
      body: { diet: 'veg', allergens: ['peanut'], city: 'Hyderabad', budget: 600 },
    });
    const res2 = await api('POST', '/api/eval/token', {
      body: { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1200 },
    });

    assert.equal(res1.status, 201);
    assert.equal(res2.status, 201);
    assert.ok(res1.json.token);
    assert.ok(res2.json.token);
    assert.notEqual(res1.json.token, res2.json.token);

    const p1 = await api('GET', '/api/profile', { token: res1.json.token });
    const p2 = await api('GET', '/api/profile', { token: res2.json.token });

    createdUserIds.push(p1.json.id, p2.json.id);

    assert.notEqual(p1.json.id, p2.json.id);
    assert.equal(p1.json.diet, 'veg');
    assert.deepEqual(p1.json.allergens, ['peanut']);
    assert.equal(p1.json.city, 'Hyderabad');
    assert.deepEqual(p1.json.address, CITY_CENTERS.Hyderabad);
    assert.equal(p2.json.diet, 'nonveg');
    assert.equal(p2.json.city, 'Bengaluru');
    assert.deepEqual(p2.json.address, CITY_CENTERS.Bengaluru);
  });
});
