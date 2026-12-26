import { Router } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { requireAuth } from '../middleware/auth.js';
import { createMcpServer } from '../mcp/mcpServer.js';
import { normalizeAllergens } from '../services/safety.js';

export const mcpRouter = Router();

mcpRouter.use(requireAuth);

function parseSessionAllergensHeader(req) {
  const raw = req.headers['x-session-allergens'];
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return normalizeAllergens(parsed);
  } catch {
    return normalizeAllergens(raw.split(','));
  }
}

mcpRouter.post('/', async (req, res, next) => {
  const extraAllergens = parseSessionAllergensHeader(req);
  const server = createMcpServer(req.user, { extraAllergens });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    if (!res.headersSent) {
      next(err);
    }
  }
});

function methodNotAllowed(_req, res) {
  res.status(405).json({
    jsonrpc: '2.0',
    error: {
      code: -32000,
      message: 'Method not allowed in stateless MCP mode. Use POST /mcp.',
    },
    id: null,
  });
}

mcpRouter.get('/', methodNotAllowed);
mcpRouter.delete('/', methodNotAllowed);
