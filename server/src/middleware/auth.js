import { verifyToken, getProfile } from '../services/authService.js';
import { ServiceError } from '../services/errors.js';

export function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice(7).trim();
  return token || null;
}

export async function requireAuth(req, res, next) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new ServiceError(
        'UNAUTHORIZED',
        'Missing Bearer authentication token.',
        'Include an Authorization: Bearer <token> header.',
        401
      );
    }
    const { userId } = verifyToken(token);
    const user = await getProfile(userId);
    req.user = user;
    req.userId = user.id;
    next();
  } catch (err) {
    if (err instanceof ServiceError) {
      const status = err.code === 'USER_NOT_FOUND' ? 401 : err.status;
      return res.status(status).json(err.toJSON());
    }
    return next(err);
  }
}
