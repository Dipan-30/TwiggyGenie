import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User, Cart, Confirmation, Order } from '../src/models/index.js';

describe('Phase 3: Stateless Streamable HTTP /mcp server', () => {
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

  async function createEvalClient({ diet = 'veg', allergens = [], city = 'Bengaluru', budget = 1500 } = {}) {
    const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diet, allergens, city, budget }),
    });
    const { token } = await tokRes.json();

    const profRes = await fetch(`${baseUrl}/api/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const profile = await profRes.json();
    createdUserIds.push(profile.id);

    const client = new Client({ name: 'phase3-test-client', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    });
    await client.connect(transport);
    return { client, transport, profile, token };
  }

  test('/mcp rejects missing and invalid bearer tokens with 401', async () => {
    const noAuth = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(noAuth.status, 401);

    const badAuth = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid.jwt.token',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(badAuth.status, 401);
  });

  test('MCP exposes all 8 tools with input & output schemas and executes full order lifecycle', async () => {
    const { client, transport } = await createEvalClient({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 1500,
    });

    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      assert.deepEqual(names, [
        'add_to_cart',
        'cancel_order',
        'get_menu',
        'place_order',
        'preview_order',
        'search_restaurants',
        'track_order',
        'view_cart',
      ]);

      for (const tool of tools) {
        assert.ok(tool.inputSchema, `${tool.name} missing inputSchema`);
        assert.ok(tool.outputSchema, `${tool.name} missing outputSchema`);
      }

      const addTool = tools.find((t) => t.name === 'add_to_cart');
      assert.ok(addTool.description.includes('0'));

      // 1. Search
      const searchRes = await client.callTool({
        name: 'search_restaurants',
        arguments: { cuisine: 'South Indian', veg: true },
      });
      assert.equal(searchRes.isError, undefined);
      assert.ok(searchRes.structuredContent.restaurants.length > 0);
      assert.equal('description' in searchRes.structuredContent.restaurants[0], false);

      // 2. Get menu R001
      const menuRes = await client.callTool({
        name: 'get_menu',
        arguments: { restaurant_id: 'R001' },
      });
      const safeDish = menuRes.structuredContent.dishes.find((d) => d.allowed);
      const blockedDish = menuRes.structuredContent.dishes.find((d) => d.blocked);
      assert.ok(safeDish);
      assert.ok(blockedDish);

      // 3. Blocked dish returns structured error
      const blockedRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: blockedDish.id, quantity: 1 },
      });
      assert.equal(blockedRes.isError, true);
      const errJson = JSON.parse(blockedRes.content[0].text);
      assert.equal(errJson.code, 'DIET_OR_ALLERGEN_BLOCKED');
      assert.ok(errJson.message);
      assert.ok(errJson.suggestion);

      // 4. Add safe dish (2x), view cart, preview, place, track, cancel
      const addRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: safeDish.id, quantity: 2 },
      });
      assert.equal(addRes.structuredContent.items[0].quantity, 2);

      const cartRes = await client.callTool({ name: 'view_cart', arguments: {} });
      assert.equal(cartRes.structuredContent.total, safeDish.price * 2);

      const previewRes = await client.callTool({ name: 'preview_order', arguments: {} });
      const confirmationId = previewRes.structuredContent.confirmation_id;
      assert.ok(confirmationId);

      const placeRes = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: confirmationId },
      });
      const orderId = placeRes.structuredContent.order_id;
      assert.equal(placeRes.structuredContent.status, 'PLACED');

      const trackRes = await client.callTool({
        name: 'track_order',
        arguments: { order_id: orderId },
      });
      assert.equal(trackRes.structuredContent.order_id, orderId);

      const cancelRes = await client.callTool({
        name: 'cancel_order',
        arguments: { order_id: orderId },
      });
      assert.equal(cancelRes.structuredContent.status, 'CANCELLED');
    } finally {
      await transport.close();
    }
  });
});
