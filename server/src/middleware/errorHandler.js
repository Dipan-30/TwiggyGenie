import { ServiceError } from '../services/errors.js';

export function errorHandler(err, req, res, _next) {
  if (err instanceof ServiceError) {
    return res.status(err.status).json(err.toJSON());
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({
      code: 'INVALID_JSON',
      message: 'Request body is not valid JSON.',
      suggestion: 'Check your JSON payload syntax and try again.',
    });
  }
  console.error('Unhandled error:', err);
  return res.status(500).json({
    code: 'INTERNAL_ERROR',
    message: 'Something went wrong on the server.',
    suggestion: 'Please try again in a moment.',
  });
}
