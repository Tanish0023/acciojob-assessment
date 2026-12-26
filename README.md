# Krikbuzz Live — Real-Time Cricket Match Centre

A production-oriented, event-sourced real-time cricket match centre featuring live ball-by-ball scoring, over-runs predictions, live leaderboards, AI-moderated fan chat, asynchronous AI commentary, and database-grounded match Q&A.

---

## Architecture

```mermaid
flowchart LR
  Web["Next.js Web App (App Router + Zustand + TanStack Query)"] -->|REST + HttpOnly JWT| API["Express API + WebSocket Server"]
  Web <-->|WS /ws?matchId=demo&since=seq| API
  Sim["Ball Simulator (Redis Leader Lock)"] -->|recordBall Tx| PG["PostgreSQL (Prisma ORM)"]
  API -->|Reads / Writes| PG
  API <-->|Pub/Sub + Rate Limit| Redis["Redis 7"]
  API -->|Enqueue Commentary| Queue["BullMQ Queue"]
  Queue --> Worker["AI Commentary Worker"]
  Worker -->|Single-Ball JSON| Gemini["Google Gemini API"]
  Worker -->|Persist + Broadcast| PG
  Worker -->|commentary_updated| Redis
```

---

## Features

- **Event-Sourced Cricket Engine:** Immutable `Ball` records with transactional monotonic `seq` allocation (`SELECT ... FOR UPDATE`), supporting dots, 1–6 runs, wides, no-balls, byes, leg-byes, wickets, and computed batting/bowling scorecards.
- **Live Demo Simulator:** Continuous delivery generator for match `demo` using Redis distributed leader election (`SET ... NX PX`) and automatic innings transitions.
- **Reliable WebSocket Streaming:** `/ws?matchId=<id>&since=<seq>` with zero-gap replay/live transition, duplicate suppression, 30s ping/pong heartbeat, and `localStorage` sequence persistence.
- **Over Predictions & Live Leaderboard:** `0-5`, `6-10`, `11+` buckets locked atomically on the first delivery of an over; idempotent over settlement (`OverSettlement`) awarding 10/3/0 points.
- **AI Commentary, Ask the Match & Fan Chat:**
  - Asynchronous BullMQ commentary worker (never blocks live ball delivery).
  - Intent-based `Ask the Match` grounded in parameterized Prisma queries with numeric hallucination verification.
  - AI-moderated fan chat (`422` on abuse, fail-closed `503` on provider failure) with atomic Redis Lua rate limiting (5 msgs / 10s / user / match, `429`).
- **Authentication:** `bcrypt` password hashing, JWT (`Authorization: Bearer` + `HttpOnly`, `SameSite=Lax` cookie), and `FAN`/`ADMIN` role enforcement.

---

## Tech Stack

- **Frontend:** Next.js 15 (App Router), TypeScript, Tailwind CSS, shadcn/ui, Lucide React, TanStack Query, Zustand, React Hook Form, Zod.
- **Backend:** Node.js, Express.js, TypeScript, Prisma ORM, PostgreSQL, `ws`, BullMQ, `ioredis`, `@google/genai`, Pino, JWT, `bcrypt`.
- **Testing & Tooling:** Vitest, Supertest, React Testing Library, Docker, Docker Compose, npm workspaces.

---

## Project Structure

```text
apps/
  api/
    prisma/           # Schema and seed script
    scripts/          # 50-client WebSocket load test
    src/
      config/         # Zod env validation
      lib/            # Prisma, Redis Pub/Sub & rate limit, Pino logger, metrics
      middleware/     # Auth (JWT/cookie), Zod validation, error handler
      modules/ai/     # AiService, GeminiProvider, commentary, moderation, ask-match, prompts
      queues/         # BullMQ ball commentary queue & worker
      routes/         # Health/readiness, auth, matches, predictions, chat, ask, simulate
      services/       # Scoring engine, simulator, predictions, chat
      ws/             # WebSocket server with replay/live deduplication
    tests/            # Vitest unit & integration tests
  web/
    src/
      app/            # Home, Login, Register, Dashboard, /matches/[id]
      components/     # Navbar, Toast, UI primitives, modular Match Centre panels
      context/        # AuthContext (HttpOnly cookie session)
      hooks/          # useMatchStream (WS + offline/online recovery)
      lib/            # Typed API client
      store/          # Zustand match store
    tests/            # Vitest + React Testing Library tests
packages/
  shared/             # Shared TypeScript DTOs, WS event types, Zod schemas
deploy/               # Nginx reverse proxy example
```

---

## Local Setup

### Prerequisites
- Node.js >= 20
- npm >= 10
- PostgreSQL 16 and Redis 7 (via Docker Compose or local services)

### Steps

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Start PostgreSQL and Redis:**
   ```bash
   docker compose up -d
   ```

3. **Configure environment variables:**
   ```bash
   cp .env.example .env
   cp apps/api/.env.example apps/api/.env
   cp apps/web/.env.example apps/web/.env.local
   ```
   Set `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optionally `GEMINI_API_KEY` in `apps/api/.env`.

4. **Build shared package, push/migrate DB, and seed:**
   ```bash
   npm run build --workspace=@krikbuzz/shared
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```

5. **Run development servers:**
   ```bash
   npm run dev
   ```
   - Web: `http://localhost:3000`
   - API: `http://localhost:4000`

---

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start API and Web dev servers concurrently |
| `npm run build` | Build `shared`, `api`, and `web` |
| `npm run lint` | Lint all workspaces |
| `npm run typecheck` | Typecheck all workspaces |
| `npm test` | Run backend and frontend Vitest suites |
| `npm run loadtest` | Run 50-client WebSocket load test (Scenarios A, B, C) |
| `npm run db:migrate` | Run Prisma migrations |
| `npm run db:seed` | Seed demo match, teams, innings, and admin user |

---

## API Documentation

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Liveness check (`{"status":"ok"}`) |
| `GET` | `/api/ready` | Public | Readiness & operational metrics (DB, Redis, WS count, queue depth) |
| `POST` | `/api/auth/signup` | Public | Register `FAN` user, sets HttpOnly cookie & returns `{ token, user }` |
| `POST` | `/api/auth/login` | Public | Login, sets HttpOnly cookie & returns `{ token, user }` |
| `POST` | `/api/auth/logout` | Public | Clears HttpOnly auth cookie |
| `GET` | `/api/auth/me` | Auth | Current authenticated user |
| `GET` | `/api/matches` | Public | List matches with current innings & live scorecard |
| `GET` | `/api/matches/:id/scorecard` | Public | Full innings, batting, and bowling scorecards |
| `GET` | `/api/matches/:id/balls?since=0` | Public | Stored balls with `seq > since` ordered ascending |
| `POST` | `/api/matches/:id/simulate` | `ADMIN` | Trigger delivery via scoring engine |
| `POST` | `/api/matches/:id/predictions` | `FAN` | Submit over prediction (`0-5`, `6-10`, `11+`) |
| `GET` | `/api/matches/:id/predictions/me` | Auth | User's predictions for match |
| `GET` | `/api/matches/:id/leaderboard` | Public | Paginated match leaderboard |
| `GET` | `/api/matches/:id/commentary` | Public | Recent ball commentaries |
| `POST` | `/api/matches/:id/ask` | Public | Ask the Match grounded Q&A |
| `GET` | `/api/matches/:id/chat` | Public | Recent approved fan chat history |
| `POST` | `/api/matches/:id/chat` | `FAN` | Post moderated fan chat (5 msgs / 10s rate limit) |

---

## WebSocket Protocol (`/ws?matchId=<id>&since=<seq>`)

Server emits JSON events:
- `ball`: `{ type: "ball", seq, ball, scorecard }`
- `prediction_locked`: `{ type: "prediction_locked", matchId, innings, over }`
- `over_completed`: `{ type: "over_completed", matchId, innings, over, totalRuns, actualBucket }`
- `prediction_scored`: `{ type: "prediction_scored", matchId, innings, over, totalRuns, actualBucket, results }`
- `leaderboard_updated`: `{ type: "leaderboard_updated", matchId, leaderboard }`
- `commentary_updated`: `{ type: "commentary_updated", matchId, commentary }`
- `chat_message`: `{ type: "chat_message", matchId, message }`

---

## Prediction Scoring Rules

- **Buckets:** `0-5`, `6-10`, `11+` total runs in the target over.
- **Locking:** Predictions lock atomically when the first delivery of that over is recorded (`matches` row locked `FOR UPDATE`).
- **Points:** Exact bucket = **10 pts**, Adjacent bucket = **3 pts**, Opposite = **0 pts**. Settled once per over via `OverSettlement` unique constraint.

---

## Production Docker & VPS Deployment

1. **Build and run production stack** (separates `api`, `worker`, and singleton `simulator` with `DISABLE_SIMULATOR=true` and `DISABLE_WORKER=true` on `api`):
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
2. **Run migrations & seed:**
   ```bash
   docker compose -f docker-compose.prod.yml exec api npx prisma migrate deploy
   docker compose -f docker-compose.prod.yml exec api npm run db:seed
   ```
3. **Reverse Proxy & HTTPS:** Configure Nginx using [deploy/nginx.conf.example](deploy/nginx.conf.example) with Let's Encrypt TLS certificates and WebSocket `Upgrade` / `Connection` headers on `/ws`.
4. **Backups & Monitoring:** Schedule `pg_dump` cron backups of the `postgres_data` volume, monitor `/api/ready` and structured Pino JSON logs via Docker log driver / Loki / Datadog.

---

## Architecture Walkthrough & 100k Scalability Analysis

### A. How does a reconnecting fan recover missed balls?
The frontend persists the highest processed `seq` in `localStorage` (`krikbuzz_last_seq_<matchId>`) inside the Zustand store. When the client reconnects to `/ws?matchId=demo&since=<lastSeq>`, the server:
1. Registers the client on the match's Redis Pub/Sub listener **before** querying the database, buffering any live events arriving during replay.
2. Queries PostgreSQL for `balls` where `seq > since` ordered ascending and sends them in order.
3. Sorts and flushes buffered live events with `seq > lastSentSeq`, then transitions to live streaming.
4. Both server and client deduplicate by `seq`, guaranteeing zero missed, duplicate, or out-of-order deliveries.

### B. How do you prevent AI from inventing statistics?
- **Ball Commentary:** Gemini receives only the single delivery's JSON facts with a strict non-fabrication prompt.
- **Ask the Match:** Questions are parsed by a controlled intent parser (`parseQuestionIntent`) into 13 supported intents. Parameterized Prisma queries compute the authoritative numbers from PostgreSQL. Gemini only formats that small JSON payload into natural language, and `verifyGroundedNumbers()` rejects any AI output containing numbers not present in the database result (falling back to a deterministic template).

### C. What would break first at 100,000 concurrent fans?
- **Implemented today:** Horizontal API/WebSocket fan-out via Redis Pub/Sub, isolated BullMQ worker & singleton simulator processes, atomic Redis rate limiting, and `FOR UPDATE` transactional sequencing (verified at 50 concurrent WebSocket clients).
- **What would break first at 100k concurrent fans (future scaling recommendations):**
  1. **Single-node WebSocket file descriptors & event-loop fan-out:** A single Node.js process would hit OS socket/memory limits (~65k FDs) and JSON serialization CPU saturation; requires multiple API/WS pods behind an L4/L7 load balancer with Redis Pub/Sub sharding.
  2. **PostgreSQL connection pool & read load:** 100k reconnects hitting `/api/matches/:id/scorecard` and `/ws` replay queries would exhaust direct Postgres connections; requires PgBouncer, PostgreSQL read replicas, and Redis caching of hot match scorecards/recent balls.
  3. **Redis single-thread Pub/Sub & BullMQ throughput:** High chat volume at 100k fans would saturate a single Redis instance; requires Redis Cluster / separate Redis instances for Pub/Sub vs BullMQ queues and queue backpressure limits.
