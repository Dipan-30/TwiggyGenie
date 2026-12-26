import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User, Cart, Confirmation, Order, AgentSession } from '../src/models/index.js';
import { extractSessionAllergens, isClearConfirmation } from '../src/agent/allergenParser.js';

describe('Phase 4: Genie agent, session allergens, and confirmation gate', () => {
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
        AgentSession.deleteMany({ userId: { $in: createdUserIds } }),
        User.deleteMany({ _id: { $in: createdUserIds } }),
      ]);
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await disconnectDb();
  });

  async function createUser(profile = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 1000 }) {
    const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profile),
    });
    const { token } = await tokRes.json();
    const profRes = await fetch(`${baseUrl}/api/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const user = await profRes.json();
    createdUserIds.push(user.id);
    return { token, user };
  }

  test('Allergen parser and confirmation detector handle session restrictions and yes replies', () => {
    assert.deepEqual(extractSessionAllergens('No peanuts please'), ['peanut']);
    assert.deepEqual(extractSessionAllergens('I am allergic to soy and dairy'), ['soy', 'dairy']);
    assert.deepEqual(extractSessionAllergens('Remove my peanut allergy'), []);
    assert.equal(isClearConfirmation('yes'), true);
    assert.equal(isClearConfirmation('Confirm'), true);
    assert.equal(isClearConfirmation('no thanks'), false);
  });

  test('Agent records session allergens, never calls place_order directly, and places only on explicit confirm', async () => {
    const { token, user } = await createUser({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 1500,
    });

    const res1 = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        message:
          'I am allergic to soy. Check menu of R001, add 1 safe veg dish to my cart, and preview the order.',
      }),
    });
    assert.equal(res1.status, 200);
    const turn1 = await res1.json();

    assert.ok(turn1.sessionAllergens.includes('soy'));
    assert.equal(turn1.toolCalls.some((t) => t.name === 'place_order'), false);
    assert.ok(turn1.preview?.confirmation_id);

    // Confirm no order placed yet
    assert.equal(await Order.countDocuments({ userId: user.id }), 0);

    // Now user replies "yes" -> server executes place_order
    const res2 = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message: 'yes' }),
    });
    assert.equal(res2.status, 200);
    const turn2 = await res2.json();
    assert.ok(turn2.order?.order_id);
    assert.equal(turn2.order.status, 'PLACED');
    assert.equal(await Order.countDocuments({ userId: user.id }), 1);
  });
});
