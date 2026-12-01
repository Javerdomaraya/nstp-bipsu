# NSTP Backend

Express API for the NSTP Management System using PostgreSQL and Prisma ORM.

## Tech Stack

- Node.js
- Express
- PostgreSQL
- Prisma ORM

## File Structure

```text
backend/
|-- prisma/
|   |-- schema.prisma
|   `-- migrations/
|-- src/
|   |-- cache/
|   |   |-- cacheStore.js
|   |   `-- ttlPolicies.js
|   |-- config/
|   |   |-- cors.js
|   |   `-- env.js
|   |-- db/
|   |   `-- prisma.js
|   |-- middleware/
|   |   |-- errorHandler.js
|   |   |-- notFound.js
|   |   |-- rateLimit.js
|   |   `-- validateRequest.js
|   |-- modules/
|   |   |-- assessments/
|   |   |-- auth/
|   |   |-- events/
|   |   |-- follows/
|   |   |-- grades/
|   |   |-- modules/
|   |   |-- nstp/
|   |   |-- payments/
|   |   `-- students/
|   |-- routes/
|   |   `-- index.js
|   |-- utils/
|   |   |-- apiResponse.js
|   |   |-- asyncHandler.js
|   |   `-- logger.js
|   |-- app.js
|   `-- server.js
|-- .env.example
|-- package.json
`-- README.md
```

Each backend module follows this pattern:

```text
module-name/
|-- module-name.routes.js
|-- module-name.controller.js
`-- module-name.service.js
```

Routes define endpoints, controllers handle HTTP request/response behavior, and services contain business logic plus Prisma/database access.

The NSTP module also separates academic module and assessment services,
student placement, qualifying exam controllers, and shared database/error
helpers. Existing NSTP controller and service exports remain compatible with
the route layer and tests.

For full isolated PostgreSQL verification, install PostgreSQL locally and put
its binaries on PATH (or set POSTGRES_BIN to its bin directory). From the root,
run `npm run test:postgres --workspace backend`. The runner creates a temporary
loopback-only cluster, applies migrations, uses separate test databases for
real integration test files, and removes the cluster after shutting it down.
It never uses the configured production database URL.

## Environment Variables

Create `backend/.env` from `backend/.env.example`.

```env
PORT=8080
DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@localhost:5432/nstp_management_db"
JWT_SECRET=replace-with-a-secure-secret
CORS_ORIGIN=http://localhost:5173,http://127.0.0.1:5173
```

## Setup

```bash
npm install
npx prisma generate
npm run dev
```

For first-time database setup or schema changes:

```bash
npx prisma migrate dev --name init
```

## Scripts

```bash
npm run dev
npm run start
npm run prisma:generate
npm run prisma:migrate
npm run prisma:studio
```

## Core Routes

- `GET /health` — readiness of PostgreSQL and required rate-limit storage; returns 503 if unavailable.
- `GET /live` — process liveness (does not depend on external services).
- `GET /api/auth/status`
- `GET /api/students`
- `GET /api/modules`
- `GET /api/modules/:id`
- `PUT /api/modules/:id`
- `GET /api/assessments`
- `GET /api/grades`
- `GET /api/nstp/admin/summary` (admin only)
- `GET|POST|DELETE /api/nstp/admin/<explicit-resource>` (admin only)
- `GET /api/nstp/students/me`, `/grades`, `/attendance`, and `/qualifying-results` (student ownership enforced)
- `GET /api/nstp/instructors/classes` and assigned-class student/grade routes (instructor assignment enforced)
- `GET /api/nstp/coordinators/component/students` and `/classes` (assigned component enforced)
- `POST /api/payments/charge`
- `POST /api/follows`
- `GET /api/events/stream`
