# BiPSU NSTP improvement roadmap — 2026-12-01

Status: Phase 1–5 local implementation and automated verification completed within the documented scope. Hosted CI and Docker passed at commit df0bea3 (Verify NSTP #5, run 46730630597). Subsequent development-tool and WebSocket dependency remediation clears both full and production-only npm audits locally. Hosted verification of the updated dependency tree, credential rotation, staging, and manual release verification remain open. See Phase 5 closeout and docs/release/production-checklist.md. Ponytail project rules are installed in root AGENTS.md (upstream DietrichGebert/ponytail AGENTS.md, blob ee5d6f1d6c1e4ff197a41d3ff43fa6597dbc81d4). Keep existing application architecture and current uncommitted changes.

## Baseline
- React 18, TypeScript, Vite, Tailwind, TanStack Query; Express, Prisma, PostgreSQL/Neon.
- Typecheck passed; Vitest 102/102 passed; separate frontend regression 21/25 passed (4 failed); backend syntax lint passed.
- No full backend integration run, production build, live UI inspection, database migration, or load test performed.
- Assume many students registering and taking exams concurrently, with staff access constrained by role/component and academic term. Actual peak load not measured.

## P0 — correctness and security
- [x] Resolve regression failures 6b, 12, 19, 13b in frontend/test/coordinator-component-regression.test.ts. Reject invalid batches before writing and verify partial-write reporting and account cache isolation.
- [x] Remove student report fallback identities and guessed data. Reports and the student overview use verified self endpoints and actual completion/grade records.
- [x] Remove the development session fallback; verify expired sessions and cache clearing.
- [x] Remove /api/db-test and its metadata exposure.
- [x] Remove tracked credential directory and guard demo seeds; keep environment files ignored.
- [ ] Deployment owner: rotate/revoke any previously shared live credentials and sessions, review Git history exposure. No live account changes performed.

### Phase 1 verification record

- Frontend: 111 unit tests and 25 regression tests passed; TypeScript passed.
- Backend: 266 tests passed with an unreachable loopback test URL; all syntax checks passed, including the modified seed scripts. This run excludes the 14 real PostgreSQL test files and admin-reassignment-place-student.test.js.
- Production build and Prisma client generation passed with a placeholder API URL, not a deployment.
- Batch writes now require explicit server confirmation and matching saved counts. Partial writes remain possible for individual database failures; the UI reports counts and refreshes records rather than claiming success.
- Removed the tracked credential directory and remote database credential fallbacks from 15 tests. Actual credential rotation, session revocation and Git history remediation require the deployment owner's action.
- Archived four historical audits and removed the unused mockDb file. Facilitator analytics remains unavailable rather than accessing admin records; facilitator grade management remains available.
- Real database integration is not verified: the isolated PostgreSQL cluster initialized, but PowerShell aborted on a Prisma warning and the cluster was stopped. No live database changes, commits or pushes. The final review was a local self-review; full role/browser and concurrency testing remain release gates.

## P1 — simplify without changing behavior
- [x] Remove browser-only support tickets; clear sensitive local state at session boundaries and provide the NSTP Office contact.
- [x] Extract student import/approval logic and staff/account views; reuse existing assignment and approval components. Further size-only refactoring is not required for this scope.
- [x] backend/src/modules/nstp/nstp.service.js and nstp.controller.js: separate module management, assessments, qualifying exam and placement, preserving the public exports and existing transaction code.
- [x] frontend/src/services/apiClient.ts: migrate all 59 ignored legacy fallback arguments; failed calls still fail.
- [x] Verified unused candidates: mockDb.js (Phase 1), frontend Vite figmaAssetResolver, canvas-confetti, @vitejs/plugin-react-swc and express-rate-limit. Removed with passing tests/build.
- [x] Align React 18 runtime/types and Prisma CLI/client/adapter versions; verify local adapter construction and real PostgreSQL integration.
- [ ] Release gate: confirm actual Neon staging transport and connectivity.

### Phase 2 verification record

- Frontend: 112 unit tests and 25 regression tests passed. Backend: 266 non-live-database tests passed (403 total); TypeScript, expanded backend syntax checks, production build with placeholder API URL, and Prisma generation passed.
- Help now directs users to the NSTP Office rather than storing an unsent local ticket. Existing local ticket keys are purged at session boundaries. Existing university email contacts were not independently verified; browser/shared-device behavior was not exercised manually.
- Extracted AccountSettingsSection and CoordinatorManagementView. AdminDashboard remains 3,891 nonblank lines; further student import/approval and other admin view separation is deferred, rather than moving tightly coupled UI state blindly.
- NSTP services/controllers now include module-management.service.js, assessment-management.service.js, placement.service.js, academic-management.controller.js, qualifying-exam.controller.js and nstp.shared.js. Compatibility exports keep existing route and test imports stable. nstp.service.js is 947 nonblank lines; nstp.controller.js is 450.
- Aligned React 18 runtime with React 18 types (root and frontend, deduplicated for hoisted UI dependencies). Prisma versions were deliberately unchanged because real database compatibility remains unverified.
- Final review was a local self-review, not an independent agent review. No live database changes, deployment, commit or push. Full PostgreSQL integration/concurrency tests remain a release gate.

### Phase 1 and 2 closeout

- Final verification: 119 frontend unit tests, 25 frontend regression tests, and 294 backend tests passed (438 total). TypeScript, backend syntax checks, production build with a placeholder API URL, and Prisma client generation passed.
- The local PostgreSQL 18 cluster applied every migration. Each of 15 real database test files ran in its own migrated disposable database. The harness shut down and removed its temporary cluster after completion. Run `npm run test:postgres --workspace backend` with PostgreSQL binaries on PATH (or POSTGRES_BIN set).
- Test fixtures now distinguish a current cycle from historical open rows; failed allocation rolls back attempt claims. PostgreSQL duplicate enrollment rejection is verified by SQLSTATE 23505. Administrative placement with an explicitly configured term remains permitted after applications close; students cannot start an exam on a closed or unconfigured cycle.
- Shared-device isolation is behaviorally tested: legacy session storage, tickets, saved roster filters, query cache and in-memory snapshots are cleared. Server identity is authoritative; stale session refreshes cannot replace a newer identity. A failed server logout clears local state and warns that server sign-out is unconfirmed.
- Admin student CSV persistence moved into studentCsvImport.ts with invalid, successful and partial-write tests; registration approval/rejection state and actions moved into useRegistrationApprovals.ts. Existing coordinator/account management components and assignment/approval table remain separate.
- Facilitator class reports restored with server-assigned class verification, paginated grade rosters, and PDF/Excel exports. No admin roster requests or invented progress figures.
- React 18 types remain aligned. Prisma CLI, client, and Neon adapter are all 6.19.3; adapter construction passed without a network connection. Full local PostgreSQL verification passed after alignment. Actual Neon transport/staging compatibility is not proven by local tests.
- No production credentials were rotated, no live database was touched, and no commits/pushes/deployments were made. Historical audit entries above describe earlier snapshots, not the final result. Full interactive shared-device/role UI verification and previously exposed credential rotation remain release requirements.

## P2 — readiness and scale
- [x] Add CI with npm ci, frontend typecheck, Vitest, regression, backend syntax checks, production build, and isolated PostgreSQL tests. Hosted CI has not run.
- [x] Verify rate-limit identity and Retry-After handling; test independent authenticated quotas on the same campus IP and anonymous/invalid-token IP limits.
- [x] Load complete paginated staff grade reports for both semesters with a bounded export; reject inconsistent pages and test 101+ records.
- [x] Add a real HTTP/PostgreSQL role workflow covering registration, approval, login, publication, assessment submission, module completion, exam resume/submit, placement, attendance ownership, grade release, report scope and logout. Existing concurrent exam and placement tests pass.
- [x] Correct facilitator roster/attendance and student overview data sources; show explicit loading/error/empty states for these workflows.
- [x] Phase 4: improve shared navigation, keyboard access, responsive header, sign-in, loading/error states, and targeted browser checks across all four roles without a broad redesign.
- [x] Phase 5: remove embedded demo login, harden readiness and Redis error handling, add monitoring logs, verify isolated backup/restore, update dependency lockfile and deployment configuration, and document production release gates.
- [x] Resolve the four recorded Prisma production-audit findings.
- [x] Remediate the recorded development-tooling findings and newly reported WebSocket dependency findings.
- [ ] Phase 5 release gate: verify staging and the updated hosted CI revision, and obtain owner approval before deployment.

### Phase 3 closeout

- Final fresh local results: 128 frontend unit tests, 25 frontend regression tests, 296 backend tests including real PostgreSQL (449 total). TypeScript and backend syntax checks passed. All migrations and the full HTTP role workflow passed in the disposable database runner; the temporary cluster shut down cleanly.
- Windows Prisma generation failed when it overlapped database testing (locked engine DLL). Running the build before database tests resolved the failure without changing the engine or killing unrelated processes. The final student overview change received a separate frontend test/typecheck and build run.
- Authentication precedes the general limiter's identity selection; only verified tokens get per-account quotas. The shared production Redis limiter remains required. Client reads respect Retry-After; writes are not automatically retried.
- Staff grade reports request every page within the supported 4,999-record workbook bound. Reports that exceed this bound or encounter inconsistent pagination fail rather than silently truncating.
- Attendance reads and writes use verified student or assigned instructor records. Administrative attendance write routes are admin-only, instructor session ownership and roster membership are enforced, and UI state changes follow server confirmation.
- Facilitator progress uses completed published modules within the assigned component. Removed fabricated submission counts and relabeled module completion charts to avoid presenting progress as grades. Actual assessment submission totals are not displayed when unavailable.
- Student overview and reports share studentLearning.ts; no admin roster/approval requests are made by the student overview. Completion hours and module statuses are based on recorded completions, released grades and real announcements.
- Local CI configuration is ready but not pushed. No production credentials or records were changed. No actual browser/assistive-technology walkthrough or hosted Neon/Redis verification was performed.

### Phase 4 closeout

- Shared sidebar: closed mobile navigation is excluded from interaction; native modal drawer traps focus, restores it on close, handles Escape, and locks background scroll. Desktop navigation expands on keyboard focus as well as hover, with current-page labels and visible focus indicators.
- Shared header: controls render once, with a responsive second row at narrow widths and accessible search labels. Statistic cards use native buttons; tables have keyboard activation, error/retry support, and semantic names. The drawer respects reduced motion.
- Sign-in: native modal, explicit field labels, password toggle, role selection state, live feedback and dynamic viewport height. Admin approval and roster errors are visible; staff report charts and exports remain unavailable while required data is loading or failed.
- Fresh verification: 133 frontend unit tests and 25 regression tests passed; TypeScript and production build/Prisma generation passed with a placeholder API URL. No backend logic changed in this phase; the 296 backend tests were last verified at Phase 3 closeout, not rerun here.
- Five Chrome smoke checks passed: student, administrator, coordinator and facilitator navigation (360px mobile, 768px tablet overflow check, 1280px desktop), plus sign-in focus, password visibility and Escape. Browser fixtures were intercepted on loopback; no live API was contacted. This is not a full visual comparison or WCAG audit. The browser log may report aborted external resources by design.
- Repeat browser checks: run the frontend with a loopback VITE_API_BASE_URL ending in /api, then run `node frontend/test/browser-ui.mjs`. The runner defaults to http://127.0.0.1:4179 and Chrome. Install Playwright in a temporary directory and set PLAYWRIGHT_MODULE to its module path, or use an existing Playwright installation. No runtime dependency was added. Block service workers and external requests during the smoke test.
- Release follow-up: the existing development quick-fill code in LoginPage still contains tracked demo credentials; remove the embedded values and rotate any active accounts before release. No real account access was attempted. Full interactive workflows, populated-roster layout, screen reader testing and staging remain open. No commit, push, or deployment.

### Phase 5 closeout

- Removed frontend demo credential constants, coordinator demo autofill and one-click sign-in. Real sign-in and role selection remain. Previously exposed credentials and active sessions still require operator rotation/revocation.
- GET /health reports 503 if PostgreSQL or required Redis readiness fails; GET /live reports process liveness. Shared Redis requests use a three-second timeout and reject invalid quota pipeline responses. Structured degraded-request logs record method, status and duration.
- Real isolated PostgreSQL 18 runner now invokes the gated migration command and rehearses pg_dump/pg_restore into a separate disposable database. The synthetic recovery marker, migration ledger and physical foreign-key verification passed. Temporary cluster stopped and was removed.
- Dependency audit initially reported 11 package findings (one critical, eight high, two moderate). Targeted compatible updates reduced the final production dependency audit to four high findings (Prisma, @prisma/config, deepmerge-ts, effect), zero critical and zero moderate. Express 4.22.3, qs 6.16.2, proxy-addr 2.0.8 and other patched dependencies are recorded in the lockfile. Automatic remediation proposed Prisma 7 and failed peer resolution; no forced major upgrade or ineffective overrides retained. Prisma CLI/client/adapter remain 6.19.3.
- Fresh verification after updates: 134 frontend unit tests, 25 regression tests, 297 backend tests, 456 total, all passed; TypeScript, backend syntax, frontend production build and separate Prisma generation passed. Windows Prisma generation initially failed with a locked DLL but succeeded after the isolated database suite shut down. Build used a placeholder API URL and is not a deployable configuration.
- Docker configuration aligned with Node 24, root lockfile, HTTPS API URL, shared Redis, database direct URL and health probe. Docker unavailable locally; image/container execution not verified. Updated README and added production release checklist covering staging, credential rotation, backup, migration, monitoring and rollback.
- No real Neon/Redis connection, production backup, hosted CI execution, full manual browser/accessibility test or deployment performed. Redis behavior was tested with synthetic responses; browser smoke checks were last verified during Phase 4. No production data touched or commits/pushes made.

### Hosted Docker verification preparation

- The Verify NSTP workflow includes a separate Docker build and smoke tests job on GitHub-hosted Ubuntu. Both images are built from the root workspace; Compose configuration is checked with synthetic values.
- The smoke script uses an internal container network, a disposable PostgreSQL database and a test-only Redis REST stand-in. It runs gated migrations, verifies backend readiness, frontend SPA/API proxy and authentication protection, and checks fail-closed behavior during a rate-limit dependency outage and recovery. Containers and temporary volumes are removed afterward.
- Local Bash syntax and five embedded Node script syntax checks passed. Docker is not installed locally; the hosted job has not run. Compose config validation does not prove a complete Compose deployment, and the REST fixture does not verify actual Neon/Upstash connectivity. No commit, push or deployment was made.

### First hosted CI run and PostgreSQL startup follow-up

- GitHub Actions run 46721196688 (commit 2e0ee41) confirmed that both Docker image builds, Compose configuration validation, and isolated container smoke tests passed. Application verification passed dependency installation, frontend checks, backend syntax, production build, and PostgreSQL installation, but failed during disposable PostgreSQL startup after successful initdb.
- The server log was not included in that run, so the exact startup cause remains unconfirmed. The disposable runner now disables Unix-domain sockets explicitly, uses only loopback TCP, prints the last 16,000 characters of the server log on failure, and checks server status before removing a cluster after a failed start.
- Two startup regression assertions reproduced the missing safeguards and now pass. A new hosted run is required to verify Linux startup and full hosted integration tests; do not merge into main based on the earlier Docker success alone. No live database or service credentials were used.

### Prisma dependency remediation (December 2, 2026)

- Fresh production audit reproduced four high-severity findings: deepmerge-ts before 8 and effect through 3.22.0, plus Prisma and @prisma/config as affected ancestors. The lockfile now resolves deepmerge-ts 8.0.2 and effect 3.22.1 with Prisma CLI/client/adapter all at 6.19.3.
- npm workspace override resolution initially ignored both patched versions. A matching direct root Prisma dev dependency and overrides resolved the two packages; configuration helper dependencies were refreshed during the hoisting change. This avoids a Prisma 7 schema/client migration. Upstream workspace issue: https://github.com/npm/cli/issues/9659.
- Fresh `npm audit --omit=dev` on the project reports zero findings. Full `npm audit` reports nine separate dev-tool findings (three critical, four high, two moderate); these are not claimed resolved. Added a production dependency audit to the existing CI job.
- Windows clean-install Prisma postinstall stalled and was stopped; explicit generation with installed Prisma engine binaries succeeded. Final lockfile npm ci dry-run passed. Fresh local checks passed: 134 frontend unit tests, 25 frontend regression tests and 299 backend tests (458 total), TypeScript, backend syntax, frontend build, gated migrations, backup/restore and clean isolated database shutdown. A fresh hosted npm ci and Docker run is required before merging.

### Development and WebSocket dependency remediation (December 2, 2026)

- A fresh full audit reported 13 affected packages, including three critical, eight high and two moderate findings. The four additional findings involved ws and its Socket.IO dependency chain. Vite stays on major version 6 (6.4.6), Vitest is upgraded to 4.1.12, and all installed ws copies resolve to 8.23.1. The old Tinypool dependency is removed. Updated PostCSS, Browserslist, Baseline Browser Mapping, Source Map JS and Tar; Prisma remains aligned at 6.19.3.
- The root socket.io-client and ws dependencies allow npm to enforce the patched ws override across workspace links. The backend ws dependency is pinned to the same version. No application code or database schema changes were required.
- Both full and production-only npm audits exit successfully with zero findings. CI now runs the full audit with a moderate-severity failure threshold. npm ci dry-run and installed dependency tree checks passed. A local loopback Socket.IO client/server exchanged an acknowledged message using WebSocket transport.
- Local application verification passed: 134 frontend unit tests, 25 regression tests, 299 backend tests, frontend build, explicit Prisma generation, TypeScript, backend syntax, isolated migration and backup/restore checks. Install used lifecycle scripts disabled to avoid the prior Windows Prisma postinstall stall; hosted clean installation and Docker verification must be repeated on the updated revision.

### Release gates (owner-controlled, not claimed complete)

1. Rotate affected credentials and revoke sessions; use synthetic fixtures for testing and never production secrets in CI.
2. Provision isolated Neon staging and a staging Redis rate-limit store. Configure the staging API/frontend origins, cookies and trust-proxy settings. Verify actual connections, preflight, migrations and readiness against staging only.
3. Run a hosted CI job and inspect its results; manually test administrator, student, coordinator and facilitator login, navigation, logout, account switching, exports, responsive layout and keyboard access with synthetic accounts.
4. Establish a verified backup and restore rehearsal on an isolated target; use the existing migration preflight and schema verification before any production migration.
5. Confirm deployment monitoring for API errors, 429/503 responses, database availability, and academic workflow failures. Obtain owner approval before production deployment.

## Non-goals
No framework rewrite, AI chatbot, new infrastructure, or extra dashboard widgets without demonstrated need. Do not remove academic rules, authorization, audit history, transactions, migrations, or tests simply to shrink code. Product feature changes require review before execution.

## Completion gates
Each change must have a failing behavioral test where appropriate, minimal implementation, passing typecheck/test/lint and a clean reviewed diff. Run full integration tests against a disposable test database and production build before release. Existing changes belong to the user; do not reset, commit, push, seed or migrate without instruction.
