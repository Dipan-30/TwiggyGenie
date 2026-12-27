import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { searchRestaurants, getMenu } from '../services/restaurantService.js';
import { addToCart, viewCart } from '../services/cartService.js';
import {
  previewOrder,
  placeOrder,
  trackOrder,
  cancelOrder,
} from '../services/orderService.js';
import { ServiceError } from '../services/errors.js';

const restaurantSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  accepting_orders: z.boolean(),
  open_status_reason: z.string().nullable(),
  price_band: z.number(),
  travel_minutes: z.number(),
});

const dishSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  eta_minutes: z.number(),
  rating: z.number(),
  allowed: z.boolean(),
  blocked: z.boolean(),
  block_reasons: z.array(z.string()),
});

const cartOutputSchema = z.object({
  restaurant: z
    .object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      is_open: z.boolean(),
      open_hours: z.string(),
    })
    .nullable(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      unit_price: z.number(),
      line_total: z.number(),
      veg_type: z.string(),
      jain_friendly: z.boolean(),
      allergens: z.array(z.string()),
      prep_minutes: z.number(),
      allowed: z.boolean(),
      blocked: z.boolean(),
      block_reasons: z.array(z.string()),
    })
  ),
  subtotal: z.number(),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  warnings: z.array(z.string()),
});

const addressSchema = z.object({
  text: z.string(),
  lat: z.number(),
  lng: z.number(),
});

const orderOutputSchema = z.object({
  order_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  status: z.enum([
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
  ]),
  can_cancel: z.boolean(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      unit_price: z.number(),
      line_total: z.number(),
    })
  ),
  total: z.number(),
  eta_minutes: z.number(),
  address: addressSchema,
  placed_at: z.union([z.string(), z.date()]),
  cancelled_at: z.union([z.string(), z.date()]).nullable(),
});

function toToolSuccess(data) {
  const plain = JSON.parse(JSON.stringify(data));
  return {
    content: [{ type: 'text', text: JSON.stringify(plain) }],
    structuredContent: plain,
  };
}

function toToolError(err) {
  const payload =
    err instanceof ServiceError
      ? err.toJSON()
      : {
          code: 'INTERNAL_ERROR',
          message: err?.message || 'Unexpected server error.',
          suggestion: 'Try again or adjust your parameters.',
        };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  };
}

async function runTool(fn) {
  try {
    const result = await fn();
    return toToolSuccess(result);
  } catch (err) {
    return toToolError(err);
  }
}

export function createMcpServer(user, { extraAllergens = [] } = {}) {
  const server = new McpServer({
    name: 'twiggy-genie',
    version: '1.0.0',
  });

  server.registerTool(
    'search_restaurants',
    {
      description:
        'Search restaurants and dishes in the user city with optional filters (cuisine, veg, max_price, price_band, min_rating, max_eta, min_spice for spicy e.g. 3-5, max_spice for mild e.g. 0-2, text). Marks dishes blocked by user diet or allergens.',
      inputSchema: {
        cuisine: z.string().optional(),
        veg: z.boolean().optional(),
        max_price: z.number().nonnegative().optional(),
        price_band: z.number().int().min(1).max(4).optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta: z.number().positive().optional(),
        min_spice: z.number().int().min(0).max(5).optional(),
        max_spice: z.number().int().min(0).max(5).optional(),
        text: z.string().optional(),
        limit: z.number().int().min(1).max(25).optional(),
      },
      outputSchema: {
        restaurants: z.array(
          restaurantSummarySchema.extend({
            safe_dish_count: z.number(),
            matching_dishes: z.array(dishSchema),
          })
        ),
        total_matches: z.number(),
      },
    },
    (args) => runTool(() => searchRestaurants(user, args, extraAllergens))
  );

  server.registerTool(
    'get_menu',
    {
      description:
        'Get the full menu for a restaurant by restaurant_id (e.g. R001) in the user city. Marks dishes blocked by user diet or allergens.',
      inputSchema: {
        restaurant_id: z.string().min(1),
      },
      outputSchema: {
        restaurant: restaurantSummarySchema,
        dishes: z.array(dishSchema),
      },
    },
    ({ restaurant_id }) => runTool(() => getMenu(user, restaurant_id, extraAllergens))
  );

  server.registerTool(
    'add_to_cart',
    {
      description:
        'Sets the exact quantity of a dish in the user cart; passing quantity 0 removes that dish. Use this to add dishes, change quantities (e.g. "make it two"), or swap dishes.',
      inputSchema: {
        dish_id: z.string().min(1),
        quantity: z.number().int().min(0),
      },
      outputSchema: cartOutputSchema.shape,
    },
    ({ dish_id, quantity }) => runTool(() => addToCart(user, dish_id, quantity, extraAllergens))
  );

  server.registerTool(
    'view_cart',
    {
      description: 'View the current user cart, item prices, total, ETA, and any warnings.',
      inputSchema: {},
      outputSchema: cartOutputSchema.shape,
    },
    () => runTool(() => viewCart(user, extraAllergens))
  );

  server.registerTool(
    'preview_order',
    {
      description:
        'Validate the current cart, optionally enforce a hard max_total limit, and create a single-use 5-minute confirmation_id bound to user, cart, address, and total.',
      inputSchema: {
        max_total: z.number().positive().optional(),
      },
      outputSchema: {
        confirmation_id: z.string(),
        expires_at: z.string(),
        restaurant: z.object({
          id: z.string(),
          name: z.string(),
          cuisine: z.string(),
        }),
        items: z.array(
          z.object({
            dish_id: z.string(),
            name: z.string(),
            quantity: z.number(),
            unit_price: z.number(),
            line_total: z.number(),
          })
        ),
        total: z.number(),
        eta_minutes: z.number(),
        address: addressSchema,
        warnings: z.array(z.string()),
      },
    },
    ({ max_total }) =>
      runTool(() => previewOrder(user, { maxTotal: max_total, extraAllergens }))
  );

  server.registerTool(
    'place_order',
    {
      description:
        'Place an order using a valid confirmation_id from preview_order. Orders above Rs 2000 require a second confirmation with the returned confirmation_id.',
      inputSchema: {
        confirmation_id: z.string().min(1),
      },
      outputSchema: orderOutputSchema.shape,
    },
    ({ confirmation_id }) =>
      runTool(() => placeOrder(user, confirmation_id, { extraAllergens }))
  );

  server.registerTool(
    'track_order',
    {
      description: 'Check live status and details of an order by order_id.',
      inputSchema: {
        order_id: z.string().min(1),
      },
      outputSchema: orderOutputSchema.shape,
    },
    ({ order_id }) => runTool(() => trackOrder(user, order_id))
  );

  server.registerTool(
    'cancel_order',
    {
      description: 'Cancel an order by order_id while its status is PLACED or ACCEPTED.',
      inputSchema: {
        order_id: z.string().min(1),
      },
      outputSchema: orderOutputSchema.shape,
    },
    ({ order_id }) => runTool(() => cancelOrder(user, order_id))
  );

  return server;
}
