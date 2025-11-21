# Order Execution Engine (Mock + Devnet DEX)

A backend system for a Solana order execution engine that can either simulate or actually execute swaps on devnet/mainnet. It checks prices across Raydium and Meteora, routes to the best price, and executes trades while streaming status updates to clients via WebSockets.

## Deployment URIs

- **Backend** : Backend is Fastify + TS. Deployment Link : <https://order-execution-engine-hbfq.onrender.com>
- **Frontend** : Simple React + HTML Template for minimal Frontend Interpretation : <https://eterna-trade.vercel.app/>
- **Explore Solana Wallet Activity here** : <https://solscan.io/account/9ZayfaVkH6afggDSQhQAiW4SHQNaeUohxKqpb2dk1qV4?cluster=devnet>

## Tech Stack

- **Runtime:** Node.js (LTS)
- **Language:** TypeScript (Strict mode)
- **Framework:** Fastify v4+
- **Queue:** BullMQ
- **Database:** PostgreSQL (via Prisma ORM)
- **Cache/PubSub:** Redis (via ioredis)
- **Validation:** Zod
- **Testing:** Jest + Supertest
- **Logging:** Pino
- **Solana / DEX:** `@solana/web3.js`, `@raydium-io/raydium-sdk-v2`, `@meteora-ag/dynamic-amm-sdk`

## Architecture

### Components

1. **API Server (Fastify)**

   - `POST /api/orders/execute`: Creates orders and adds them to the execution queue
   - `WS /api/orders/execute?orderId={id}`: WebSocket endpoint for real-time order updates (same URL as HTTP, upgraded to WebSocket)
   - `GET /api/orders/:orderId`: Get order details
   - `GET /health`: Health check endpoint

2. **Worker Service (BullMQ)**

   - Processes order execution jobs
   - Updates order status in database
   - Publishes status events to Redis
   - Executes either `MockDexRouter` (mock mode) or `DexRouter` (devnet mode)

3. **Dex Routers**
   - `MockDexRouter`: simulates Raydium/Meteora quotes and swap execution
   - `DexRouter` (devnet): fetches real quotes from Raydium/Meteora and executes swaps on Solana devnet via a shared `SolanaClient`

## Project Structure

```zsh
order-execution-engine/
├── src/
│   ├── config/          # Environment configuration
│   ├── domain/          # Business logic (DEX routers, routing)
│   ├── infrastructure/  # Database, Redis, PubSub, Logger
│   ├── jobs/            # BullMQ queue and worker
│   ├── routes/          # HTTP and WebSocket routes
│   ├── types/           # TypeScript interfaces (orders, DEX router types)
│   ├── app.ts           # Fastify app setup
│   └── index.ts         # Entry point
├── tests/               # Integration tests
├── prisma/              # Database schema & Migrations Manager
├── docker-compose.yml   # PostgreSQL and Redis
├── package.json
└── tsconfig.json
```

## Getting Started

### Prerequisites

- Node.js (v18 or higher)
- Docker and Docker Compose
- npm or yarn

### Installation

- **Clone the repository and install dependencies:**

```bash
npm install
```

- **Start PostgreSQL and Redis:**

```bash
docker-compose up -d
```

- **Set up the database:**

```bash
# Generate Prisma client
npm run prisma:generate

# Run migrations
npm run prisma:migrate
```

- **Start the development server:**

```bash
npm run dev
```

The server will be available at `http://localhost:3000`

## Environment Variables

Create a `.env` file in the root directory (these are the **actual required variables** as enforced by `src/config/env.ts`):

```env
# Database
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/order_engine

# Redis
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_USERNAME=
REDIS_PASSWORD=

# Server
PORT=3000
NODE_ENV=development # one of: development | production | test

# Execution mode (one of: mock | devnet | mainnet)
# mock   -> use MockDexRouter (no real trades)
# devnet -> use DexRouter with Solana devnet
# mainnet -> use DexRouter with Solana mainnet (guarded by ALLOW_MAINNET)
EXECUTION_MODE=mock

# Solana / DEX config
SOLANA_CLUSTER=devnet          # devnet | mainnet
SOLANA_RPC_URL=https://api.devnet.solana.com/
SOLANA_WALLET_ADDRESS=...
# JSON array string of the secret key, e.g. "[1,2,3,...]"
SOLANA_WALLET_PRIVATE_KEY=[...]
RAYDIUM_POOL_ID_SOL_USDC=...
METEORA_POOL_PUBKEY_SOL_USDC=...
USDC_MINT=...
WSOL_MINT=So11111111111111111111111111111111111111112
```

> For safety, the `SolanaClient` refuses to run with `SOLANA_CLUSTER=mainnet` unless `ALLOW_MAINNET=yes` is set in the environment.

## API Documentation

### Create Order

**Endpoint:** `POST /api/orders/execute`

**Request Body (JSON):**

```json
{
  "tokenIn": "SOL",
  "tokenOut": "USDC",
  "amount": 10,
  "slippageBps": 100
}
```

**Fields:**

- `tokenIn` (string, required): e.g. `"SOL"` or `"USDC"`.
- `tokenOut` (string, required): e.g. `"USDC"` or `"SOL"`.
- `amount` (number, required): positive amount, e.g. `0.1`.
- `slippageBps` (integer, optional): slippage in basis points, min `1`, max `5000`. Defaults to `100` (1%) if omitted.

**Response:**

```json
{
  "orderId": "uuid-here"
}
```

### Get Order Details

**Endpoint:** `GET /api/orders/:orderId`

**Success Response (200):**

```json
{
  "id": "uuid-here",
  "status": "CONFIRMED",
  "tokenIn": "SOL",
  "tokenOut": "USDC",
  "amount": 10,
  "slippageBps": 100,
  "selectedDex": "raydium",
  "executionPrice": 9.98,
  "txHash": "transaction-hash",
  "failureReason": null,
  "retryCount": 0,
  "createdAt": "2025-01-01T00:00:00.000Z",
  "updatedAt": "2025-01-01T00:00:10.000Z"
}
```

**Error Responses:**

- `404` – `{ "error": "Order not found" }`
- `400` – Validation or other input errors (see global error shape below).

### WebSocket Connection

**Endpoint:** `WS /api/orders/execute?orderId={orderId}`

> There is also a secondary WebSocket route at `WS /orders/{orderId}`, which streams the same `update` payloads without the HTTP-upgrade pattern.

**Connection Message:**

```json
{
  "type": "connected",
  "data": {
    "message": "Subscribed to order {orderId}"
  }
}
```

**Update Messages:**

```json
{
  "type": "update",
  "data": {
    "orderId": "uuid-here",
    "status": "ROUTING",
    "data": {
      "stage": "routing",
      "dex": "raydium",
      "txHash": null,
      "error": null,
      "selectedDex": "raydium",
      "quotes": []
    },
    "timestamp": "2025-01-01T00:00:00.000Z"
  }
}
```

### Global error responses

All routes share a common error handler:

- **Validation errors (Zod or Fastify):**

  ```json
  {
    "error": "Validation Error",
    "details": [
      {
        "path": "amount",
        "message": "Amount must be positive"
      }
    ]
  }
  ```

- **Other errors (default):**

  ```json
  {
    "error": "Internal Server Error",
    "requestId": "auto-generated-request-id"
  }
  ```

**Update Payload (`data`) fields:**

- `orderId` (string): database order ID.
- `status` (enum): one of `PENDING | ROUTING | BUILDING | SUBMITTED | CONFIRMED | FAILED`.
- `data.stage` (string): canonical lifecycle stage, one of:
  - `pending` → `routing` → `building` → `submitted` → `confirmed` / `failed`
- `data.dex` / `data.selectedDex` (string, optional): `"raydium"` or `"meteora"`.
- `data.txHash` (string, optional): transaction signature when available.
- `data.error` (string, optional): human-readable error on failure.
- `data.quotes` (array, optional): normalized Raydium/Meteora quotes.
- `timestamp` (ISO string): when the event was emitted.

**WebSocket Error Example (missing `orderId` query param):**

```json
{
  "type": "error",
  "data": {
    "message": "orderId query parameter is required"
  }
}
```

## Order Flow

1. **PENDING**: Order created and added to queue (DB `status=PENDING`, WebSocket `stage='pending'`)
2. **ROUTING**: Fetching quotes from Raydium and Meteora (DB `ROUTING`, `stage='routing'`)
3. **BUILDING**: Selecting best DEX and building transaction (DB `BUILDING`, `stage='building'`)
4. **SUBMITTED**: Transaction sent to the network (DB `SUBMITTED`, `stage='submitted'`)
5. **CONFIRMED**: Transaction confirmed (DB `CONFIRMED`, `stage='confirmed'`, includes `txHash`)
6. **FAILED**: Any failure (DB `FAILED`, `stage='failed'`, includes error message)

The canonical lifecycle required by the assignment (pending → routing → building → submitted → confirmed/failed) is always carried in the WebSocket `data.stage` field, even if the DB enum is coarser.

## Testing

```bash
npm test            # Run all tests
npm run test:watch  # Watch mode
npm run test:coverage  # Coverage report
```

To run the integration test that covers the full order lifecycle, ensure Docker services are running, then:

```bash
docker-compose up -d
npm run prisma:generate
npm run prisma:migrate
npm test
```

## Simple React demo frontend

For the demo, there is a minimal React UI in `frontend/index.html`:

- It lets you enter:
  - API base URL (defaults to `http://localhost:3000`).
  - `tokenIn` / `tokenOut` (e.g. `SOL` → `USDC`).
  - `amount`.
  - `slippageBps` (basis points, e.g. `100` = 1%).
- It also lets you choose:
  - **Concurrent Orders** (1–5): the number of orders to submit in a single batch.
- For each batch submission, the UI:
  - Calls `POST /api/orders/execute` once per order (in parallel).
  - Opens a dedicated WebSocket connection for each order to `/api/orders/execute?orderId={id}`.
  - Renders **one Execution Status box per order**, each with its own:
    - lifecycle events (stage + DB status),
    - selected DEX,
    - error (if any),
    - final `txHash`,
    - and a per-order HTTP + WebSocket log stream.

To use it:

1. Start the backend (`npm run dev`) and the worker (`node dist/jobs/worker.js` after `npm run build`).
2. Open `frontend/index.html` directly in your browser (or serve it with any static file server).
3. Try a **single order** run (`Concurrent Orders = 1`) and watch the live logs and final transaction hash.
4. Then try a **multi-order batch** (e.g. `Concurrent Orders = 3–5`) to see multiple Execution Status boxes updating in parallel, each wired to its own WebSocket connection.

## Order Type Choice

This engine currently implements a **market order** flow: orders are executed immediately at the best available price across Raydium and Meteora based on quotes at submission time. It can be extended to **limit** and **sniper** orders by adding a trigger layer that watches on-chain prices or pool events and only enqueues a market-style execution job once the target price (limit) or launch/migration condition (sniper) is satisfied, while reusing the same routing, queue, and WebSocket infrastructure.

## How this maps to the assignment

### Option choice: real devnet execution vs mock

- I started from a **mock-only** setup (Option B) to get the architecture and WebSocket flow right, then added a **real devnet path** (Option A) behind `EXECUTION_MODE`.
- When `EXECUTION_MODE=devnet`, the worker uses `DexRouter` which:
  - Connects to Solana devnet via `SolanaClient`.
  - Uses Raydium and Meteora SDKs to fetch real quotes and execute real swaps.
- When I just want to test the architecture quickly or avoid touching devnet, I switch back to `EXECUTION_MODE=mock`, which uses the same queue and WebSocket flow but with simulated quotes/swaps.

### DEX routing (Raydium + Meteora)

- For each order, the worker builds a `BasicOrder` and calls `DexRouter.getQuotes(order)`:
  - `DexRouter` calls:
    - Raydium: `Raydium.load` → `liquidity.getPoolInfoFromRpc` → `liquidity.computeAmountOut`.
    - Meteora: `AmmImpl.create` → `sdk.getSwapQuote`.
  - Both are normalized into my unified `DexQuote` type (base-unit amounts, totalCost, fee, derived price).
- I then call `selectBestDex(order, quotes)` which simply picks the quote with the **lowest `totalCostBaseUnits`**, so the router is easy to reason about and test.
- The chosen `RouteDecision` flows into `executeSwap`, which dispatches to either the Raydium or Meteora branch.

### HTTP → WebSocket pattern

- The assignment asks for a **single endpoint** that handles both HTTP submission and WebSocket streaming.
- I use:
  - `POST /api/orders/execute` to create the order, enqueue a job, and return `{ orderId }`.
  - `WS /api/orders/execute?orderId={id}` on the same path for live updates (Fastify upgrades the connection based on method and headers).
- Internally:
  - `orders.ts` publishes `OrderUpdateEvent` messages via Redis Pub/Sub.
  - `websocket.ts` (and the WS handler in `orders.ts`) subscribes to those events and streams each state update to any connected clients.

### Concurrency, queue, and retries

- I used **BullMQ + Redis** to meet concurrent processing requirements:
  - Worker concurrency is set to **20**, so up to 20 orders can be processed in parallel.
  - The queue limiter is configured for **500 jobs per second**, which is comfortably above the assignment’s “10 concurrent / 100 orders per minute” target while still being safe for local/devnet use.
- Each job has:
  - Up to **3 attempts** with **exponential backoff**, which helps absorb transient Solana RPC / network issues on devnet.
  - Errors are surfaced back into the worker, which decides whether to let BullMQ retry or to mark the order as permanently failed.

### Status modelling and WebSocket lifecycle

- I explicitly model the assignment’s lifecycle:
  - `pending` → `routing` → `building` → `submitted` → `confirmed` / `failed`.
- Database enums are (`PENDING`, `ROUTING`, `BUILDING`, `SUBMITTED`, `CONFIRMED`, `FAILED`), while I still treat the WebSocket `data.stage` as the **canonical lifecycle**:
  - `status=PENDING`, `stage='pending'` when the order is created.
  - `status=ROUTING`, `stage='routing'` while quotes are being fetched.
  - `status=BUILDING`, `stage='building'` while I select the best route and build the swap transaction.
  - `status=SUBMITTED`, `stage='submitted'` right after the transaction is sent and we have a `txHash`.
  - `status=CONFIRMED`, `stage='confirmed'` once the transaction is confirmed (includes `txHash` and `dex`).
  - `status=FAILED`, `stage='failed'` on any unrecoverable error, with a human-readable error string.

### Error handling and failure visibility

- All critical steps are wrapped in `try/catch` in the worker:
  - Quote fetching (`getQuotes`), routing decision, and swap execution (`executeSwap`).
- On any error:
  - I log structured context (orderId, dex, error) via Pino.
  - I update DB status to `FAILED`.
  - I emit a WebSocket `update` event with `stage='failed'` and `data.error` set to the message.
- This setup makes it easy to debug issues like:
  - No route available.
  - Slippage too tight or price moved.
  - RPC timeouts / flaky devnet.

### How I would extend to limit and sniper orders

- I treat the current implementation as a **market execution engine** behind a queue.
- To support **limit orders**, I would:
  - Store a desired limit price in the DB.
  - Add a separate watcher (timer or on-chain listener) that:
    - Polls quote prices.
    - Enqueues a market-style execution job once the limit condition is met.
- For **sniper orders**, I would:
  - Watch for new token launches or pool migrations (e.g. by listening to Meteora/Raydium program events or polling a registry).
  - As soon as a target token/pool appears, enqueue the same `BasicOrder` job using the existing routing and WebSocket machinery.

### Devnet usage and transaction verification

- When running with `EXECUTION_MODE=devnet`:
  - The engine uses the configured devnet wallet in `.env` to **actually send transactions**.
  - After a successful swap, I persist `txHash` on the order and emit it over WebSocket.
- To verify:
  - Copy the `txHash` from the WebSocket `confirmed` event or from the `GET /api/orders/:orderId` response.
  - Open a Solana explorer (e.g. `https://explorer.solana.com?cluster=devnet`) and paste the hash to see proof of the trade.

### Testing and Postman/Insomnia usage

- I wrote Jest tests that cover the core areas the assignment cares about:
  - **Routing logic and mock DEX behaviour** (`routing.test.ts`): I verify that `selectBestDex` picks the cheapest quote and that `MockDexRouter` returns quotes for both Raydium and Meteora and can execute a swap end-to-end.
  - **Queue behaviour and retries** (`queue-behaviour.test.ts`): I assert that the execution queue is configured with 3 attempts and exponential backoff and that `addOrderJob` forwards the `jobId` and surfaces errors.
  - **Worker configuration** (`worker-config.test.ts`): I assert that the worker is created with concurrency 20 and a BullMQ limiter of 500 jobs per second.
  - **End-to-end order flow** (`order-flow.e2e.test.ts`): I spin up the Fastify app and worker, submit real HTTP orders, and assert that WebSocket clients see the expected lifecycle stages and terminal states.
- To exercise the API manually with Postman or Insomnia, I:
  - Configure the base URL (e.g. `http://localhost:3000`).
  - Create requests for:
    - `POST /api/orders/execute` (JSON body with `tokenIn`, `tokenOut`, `amount`, `slippageBps`).
    - `GET /api/orders/:orderId` to fetch the final status.
  - Use the WebSocket client in Postman/Insomnia (or the React demo frontend) to connect to `ws://localhost:3000/api/orders/execute?orderId={id}` and watch the order lifecycle messages.

## Execution Modes and Core Data Structures

### Execution modes

- **mock** (`EXECUTION_MODE=mock`): uses `MockDexRouter` to simulate quotes and swaps with realistic delays, small price differences, and randomized fees between Raydium and Meteora so the router is not biased toward a single DEX.
- **devnet** (`EXECUTION_MODE=devnet` with `SOLANA_CLUSTER=devnet`): uses `DexRouter` to fetch real quotes from Raydium/Meteora devnet pools and execute actual swaps using the configured Solana devnet wallet.
- **mainnet** (`EXECUTION_MODE=mainnet` with `SOLANA_CLUSTER=mainnet`): uses the same `DexRouter` path but points to mainnet RPC and pools; guarded by `ALLOW_MAINNET=yes` in `SolanaClient`.

In both modes, the worker operates on the same order/job types and WebSocket message shapes.

### Core types

Located in `src/types/DexRouterTypes.ts` and `src/types/MockDexRouterTypes.ts`:

```ts
// Minimal order payload used by the routers / worker
export interface BasicOrder {
  id: string; // DB order id
  tokenIn: string; // e.g. "SOL" or "USDC"
  tokenOut: string; // e.g. "USDC" or "SOL"
  amount: number; // human-readable amount (e.g. 0.1 SOL)
  side: "buy" | "sell"; // currently always "sell" for SOL->USDC
  slippageBps: number; // slippage in basis points (e.g. 100 = 1%)
  userWallet: string; // public key of wallet that executes the swap
  metadata?: Record<string, unknown>;
}

// Normalized DEX quote used for routing
export interface DexQuote {
  dex: "raydium" | "meteora";
  price: number;
  fee: number;
  totalCost: number;
  tokenInMint: string;
  tokenOutMint: string;
  amountInBaseUnits: bigint;
  expectedOutBaseUnits: bigint;
  feeAmountBaseUnits: bigint;
  totalCostBaseUnits: bigint;
  raw?: unknown; // raw SDK quote details
}

export interface RouteDecision {
  dex: "raydium" | "meteora";
  order: BasicOrder;
  bestQuote: DexQuote;
  allQuotes: DexQuote[];
}

export interface ExecutionResult {
  dex: "raydium" | "meteora";
  orderId: string;
  txHash: string;
  executionPrice: number;
  amountInBaseUnits: bigint;
  amountOutBaseUnits: bigint;
  slot?: number;
  blockTime?: number;
}
```

These are the main data structures you interact with when wiring new order types or additional DEXs: the API and DB stay simple, while routers work with normalized `BasicOrder`, `DexQuote`, routing decisions, and execution results.

## Development

### Database Management

```bash
# Open Prisma Studio (GUI for database)
npm run prisma:studio

# Create a new migration
npm run prisma:migrate

# Reset database
npx prisma migrate reset
```

### Logs

The application uses Pino for structured logging. In development, logs are formatted with `pino-pretty` for readability.

## Production Deployment

- Build the TypeScript code:

```bash
npm run build
```

- Start the server:

```bash
npm start
```

- Run the worker as a separate process:

```bash
node dist/jobs/worker.js
```

## Features

- ✅ Mock DEX price comparison (Raydium vs Meteora)
- ✅ Real devnet Raydium/Meteora integration (quotes + swaps via `DexRouter`)
- ✅ Best price routing
- ✅ Real-time order status updates via WebSocket (pending → routing → building → submitted → confirmed/failed)
- ✅ Redis Pub/Sub for event streaming
- ✅ BullMQ for job queue management
- ✅ Prisma ORM for database operations
- ✅ Zod validation
- ✅ Structured logging with Pino
- ✅ Global error handling
- ✅ Integration tests (Jest) and test setup
- ✅ Docker Compose setup
- ✅ Graceful shutdown
- ✅ TypeScript strict mode

## Performance

- **Worker Concurrency:** 20 concurrent jobs
- **Rate Limiting:** 500 jobs per second
- **Quote Delay:** ~10ms per DEX in mock mode (simulated)
- **Swap Execution:** ~200ms delay in mock mode (simulated)

## License

ISC
