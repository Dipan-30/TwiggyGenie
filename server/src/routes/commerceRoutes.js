import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { searchRestaurants, getMenu } from '../services/restaurantService.js';
import { viewCart, addToCart, clearCart } from '../services/cartService.js';
import {
  previewOrder,
  placeOrder,
  trackOrder,
  listOrders,
  cancelOrder,
} from '../services/orderService.js';

export const commerceRouter = Router();

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

commerceRouter.use(requireAuth);

commerceRouter.get(
  '/restaurants',
  asyncHandler(async (req, res) => {
    const filters = {
      cuisine: req.query.cuisine,
      veg: req.query.veg === 'true' ? true : undefined,
      max_price: req.query.max_price !== undefined ? Number(req.query.max_price) : undefined,
      price_band: req.query.price_band !== undefined ? Number(req.query.price_band) : undefined,
      min_rating: req.query.min_rating !== undefined ? Number(req.query.min_rating) : undefined,
      max_eta: req.query.max_eta !== undefined ? Number(req.query.max_eta) : undefined,
      max_spice: req.query.max_spice !== undefined ? Number(req.query.max_spice) : undefined,
      text: req.query.text,
      limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
    };
    const result = await searchRestaurants(req.user, filters);
    res.json(result);
  })
);

commerceRouter.get(
  '/restaurants/:id/menu',
  asyncHandler(async (req, res) => {
    const result = await getMenu(req.user, req.params.id);
    res.json(result);
  })
);

commerceRouter.get(
  '/cart',
  asyncHandler(async (req, res) => {
    const cart = await viewCart(req.user);
    res.json(cart);
  })
);

commerceRouter.post(
  '/cart/items',
  asyncHandler(async (req, res) => {
    const { dish_id: dishId, quantity } = req.body || {};
    const cart = await addToCart(req.user, dishId, quantity);
    res.json(cart);
  })
);

commerceRouter.delete(
  '/cart',
  asyncHandler(async (req, res) => {
    const cart = await clearCart(req.userId);
    res.json(cart);
  })
);

commerceRouter.post(
  '/orders/preview',
  asyncHandler(async (req, res) => {
    const preview = await previewOrder(req.user, {
      maxTotal: req.body?.max_total,
    });
    res.json(preview);
  })
);

commerceRouter.get(
  '/orders',
  asyncHandler(async (req, res) => {
    const orders = await listOrders(req.user);
    res.json({ orders });
  })
);

commerceRouter.post(
  '/orders',
  asyncHandler(async (req, res) => {
    const order = await placeOrder(req.user, req.body?.confirmation_id);
    res.status(201).json(order);
  })
);

commerceRouter.get(
  '/orders/:id',
  asyncHandler(async (req, res) => {
    const order = await trackOrder(req.user, req.params.id);
    res.json(order);
  })
);

commerceRouter.post(
  '/orders/:id/cancel',
  asyncHandler(async (req, res) => {
    const order = await cancelOrder(req.user, req.params.id);
    res.json(order);
  })
);
