import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { User } from '../models/index.js';
import { env } from '../config/env.js';
import { VALID_CITIES, VALID_DIETS, getCityCenterAddress } from '../config/cities.js';
import { ServiceError } from './errors.js';

const BCRYPT_ROUNDS = 10;

const addressSchema = z.object({
  text: z.string().trim().min(2).max(200),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

const allergensSchema = z
  .array(z.string().trim().toLowerCase().min(1))
  .default([])
  .transform((list) => [...new Set(list)]);

const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(6).max(128),
  city: z.enum(VALID_CITIES),
  diet: z.enum(VALID_DIETS).default('veg'),
  allergens: allergensSchema,
  budget: z.number().min(0).default(1000),
  address: addressSchema.optional(),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

const evalTokenSchema = z.object({
  diet: z.enum(VALID_DIETS),
  allergens: allergensSchema,
  city: z.enum(VALID_CITIES),
  budget: z.number().min(0).default(1000),
});

const profileUpdateSchema = z
  .object({
    city: z.enum(VALID_CITIES).optional(),
    diet: z.enum(VALID_DIETS).optional(),
    allergens: z
      .array(z.string().trim().toLowerCase().min(1))
      .transform((list) => [...new Set(list)])
      .optional(),
    budget: z.number().min(0).optional(),
    address: addressSchema.optional(),
  })
  .strict();

function parseInput(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) {
    const detail = result.error.issues
      .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
      .join('; ');
    throw new ServiceError('VALIDATION_ERROR', detail, 'Check the request fields and try again.', 400);
  }
  return result.data;
}

export function toSafeUser(user) {
  return {
    id: String(user._id),
    email: user.email,
    city: user.city,
    diet: user.diet,
    allergens: user.allergens || [],
    budget: user.budget,
    address: {
      text: user.address.text,
      lat: user.address.lat,
      lng: user.address.lng,
    },
  };
}

export function signToken(user) {
  return jwt.sign({ sub: String(user._id) }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
  });
}

export function verifyToken(token) {
  try {
    const payload = jwt.verify(token, env.jwtSecret);
    if (!payload?.sub) {
      throw new Error('Missing subject');
    }
    return { userId: String(payload.sub) };
  } catch {
    throw new ServiceError(
      'UNAUTHORIZED',
      'Invalid or expired authentication token.',
      'Log in again or request a fresh token from /api/eval/token.',
      401
    );
  }
}

export async function signup(input) {
  const data = parseInput(signupSchema, input);
  const existing = await User.findOne({ email: data.email }).lean();
  if (existing) {
    throw new ServiceError(
      'EMAIL_TAKEN',
      'An account with this email already exists.',
      'Log in instead or use a different email address.',
      409
    );
  }

  const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);
  const address = data.address || getCityCenterAddress(data.city);

  const user = await User.create({
    email: data.email,
    passwordHash,
    city: data.city,
    diet: data.diet,
    allergens: data.allergens,
    budget: data.budget,
    address,
  });

  return { token: signToken(user), user: toSafeUser(user) };
}

export async function login(input) {
  const data = parseInput(loginSchema, input);
  const user = await User.findOne({ email: data.email });
  if (!user) {
    throw new ServiceError(
      'INVALID_CREDENTIALS',
      'Email or password is incorrect.',
      'Check your email and password and try again.',
      401
    );
  }

  const match = await bcrypt.compare(data.password, user.passwordHash);
  if (!match) {
    throw new ServiceError(
      'INVALID_CREDENTIALS',
      'Email or password is incorrect.',
      'Check your email and password and try again.',
      401
    );
  }

  return { token: signToken(user), user: toSafeUser(user) };
}

export async function createEvalToken(input) {
  const data = parseInput(evalTokenSchema, input);
  const id = crypto.randomUUID();
  const email = `eval-${id}@twiggy-genie.local`;
  const passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), BCRYPT_ROUNDS);
  const address = getCityCenterAddress(data.city);

  const user = await User.create({
    email,
    passwordHash,
    city: data.city,
    diet: data.diet,
    allergens: data.allergens,
    budget: data.budget,
    address,
  });

  return { token: signToken(user), user: toSafeUser(user) };
}

export async function getProfile(userId) {
  const user = await User.findById(userId).lean();
  if (!user) {
    throw new ServiceError('USER_NOT_FOUND', 'User account not found.', 'Log in again.', 404);
  }
  return toSafeUser(user);
}

export async function updateProfile(userId, input) {
  const data = parseInput(profileUpdateSchema, input);
  const user = await User.findById(userId);
  if (!user) {
    throw new ServiceError('USER_NOT_FOUND', 'User account not found.', 'Log in again.', 404);
  }

  if (data.city !== undefined) {
    user.city = data.city;
    if (!data.address) {
      user.address = getCityCenterAddress(data.city);
    }
  }
  if (data.address !== undefined) user.address = data.address;
  if (data.diet !== undefined) user.diet = data.diet;
  if (data.allergens !== undefined) user.allergens = data.allergens;
  if (data.budget !== undefined) user.budget = data.budget;

  await user.save();
  return toSafeUser(user);
}
