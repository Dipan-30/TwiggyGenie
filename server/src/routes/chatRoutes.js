import { Router } from 'express';
import { requireAuth, extractBearerToken } from '../middleware/auth.js';
import {
  getOrCreateSession,
  resetSession,
  runAgentTurn,
  confirmOrderViaMcp,
} from '../agent/genieAgent.js';
import { env } from '../config/env.js';
import { ServiceError } from '../services/errors.js';

export const chatRouter = Router();

chatRouter.use(requireAuth);

function getBaseUrl(req) {
  const port = req.socket?.localPort || env.port;
  return `http://127.0.0.1:${port}`;
}

function sendSse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

chatRouter.get('/chat/session', async (req, res, next) => {
  try {
    const session = await getOrCreateSession(req.userId);
    res.json({
      messages: session.messages,
      sessionAllergens: session.sessionAllergens,
      latestPreview: session.latestPreview,
    });
  } catch (err) {
    next(err);
  }
});

chatRouter.post('/chat/reset', async (req, res, next) => {
  try {
    const session = await resetSession(req.userId);
    res.json({
      messages: session.messages,
      sessionAllergens: session.sessionAllergens,
      latestPreview: session.latestPreview,
    });
  } catch (err) {
    next(err);
  }
});

chatRouter.post('/chat/confirm', async (req, res, next) => {
  try {
    const authToken = extractBearerToken(req);
    const result = await confirmOrderViaMcp({
      user: req.user,
      authToken,
      baseUrl: getBaseUrl(req),
      confirmationId: req.body?.confirmation_id,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

chatRouter.post('/chat', async (req, res, next) => {
  const message = String(req.body?.message || '').trim();
  if (!message) {
    return next(
      new ServiceError(
        'EMPTY_MESSAGE',
        'Please enter a message for Genie.',
        'Type what you would like to eat or ask about your order.',
        400
      )
    );
  }

  const wantsStream =
    req.body?.stream === true ||
    String(req.headers.accept || '').includes('text/event-stream');

  const authToken = extractBearerToken(req);
  const baseUrl = getBaseUrl(req);

  if (!wantsStream) {
    try {
      const result = await runAgentTurn({
        user: req.user,
        authToken,
        baseUrl,
        message,
      });
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  try {
    const result = await runAgentTurn({
      user: req.user,
      authToken,
      baseUrl,
      message,
      emit: (event, data) => sendSse(res, event, data),
    });
    sendSse(res, 'done', result);
    res.end();
  } catch (err) {
    const payload =
      err instanceof ServiceError
        ? err.toJSON()
        : {
            code: 'AGENT_ERROR',
            message: err?.message || 'Genie ran into an error.',
            suggestion: 'Please try again.',
          };
    sendSse(res, 'error', payload);
    res.end();
  }
});
