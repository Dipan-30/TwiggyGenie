# Twiggy Genie — Architecture

## 1. System Overview

```mermaid
flowchart LR
  UI["React + Vite UI (client/dist)"] -->|"/api/* (REST + SSE)"| Express["Express App (server/src/app.js)"]
  ExtMCP["External MCP Client"] -->|"/mcp (Stateless Streamable HTTP)"| Express
  Express --> Auth["JWT Auth Middleware"]
  Auth --> Agent["Genie Agent (@google/genai)"]
  Agent -->|"/mcp (excludes place_order)"| MCP["MCP Server (8 Zod Tools)"]
  Express -->|"/api/*"| Services["Shared Domain Services"]
  MCP --> Services
  Services --> DB["MongoDB Atlas (Mongoose)"]
```

All business logic lives in `server/src/services/`. Express routes, MCP tools, and the Genie agent are thin adapters over those same services.

---

## 2. Data Model

- **User**: `email` (unique), `passwordHash` (bcrypt), `city`, `diet` (`veg` | `jain` | `eggetarian` | `nonveg`), `allergens` (`string[]`), `budget`, `address` (`{ text, lat, lng }`).
- **Restaurant**: `id` (`R001`–`R120`), `name`, `city`, `cuisine`, `description` (never returned to models), `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band`.
- **Dish**: `id` (`D0001`–`D3000`), `restaurantId` (indexed), `name`, `veg_type` (`veg` | `egg` | `nonveg`), `jain_friendly`, `spice_level` (`0`–`5`), `allergens`, `price`, `prep_minutes`, `rating`.
- **Cart**: One per user (`userId` unique), `restaurantId`, `items` (`[{ dishId, quantity }]`).
- **Confirmation**: `confirmationId` (unique), `userId`, `restaurantId`, `cartHash` (SHA-256), `items` snapshot, `address` snapshot, `total`, `etaMinutes`, `highValueStepConfirmed`, `expiresAt` (5 min), `consumedAt`.
- **Order**: `orderId` (unique), `userId`, `restaurantId`, `restaurantName`, `items` snapshot, `total`, `etaMinutes`, `address` snapshot, `placedAt`, `cancelledAt`, `confirmationId`.
- **AgentSession**: `userId`, `messages`, `sessionAllergens`, `latestPreview`.

---

## 3. Request Flows

1. **Auth & Isolation**: Every `/api` (except `/auth/*`, `/eval/token`, `/health`) and `/mcp` request passes through `requireAuth`, which verifies the Bearer JWT and scopes every database query by `req.userId`.
2. **Safety-First Commerce**:
   - `evaluateDishSafety` fails closed on any unknown `diet`, `veg_type`, or missing `allergens` array, combining `user.allergens` + `sessionAllergens`.
   - Enforced at `addToCart`, `previewOrder`, and `placeOrder`.
   - `ETA = max(dish.prep_minutes in cart) + round(haversineKm(user.address, restaurant) / 25 * 60)`.
   - Order status (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) is computed from `now - placedAt` and `etaMinutes` so server restarts or Render sleep never lose state.
3. **Genie Agent & Confirm Gate**:
   - Connects to `/mcp` using `@modelcontextprotocol/sdk` client, passing `X-Session-Allergens` (additive only).
   - Filters out `place_order` before sending tool declarations to Gemini.
   - Streams tool calls/results and preview cards to the UI via SSE.
   - Only the server executes `place_order` when the user clicks **Confirm** (`POST /api/chat/confirm`) or replies with an explicit `"yes"`/`"confirm"` to the latest preview.

---

## 4. Why `confirmation_id` Lives in Code & MongoDB

Prompts alone cannot prevent duplicate orders, price drift, or bypassed confirmations:
- `preview_order` snapshots the validated cart (`cartHash`), `address`, and `total` into MongoDB with a **5-minute `expiresAt`**.
- `place_order` verifies user ownership, non-expiration, and unchanged cart/address, then atomically marks `consumedAt` via `findOneAndUpdate` so a `confirmation_id` can never be replayed.
- For orders **above Rs 2000**, the first `place_order` consumes the initial ID, creates a second `Confirmation` with `highValueStepConfirmed: true`, places **nothing**, and returns `HIGH_VALUE_CONFIRMATION_REQUIRED` with the new ID.

---

## 5. How the Agent Decides to Ask vs. Act

- **Act immediately**: When the user provides enough signal (cuisine, dish, restaurant, budget, or order ID), Gemini calls MCP tools directly (`search_restaurants`, `get_menu`, `add_to_cart`, `preview_order`, `track_order`, `cancel_order`) capped at 8 steps per turn.
- **Ask one question**: When the request is underspecified (e.g., `"something nice"`) or context-free (`"make it two"` with an empty cart), the system prompt instructs Gemini to ask **exactly one** clarifying question without guessing or adding items.
- **Session restrictions**: Phrases like `"no peanuts"` or `"I am allergic to soy"` are parsed into `AgentSession.sessionAllergens` and enforced by MCP/services; attempts to remove profile allergies are ignored.
