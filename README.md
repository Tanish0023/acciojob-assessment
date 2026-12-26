# Krikbuzz Live — Real-Time Cricket Match Centre

Phase 1: Project Foundation & Database.

## Monorepo Structure

```text
apps/
  web/        # Next.js (App Router), TypeScript, Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form, Zod
  api/        # Express.js, TypeScript, Prisma ORM, PostgreSQL, JWT, bcrypt, Pino
packages/
  shared/     # Shared TypeScript interfaces, Zod schemas, and API response types
```

## Prerequisites

- Node.js >= 20
- npm >= 10
- Docker & Docker Compose (or local PostgreSQL 16 + Redis 7)

## Setup Instructions

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Start PostgreSQL and Redis**
   ```bash
   docker compose up -d
   ```

3. **Configure environment variables**
   ```bash
   cp .env.example .env
   cp apps/api/.env.example apps/api/.env
   cp apps/web/.env.example apps/web/.env.local
   ```
   Update `JWT_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in `apps/api/.env` before seeding.

4. **Build shared package, run Prisma migrations, and seed the database**
   ```bash
   npm run build --workspace=@krikbuzz/shared
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```

5. **Run development servers**
   ```bash
   npm run dev
   ```
   - Frontend: `http://localhost:3000`
   - Backend API: `http://localhost:4000`

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start API and Web dev servers concurrently |
| `npm run build` | Build `@krikbuzz/shared`, `@krikbuzz/api`, and `@krikbuzz/web` |
| `npm run lint` | Run linting across all workspaces |
| `npm run typecheck` | Run TypeScript typechecking across all workspaces |
| `npm run test` | Run backend API test suite (Vitest + Supertest) |
| `npm run db:generate` | Generate Prisma Client |
| `npm run db:migrate` | Run Prisma migrations (`prisma migrate dev`) |
| `npm run db:seed` | Seed demo match, teams, innings, and admin user |
