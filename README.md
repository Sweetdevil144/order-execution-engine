# Order Execution Engine (Mock DEX)

A robust backend system for a Solana Order Execution Engine that simulates checking prices across two DEXs (Raydium and Meteora), routes to the best price, and executes trades while streaming status updates to clients via WebSockets.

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

## Architecture

### Components

1. **API Server (Fastify)**

   - `POST /api/orders/execute`: Creates orders and adds them to the execution queue
   - `WS /orders/:orderId`: WebSocket endpoint for real-time order updates
   - `GET /api/orders/:orderId`: Get order details
   - `GET /health`: Health check endpoint

2. **Worker Service (BullMQ)**

   - Processes order execution jobs
   - Updates order status in database
   - Publishes status events to Redis
   - Executes MockDexRouter logic

3. **MockDexRouter**
   - Simulates price quotes from Raydium and Meteora
   - Selects best DEX based on price
   - Simulates swap execution

## Project Structure

```zsh
order-execution-engine/
├── src/
│   ├── config/          # Environment configuration
│   ├── domain/          # Business logic (MockDexRouter)
│   ├── infrastructure/  # Database, Redis, PubSub, Logger
│   ├── jobs/            # BullMQ queue and worker
│   ├── routes/          # HTTP and WebSocket routes
│   ├── types/           # TypeScript interfaces
│   ├── app.ts           # Fastify app setup
│   └── index.ts         # Entry point
├── tests/               # Integration tests
├── prisma/              # Database schema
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

1. **Clone the repository and install dependencies:**

```bash
npm install
```

2. **Start PostgreSQL and Redis:**

```bash
docker-compose up -d
```

3. **Set up the database:**

```bash
# Generate Prisma client
npm run prisma:generate

# Run migrations
npm run prisma:migrate
```

4. **Start the development server:**

```bash
npm run dev
```

The server will be available at `http://localhost:3000`

## Environment Variables

Create a `.env` file in the root directory (already created):

```env
# Database
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/order_engine

# Redis
REDIS_HOST=localhost
REDIS_PORT=6379

# Server
PORT=3000
NODE_ENV=development
```

## API Documentation

### Create Order

**Endpoint:** `POST /api/orders/execute`

**Request Body:**

```json
{
  "tokenIn": "SOL",
  "tokenOut": "USDC",
  "amount": 10
}
```

**Response:**

```json
{
  "orderId": "uuid-here"
}
```

### Get Order Details

**Endpoint:** `GET /api/orders/:orderId`

**Response:**

```json
{
  "id": "uuid-here",
  "status": "FILLED",
  "tokenIn": "SOL",
  "tokenOut": "USDC",
  "amount": 10,
  "txHash": "transaction-hash",
  "createdAt": "2025-01-01T00:00:00.000Z",
  "updatedAt": "2025-01-01T00:00:10.000Z"
}
```

### WebSocket Connection

**Endpoint:** `WS /orders/:orderId`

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
    "timestamp": "2025-01-01T00:00:00.000Z"
  }
}
```

## Order Flow

1. **PENDING**: Order created and added to queue
2. **ROUTING**: Getting quotes from Raydium and Meteora
3. **BUILDING**: Building transaction with best DEX
4. **FILLED**: Transaction executed successfully
5. **FAILED**: Execution failed (error state)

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

## Order Type Choice

This engine currently implements a **market order** flow: orders are executed immediately at the best available price across Raydium and Meteora based on quotes at submission time. It can be extended to **limit** and **sniper** orders by adding a trigger layer that watches on-chain prices or pool events and only enqueues a market-style execution job once the target price (limit) or launch/migration condition (sniper) is satisfied, while reusing the same routing, queue, and WebSocket infrastructure.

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

1. Build the TypeScript code:

```bash
npm run build
```

2. Start the server:

```bash
npm start
```

3. Run the worker as a separate process:

```bash
node dist/jobs/worker.js
```

## Features

- ✅ Mock DEX price comparison (Raydium vs Meteora)
- ✅ Best price routing
- ✅ Real-time order status updates via WebSocket
- ✅ Redis Pub/Sub for event streaming
- ✅ BullMQ for job queue management
- ✅ Prisma ORM for database operations
- ✅ Zod validation
- ✅ Structured logging with Pino
- ✅ Global error handling
- ✅ Integration tests
- ✅ Docker Compose setup
- ✅ Graceful shutdown
- ✅ TypeScript strict mode

## Performance

- **Worker Concurrency:** 10 concurrent jobs
- **Rate Limiting:** 100 jobs per minute
- **Quote Delay:** 200ms per DEX (simulated)
- **Swap Execution:** 2s delay (simulated)

## License

ISC
