import { Router } from 'express';
import {
  signup,
  login,
  createEvalToken,
  getProfile,
  updateProfile,
} from '../services/authService.js';
import { requireAuth } from '../middleware/auth.js';

export const authRouter = Router();

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

authRouter.post(
  '/auth/signup',
  asyncHandler(async (req, res) => {
    const result = await signup(req.body);
    res.status(201).json(result);
  })
);

authRouter.post(
  '/auth/login',
  asyncHandler(async (req, res) => {
    const result = await login(req.body);
    res.json(result);
  })
);

authRouter.post(
  '/eval/token',
  asyncHandler(async (req, res) => {
    const { token } = await createEvalToken(req.body);
    res.status(201).json({ token });
  })
);

authRouter.get(
  '/profile',
  requireAuth,
  asyncHandler(async (req, res) => {
    const profile = await getProfile(req.userId);
    res.json(profile);
  })
);

authRouter.put(
  '/profile',
  requireAuth,
  asyncHandler(async (req, res) => {
    const profile = await updateProfile(req.userId, req.body);
    res.json(profile);
  })
);
