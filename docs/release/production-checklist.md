# NSTP production release checklist

This runbook is a release gate, not permission to deploy. Record the revision,
operator, UTC timestamp, environment and result of each check. Keep evidence
that contains student records, account identifiers or database samples in
restricted operational storage, not Git or public CI logs.

## 1. Release blockers

- Rotate previously exposed database, JWT, Redis and demo-account credentials
  where applicable; invalidate affected sessions and review historical exposure.
  Remove old environment values from CI and hosting settings. Never put actual
  credentials in documentation, issue text or browser bundles.
- Production dependency audit now reports zero findings after overriding
  deepmerge-ts to 8.0.2 and effect to 3.22.1. Prisma CLI, client and Neon
  adapter remain at 6.19.3. The matching root Prisma dev dependency allows
  npm to resolve the overrides across the workspace boundary; remove this
  workaround when a compatible upstream release and workspace resolution
  are verified. Do not force npm audit fix.
- The subsequent full audit identified 13 affected packages (three critical,
  eight high, two moderate), including additional WebSocket findings.
  After targeted Vite, Vitest and transitive dependency updates, both
  `npm audit` and `npm audit --omit=dev` report zero findings. The CI audit
  now covers development dependencies too. Recheck on the release revision;
  a clean npm audit does not certify application code or container images.
  Root socket.io-client and ws pins allow npm to enforce the patched ws
  override across workspaces; remove this workaround when upstream dependency
  ranges and workspace resolution allow it.
- Require a verified build, hosted CI result and a tested staging environment.
  A placeholder API URL is suitable for build verification only.

## 2. Staging environment

Use a separate Neon database/branch and separate Redis instance with synthetic
learners. Do not use production credentials or copy production personal data.
Set DATABASE_URL and DIRECT_URL to the intended staging database, with a
direct connection for migration operations; set a unique high-entropy
JWT_SECRET, production NODE_ENV, and the approved HTTPS frontend origins in
CORS_ORIGIN. Configure the Redis REST URL/token and TRUST_PROXY_HOPS according
to the actual trusted proxy path. Configure COOKIE_SAME_SITE for the actual
site arrangement (lax for same-site, none for cross-site HTTPS); test cookies
in the browser. The frontend VITE_API_BASE_URL must be its intended HTTPS
API address ending in /api. Never expose backend secrets as VITE variables.

The Docker frontend uses the root monorepo build context, Node 24, npm ci
and the workspace lockfile. Compose requires a public HTTPS origin, shared
Redis, and both PostgreSQL connection variables. Terminate TLS at a properly
configured trusted proxy; restrict direct backend access. Docker execution
was not verified locally because Docker was unavailable.

## 3. Verification commands

From the repository root, run npm ci, then:

```sh
npm run frontend:test:regression
npm run frontend:test
npm run frontend:typecheck
npm run backend:lint
npm run build
npm run test:postgres --workspace backend
npm audit --omit=dev
```

Run build and database checks sequentially on Windows; stop your own local
backend before Prisma generation so the engine DLL is not locked. Do not
terminate unrelated processes. Set POSTGRES_BIN if PostgreSQL executables
are not on PATH. The database runner creates a random-password loopback
cluster, uses only synthetic test records, runs the gated migrations,
rehearses pg_dump/pg_restore in separate disposable databases, verifies
the recovery marker and foreign keys, then removes the temporary cluster.

Run the Chrome smoke checks described in the improvement roadmap. In staging,
manually verify real sign-in/logout/account switching, approvals, learning,
exam submission/resume, attendance, released grades, exports, keyboard
access, screen-reader output, populated tables and mobile/tablet screens.
Confirm GitHub Actions passed on the exact release revision. Do not publish
or deploy solely because local tests passed.

The Verify NSTP workflow also has a Docker build and smoke tests job on a
GitHub-hosted Ubuntu runner. No Docker installation on a developer laptop
or production GitHub secrets are required. It builds both images, validates
Compose configuration, runs gated migrations against disposable PostgreSQL,
checks the frontend SPA and API proxy, authentication protection, readiness,
and rate-limit failure/recovery using a test-only REST fixture. Containers
and their volumes are removed at the end. No production deployment occurs.
The REST fixture does not establish actual Upstash or Neon connectivity;
verify both in staging. Hosted run 46721196688 passed Docker verification
but failed disposable PostgreSQL startup in the application job. A fresh
hosted run of the corrected TCP-only startup runner is required.

## 4. Backup and migration

Before any production migration, obtain authorization, a current encrypted
backup, an independently verified restore in an isolated target, and a
documented maintenance window. Set recovery point and recovery time
objectives with the operator; a synthetic local rehearsal proves mechanics
only, not production recovery time or backup coverage.

Use pg_dump custom format with the appropriate PostgreSQL client version and
direct database connection (credentials supplied through protected local
configuration), then pg_restore to a NEW, empty isolated target. Verify
schema, migration ledger, representative record counts and application
workflows. Preserve the original database. See backend/MIGRATION_OPERATIONS.md.

After confirming the target and backup, run the existing gated
`npm run migrate:deploy` on staging first. It runs orphan reporting,
read-only preflight, Prisma migrations, and post-migration verification.
Stop if any gate fails; inspect the report privately and resolve the issue
before proceeding. Do not use db push, reset, blind migration resolution,
or seed demo accounts on production.

## 5. Monitoring and rollback

- GET /live returns 200 when the process is running.
- GET /health checks PostgreSQL and the required Redis rate-limit store:
  HTTP 200 means ready, HTTP 503 means unavailable. Use readiness, not
  liveness, to decide whether to route traffic. Probe without exposing
  private records or configuration.
- Configure alerts for repeated readiness failures, elevated 5xx/503 and
  sustained 429 rates, latency, database availability and failed academic
  writes. Structured degraded-request logs contain method, status and
  duration; do not attach request bodies or credentials to alerts.
- Exercise staging Redis failure and restoration and verify 503 behavior.
  A Redis PING confirms connectivity only; exercise real rate-limit writes.
- If smoke checks fail, stop rollout, preserve logs and the backup, and
  revert the application to the last known compatible revision. Do not
  assume old application code is compatible with a migrated schema. For
  incompatible schema changes, use an approved forward repair or tested
  restore plan, accounting for writes since the backup.

Owner sign-off is required for production release, credential rotation,
actual Neon/Redis verification, hosted CI, container verification if used,
production recovery rehearsal and monitoring configuration.
