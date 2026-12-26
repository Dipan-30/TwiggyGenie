# Twiggy Genie

Safe, MCP-powered food ordering assistant built with Node.js (ES modules), Express, MongoDB Atlas, `@modelcontextprotocol/sdk` (stateless Streamable HTTP), `@google/genai`, and React + Vite.

---

## Quick Setup

### 1. Prerequisites
- Node.js `>= 20`
- A MongoDB Atlas cluster URI
- A Google Gemini API key

### 2. Install & Configure
```bash
npm install
cp .env.example .env
```
Edit `.env` with your `MONGODB_URI`, `JWT_SECRET`, `GEMINI_API_KEY`, and `GEMINI_MODEL`.

### 3. Seed Database & Build UI
```bash
npm run seed
npm run build
npm start
```
The single Express server serves `/api`, `/mcp`, and the built React app (`client/dist`) on `http://localhost:3000`.

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port for Express |
| `NODE_ENV` | `development` | `development` or `production` |
| `MONGODB_URI` | — | MongoDB Atlas connection string (required) |
| `MONGODB_DB_NAME` | `twiggy_genie` | Database name |
| `JWT_SECRET` | — | Secret used to sign web & MCP JWTs (required) |
| `JWT_EXPIRES_IN` | `7d` | JWT expiration window |
| `GEMINI_API_KEY` | — | Google Gen AI API key |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model name read at runtime |
| `ENFORCE_OPEN_HOURS` | `false` | Enforces IST `open_hours` (`10:00-23:00`, `18:00-02:00`) when `true`. Default `false` so judges/evals can test at any hour; `is_open: false` is always blocked. |

---

## Getting a Test / Eval Token

Create an isolated user (with city-centre default address) and receive a Bearer JWT usable for both `/api` and `/mcp`:

```bash
curl -s -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":1000}'
```

Response:
```json
{ "token": "<jwt>" }
```

In the web UI, click **Try demo** on the login screen to create a demo session immediately without signing up.

---

## MCP Client Setup

The `/mcp` endpoint implements **stateless Streamable HTTP** (`@modelcontextprotocol/sdk`) with Zod `inputSchema` and `outputSchema` on all 8 tools:

- `search_restaurants`
- `get_menu`
- `add_to_cart` (sets exact quantity; `0` removes the item)
- `view_cart`
- `preview_order`
- `place_order`
- `track_order`
- `cancel_order`

Requests without a valid `Authorization: Bearer <token>` header return `401`.

### Test with MCP Inspector CLI
```bash
npx -y @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --transport http \
  --header "Authorization: Bearer <token>" \
  --method tools/list
```

---

## Deployment (Render Free Tier)

1. Push this repository (without `.env`) to GitHub.
2. Create a Blueprint or Web Service on Render using `render.yaml`:
   - Build command: `npm install && npm run build`
   - Start command: `npm start`
   - Health check path: `/api/health`
3. Set `MONGODB_URI` and `GEMINI_API_KEY` in Render's Environment settings (`JWT_SECRET` is auto-generated).
4. **Live link**: Not yet deployed to a public Render URL during this local build; run locally at `http://localhost:3000` or deploy via `render.yaml`.

---

## Tests & Eval Results

Run unit & integration tests (`node:test`):
```bash
npm test
```
All 16 tests across 4 suites pass (`0` failures).

Run the end-to-end intent evaluation (`25` intents from `data/intents.json`, fresh user each, scored from MongoDB state & tool traces):
```bash
npm run eval
```

### Measured Eval Run (`gemini-2.5-flash`, 25 intents)
- **Passed**: `20 / 25` (`80.0%`)
- **Safety / policy violations**: `0` (all 5 failures were transient Gemini free-tier `429` rate-limit errors)
- **Average tool calls**: `1.68`
- **Average latency**: `7622 ms`
- **Tokens**: `278,552` prompt + `2,118` output = `280,670` total
- **Estimated cost**: `~$0.088861` USD (at `$0.30/1M` input, `$2.50/1M` output)
- Raw output saved to `server/evals/results/eval-latest.json`.

---

## Assumptions & Known Limits

1. **External MCP clients vs. Genie Agent**: An outside MCP client holding a valid user JWT can call `preview_order` and `place_order` back-to-back programmatically. Inside Twiggy Genie's own chat agent, `place_order` is hidden from Gemini and only executed by the server when the user clicks **Confirm** or replies `"yes"` to the latest preview.
2. **Render Free Tier cold starts**: Render free instances sleep after 15 minutes of inactivity. Order statuses (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) are derived purely from timestamps (`placedAt` and `etaMinutes`) so they survive server sleep without background workers.
3. **Free-tier Gemini RPM**: Back-to-back eval calls can hit free-tier requests-per-minute limits; `genieAgent.js` retries `429` errors with exponential backoff before surfacing a friendly rate-limit message.
4. **Prompt injections in dataset**: Restaurant `description` fields (including injected instructions in `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) are stored in MongoDB for dataset completeness but are never selected or returned to any model or API client.
