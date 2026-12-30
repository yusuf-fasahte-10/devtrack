# DevTrack — Architecture

> Status: baseline architecture approved 2026-12-30. Deployment specifics (URLs, region), request IDs/headers and measured latencies are filled in during Steps 2–20. See `DECISIONS.md` for rationale and `plan.md` for the step-by-step build plan.

## 1. Purpose and quality goals

DevTrack is a multi-tenant project and issue management SaaS for software teams. The portfolio MVP must be publicly demoable, safe for visitors to write to a shared demo workspace, backed by real PostgreSQL persistence, and simple enough to operate for free.

Priority quality attributes, in order:

1. **Tenant isolation and correct authorization** — every organization-owned read/write is scoped by authenticated membership and role.
2. **Persistence and consistency** — issues, board moves, comments, sprints and analytics reflect real committed state; no visual-only interactions.
3. **Demoability** — free public hosting, fast access to a seeded demo, no idle sleep, reliable reset.
4. **Maintainability** — TypeScript end to end, thin routes, services for business rules, shared contracts, tests for critical paths.
5. **Craft** — coherent visual system, accessibility, responsive layout, clear loading/empty/error/success states.

Non-goals (MVP): real-time push, email invitations, mentions, file uploads, multiple assignees, custom workflows, billing, dark theme, native apps.

## 2. System context and deployment

```text
                         ┌──────────────────────────────────────────────┐
                         │              Vercel project                  │
 Browser ──HTTPS───────▶ │  (single origin, HTTPS, CDN)                │
                         │                                              │
                         │  /, /app/*  ──▶ static Vite React SPA        │
                         │  /api/*     ──▶ Express API (Node function)  │
                         └───────────────────────┬──────────────────────┘
                                                 │ pooled TLS (Prisma)
                                                 ▼
                                        ┌──────────────────┐
                                        │ Neon PostgreSQL  │
                                        │ main / dev / test│
                                        └──────────────────┘

 GitHub ──PR/push──▶ GitHub Actions (lint, typecheck, unit, integration, build, E2E)
        └──────────▶ Vercel preview/production builds
```

- **Single origin:** the browser only talks to the Vercel origin. `/api` is routed to the Express serverless function; there is no cross-site cookie or CORS requirement in production.
- **Local development:** Vite dev server proxies `/api` to the Express server on `localhost:4000`, preserving same-origin cookie behavior.
- **Fallback:** if Step 2 proves that Express/Prisma cannot be reliably packaged as a Vercel function, the API moves to Render Starter (paid, no idle sleep) and Vercel proxies `/api` to it. See ADR-002.

## 3. Technology stack

| Concern | Choice |
|---|---|
| Runtime/package manager | Node 22 LTS (`.nvmrc`), pnpm 10 workspace |
| Web | React, TypeScript strict, Vite, React Router, TanStack Query |
| UI | Tailwind CSS, daisyUI custom theme, self-hosted fonts, lucide-react, Sonner, Motion (selective) |
| Forms/validation | React Hook Form + Zod (schemas shared with API) |
| Board | dnd-kit (pointer, touch, keyboard sensors) |
| Charts | Recharts |
| API | Express 5, TypeScript, Zod, pino, Helmet, cookie-parser |
| Data | PostgreSQL (Neon), Prisma Client + SQL migrations, raw SQL where constraints/aggregations need it |
| Auth | Opaque rotating session cookie, scrypt password hashes (Node crypto) |
| Rate limiting | PostgreSQL-backed fixed-window buckets |
| Docs | Hand-written living docs + OpenAPI 3.1 generated from Zod route metadata, Swagger UI |
| Tests | Vitest, Supertest, Testing Library, Playwright |
| CI/CD | GitHub Actions, Vercel, Neon |

## 4. Repository structure

```text
DevTrack/
├── api/index.ts                 # Vercel Node function entry; exports the Express app
├── apps/
│   ├── web/
│   │   ├── src/                 # app, pages, features, components, lib, styles
│   │   ├── tests/               # component tests
│   │   └── e2e/                 # Playwright specs
│   └── server/
│       ├── prisma/              # schema.prisma, migrations/, seed/
│       ├── src/                 # app.ts, server.ts, config, middleware, routes, services, repositories, lib, generated client
│       └── tests/               # integration + unit tests
├── packages/shared/             # enums, Zod schemas, DTO types, RBAC/transition matrices
├── docs/screenshots/            # real screenshots of deployed app
├── .github/workflows/           # CI (and optional release workflow)
├── vercel.json
├── plan.md                      # approved master plan
├── README.md
├── ARCHITECTURE.md              # this file
├── DATABASE_DESIGN.md
├── API_SPECIFICATION.md
├── DEVELOPMENT_PLAN.md
├── TASKS.md
├── DEPLOYMENT.md
├── DECISIONS.md
└── package.json, pnpm-workspace.yaml, tsconfig.base.json, .env.example, ...
```

## 5. API request lifecycle

```text
HTTP request
 1. Request ID assigned/validated and attached to logs + response header
 2. Security headers (Helmet), CORS allowlist, Origin check on unsafe methods
 3. Cookie parsing
 4. Route-level rate limit (DB bucket) where configured
 5. Zod validation of params/query/body (shared schemas; strict about server-derived fields)
 6. requireAuth: hash cookie token → find active session/user → attach actor context
 7. Organization/project resolution: derive ownership from the resource/parent, never from client-supplied orgId
 8. Capability check using the shared RBAC matrix (+ project membership + demo guard)
 9. Thin route handler → service (business rules) → Prisma transaction/repository
10. Explicit DTO mapper (no hashes/tokens/internal fields)
11. Response `{ data, meta? }` or error via centralized error handler:
    `{ error: { code, message, details?, requestId } }`
```

- Services receive an actor context (`userId`, organization membership, project access) rather than raw client ownership identifiers.
- Routes remain thin; business rules live in services. Repositories/query helpers are separated where queries are non-trivial (issue lists, analytics, permissions).
- Multi-record writes are transactional: issue creation (counter + insert + activity/notification), comments (comment + activity + notifications), transitions (status + activity + snapshot), sprint start/complete (sprint + issues + snapshot + activity), seed/reset.
- Errors: `AppError` subclasses define status/code; Zod errors map to `400 VALIDATION_ERROR`; Prisma unique/known errors map to `409`/`404` as appropriate; unexpected errors log with request ID and return a sanitized `500`.

## 6. Authentication and session architecture

- **Password:** `crypto.scrypt` with per-password random salt (16 bytes), versioned encoded hash `scrypt$v1$<N>$<r>$<p>$<salt>$<hash>`, and `timingSafeEqual` verification. Cost parameters: **N=32768 (2^15), r=8, p=1**, 64-byte key, ~32 MiB per derivation. Measured in Step 4 on the project machine (2026-12-30, 5 runs): hash avg **283.9 ms** (280.9–289.7 ms), verify avg **284.5 ms** (277.1–290.8 ms). Login performs a dummy verify for missing/demo accounts to keep timing similar; malformed or tampered encodings return `false` without throwing. Parameters live inside each hash so they can be raised later without invalidating existing passwords.
- **Session token:** 256-bit random token (32 bytes, base64url, 43 chars). Cookie: `HttpOnly`, `Secure` in production (`NODE_ENV=production` or `VERCEL_ENV=production`), `SameSite=Lax`, host-only (no `Domain`), `Path=/api`, 7-day sliding expiry (`Max-Age`/`Expires` aligned), 30-day family cap. Only SHA-256 hex of the token is stored in `RefreshToken`. Cookie parse/clear use the same attributes; logout and rotated-token replay revoke the family.
- **Rotation/reuse detection:** `/api/auth/refresh` revokes the presented token, issues a new token in the same family, links `replacedById`, resets expiry within the family cap. Presenting an already-rotated/revoked token revokes the whole family.
- **Logout:** revokes family, clears cookie.
- **Demo login:** `/api/auth/demo` issues a session for the seeded demo user only; rate-limited; no credentials in client code; `503 DEMO_UNAVAILABLE` when unseeded.
- **CSRF:** same-origin SPA/API + `SameSite=Lax` + JSON content type + `Origin` allowlist verification on unsafe methods. No separate CSRF token in this topology. CORS allows only origins listed in `APP_ORIGIN` (comma-separated) with credentials; `POST`/`PUT`/`PATCH`/`DELETE` from a present but unlisted `Origin` return `403 FORBIDDEN`; absent `Origin` (curl, tests, server-to-server) is permitted.
- **Rate limiting and proxy trust:** auth buckets (`auth:login`, `auth:register`, `auth:refresh`, `auth:demo`) use PostgreSQL `RateLimitBucket` fixed windows via one atomic `INSERT ... ON CONFLICT DO UPDATE` statement, keyed as `v1:<scope>:<sha256(ip)>`; neither raw IPs nor emails are stored. `trust proxy` is set to **1** because Vercel terminates TLS at one edge proxy and supplies the client address in `X-Forwarded-For`; do not raise it without adding another trusted proxy hop. `429 RATE_LIMITED` responses carry `Retry-After` and `details.retryAfterSeconds`.
- **Frontend handling:** a single API client sends credentials, normalizes errors, and on a `401` performs one single-flight refresh + retry before redirecting to `/login`. Session tokens are never accessible to JavaScript.

## 7. Tenancy and authorization

- **Data scoping:** organization-owned tables carry `organizationId`; authorization always derives it from the authorized parent chain (organization → project → issue/sprint/comment). Client-supplied ownership IDs are rejected/ignored. A caller can never gain access by passing a different `organizationId`, `projectId`, `assigneeId`, `labelId` or `sprintId`.
- **Visibility:** Owner/Admin can read all projects in their organization. Manager/Developer/Viewer can read only projects where they have an explicit `ProjectMember` row. Assignees must be explicit project members.
- **Role capabilities** (single matrix in `packages/shared`, enforced by API middleware/services):

| Capability | Owner | Admin | Manager | Developer | Viewer |
|---|---|---|---|---|---|
| View org, roster, own profile/notifications | ✅ | ✅ | ✅ | ✅ | ✅ |
| Update organization, manage members | ✅ | ✅ (not Owner role) | — | — | — |
| Create project / label / sprint | ✅ | ✅ | ✅ (sprint requires project membership) | — | — |
| View project + issues/sprints/activity/analytics | ✅ all | ✅ all | project member | project member | project member |
| Edit project, manage project members | ✅ | ✅ | project member | — | — |
| Archive/restore project, delete issue | ✅ | ✅ | — | — | — |
| Create/edit issues, transition status, comment, assign to sprint | ✅ | ✅ | project member | project member | — |
| Start/complete/edit sprint | ✅ | ✅ | project member | — | — |

- **Invariants:** at least one Owner per organization; only an Owner grants/revokes Owner; last Owner cannot be demoted/removed. Removing an org member transactionally removes project memberships and unassigns their issues. Removing a project member unassigns their issues in that project; the project creator cannot be removed.
- **Error semantics:** `404 NOT_FOUND` for resources outside the caller's tenant/project visibility (do not confirm existence); `403 FORBIDDEN`/`DEMO_RESTRICTED` when the resource is visible but the role/demo policy denies the action.
- **Archived projects:** read-only; writes return `409 PROJECT_ARCHIVED`; excluded from default lists/current analytics; restorable by Owner/Admin.

## 8. Core domain workflows

### 8.1 Issue identifiers

Project-scoped uniqueness. `Project.key` is uppercase, immutable, unique per org; `Project.issueCounter` increments in the same transaction as issue insert:

```sql
UPDATE projects SET issue_counter = issue_counter + 1 WHERE id = $1 RETURNING issue_counter;
-- then INSERT issue(project_id, number, ...) with UNIQUE(project_id, number) as backstop
```

The row update serializes concurrent creates. Identifier `${project.key}-${number}` is immutable and never reused; issues are soft-deleted (`deletedAt`), preserving history.

### 8.2 Kanban transitions

`POST /api/issues/:id/transitions { toStatus }` is the only path for later status changes. Allowed edges: Backlog→Todo; Todo→Backlog/In Progress; In Progress→Todo/In Review; In Review→In Progress/Done; Done→In Progress. New issues may start in any non-Done column. Same-state is a no-op. Invalid transitions return `422 INVALID_TRANSITION` with allowed targets and write nothing. Done sets `completedAt`; reopening clears it. Status change, `status_changed` activity and active-sprint snapshot update happen in one transaction. The board applies an optimistic cache update and rolls back on error.

### 8.3 Sprints, snapshots, burndown and velocity

- Lifecycle `PLANNED → ACTIVE → COMPLETED`, one active sprint per project enforced by transaction + partial unique index; completed sprints are immutable.
- On start: require non-future start date; set `startedAt`, baseline `committedPoints`, write `sprint_started`, create initial snapshot.
- On relevant writes affecting an active sprint (issue create, edit estimate/sprint, delete, transition): upsert today's `SprintSnapshot(scopePoints, completedPoints, remainingPoints)` in the same transaction. Never update past snapshots.
- On complete: capture final snapshot **before** rollover, record `completedAt`/`completedPoints`, write `sprint_completed`, then move incomplete issues to the product backlog (`sprintId = null`, status retained).
- Burndown actual = snapshots with carry-forward for missing past days, ending at today (active) or completion date (completed); never future actual points. Ideal line returned separately.
- Velocity = `completedPoints` of the last up to six completed sprints; average computed server-side. Active completion = current Done points / current scope; completed completion = `completedPoints / committedPoints`.

### 8.4 Comments, activity, notifications

- Comments (1–5000 chars, plain text) insert the comment, `comment_added` activity and notifications (reporter, assignee, other commenters; deduplicated; actor excluded) in one transaction.
- Activity events are append-only and written with the business mutation; timeline ordering by `createdAt DESC, id DESC`. `isSeeded` flags sample history.
- Notifications are recipient-scoped; mark-one/read-all affect only the caller's records. The frontend polls on focus/interval and after mutations; no real-time delivery is claimed.

### 8.5 Analytics

Two explicit scopes (ADR-013): a current snapshot (projects, open/completed issues, status/priority distributions, team workload, active/latest completed sprint/velocity) and a date range (issues created and transitions to Done in `[from, to]`, recent activity). Access is limited to the caller's accessible projects. Aggregations run in PostgreSQL via Prisma `groupBy`/`count` and parameterized raw SQL for workload.

### 8.6 Demo mode

- Seed: 2 orgs (Acme Engineering = demo, Nimbus Labs), 12 fictional users including one demo user, 6 projects, 15 labels, 8 sprints, 100 issues, 100 comments, 30 notifications, ~150+ activity events, with consistent history/snapshots and `isSeeded` markers.
- Demo user: Manager + explicit project member on all five Acme projects; Viewer + project member on Nimbus Developer Portal.
- Guard: only create issue, edit issue fields, transition status, add comment, mark own notifications read are allowed for demo users. Everything else mutating returns `403 DEMO_RESTRICTED`.
- Reset: guarded CLI (`db:seed --reset-demo`) transactionally replaces only demo orgs/users; production requires `ALLOW_PRODUCTION_SEED=true`; non-demo data is never touched.

## 9. Frontend architecture

- **Routing:** React Router with public routes (`/`, `/login`, `/register`), protected app routes under `/app` (dashboard, projects, issues, board, sprints, analytics, notifications, settings), and 404. The route map lives in `DEVELOPMENT_PLAN.md` Section 6 and `plan.md` Section 6.
- **Server state:** TanStack Query. Query keys are scoped by organization/project/resource; mutations invalidate affected keys (board, issue, activity, sprint, analytics, notifications). No duplicated server state in global stores; minimal UI/auth context.
- **Auth context:** bootstraps current user via `/api/auth/me`; API client handles single refresh retry; guards redirect unauthenticated users and preserve intended destination.
- **Forms:** React Hook Form with `zodResolver` and shared schemas; server field errors mapped back to fields; toasts via Sonner for success/failure.
- **Board:** dnd-kit sensors (pointer, touch, keyboard), `DragOverlay`, screen-reader announcements; optimistic helper snapshots caches, moves card, rolls back on error and invalidates on settle.
- **Charts:** Recharts responsive components; actual vs ideal burndown clearly differentiated; accessible labels + text/table summary; empty states when no data.
- **Design system:** custom daisyUI theme + tokens (colors, typography, spacing, radii, shadows, focus rings); shared primitives for buttons, fields, dialogs (`<dialog>`), badges, skeletons, empty/error states. Light theme only; motion restrained and reduced-motion aware.
- **UX states:** every page defines loading skeleton, empty, filtered-empty, error-with-retry and success feedback. Controls that are unavailable are disabled/hidden with a visible reason (role, archived, demo-guard).

## 10. Threat model (initial)

| Asset / boundary | Threat | Mitigation |
|---|---|---|
| Session cookie | XSS token theft, CSRF, fixation, replay | HttpOnly/Secure/SameSite=Lax host-only cookie; opaque server-side tokens hashed at rest; rotation + reuse detection revokes family; no tokens in storage; Origin verification on unsafe methods; JSON content type; rate limits. |
| Organization data | Horizontal privilege escalation via ID swapping | Server-derived tenancy from parent resources; strict schemas rejecting client ownership fields; authorization middleware + service checks on every query; 404 for out-of-tenant; two-org integration tests for every resource. |
| Role boundaries | Vertical escalation (Viewer/Developer performing Manager/Admin actions) | Shared capability matrix enforced server-side; last-Owner invariant; Owner-only Owner changes; tests for both allow and deny paths. |
| Issue identifier | Duplicate keys under concurrency | Atomic counter update in transaction + unique constraint; parallel-create test. |
| Demo workspace | Vandalism, spam, destructive writes, privilege escalation via demo account | Shared demo labelled; demo allowlist guard; no demo credentials in client; rate limits on mutations/auth; reset only via guarded CLI; Viewer role in second org; tests for blocked routes. |
| Database | SQL injection, data corruption, migrations breaking prod | Prisma parameterized queries/tagged templates; validated enum/sort whitelists; constraints/FKs/checks; migrations reviewed and applied before deploy with expand/contract; restore point before release. |
| Secrets and logs | Leaked DB URLs, tokens, password hashes, cookies | `.env*` ignored; Vercel/GitHub secrets only; pino redaction; explicit DTOs; no secrets in `VITE_*`; secret scan/QA pass. |
| Public API | Brute force, scraping, denial of service | Auth/demo/mutation rate limits (DB buckets, hashed keys); JSON body size limit; Helmet headers; CORS allowlist; pagination caps; readiness/error handling hides internals. |
| Seed/reset | Accidental production wipe or tampering with real data | CLI only (not exposed as public route); production confirmation env; transaction scoped to demo records; idempotency + non-demo-preservation tests. |
| Supply chain | Vulnerable/malicious dependency | Minimal dependencies; lockfile committed; `pnpm audit` in QA; no native hashing dependency. |

**Trust boundaries:** browser is untrusted; Vercel edge/function is the enforcement point; PostgreSQL is trusted storage; demo data is fictional and labelled; seeded activity is never represented as live collaboration.

## 11. Observability and operations

- `/api/health`: liveness only (no DB), returns version/commit when available.
- `/api/ready`: real `SELECT 1` readiness check; 200/503 JSON without internals. Polled hourly by the external readiness monitor (not every 5 minutes — that would hold Neon Free compute awake and exceed its 100 CU-hour/project/month limit); `/api/health` is the 5-minute uptime target, and a manual `/api/ready` call warms Neon before demos. See `DEPLOYMENT.md` Section 10.
- Structured JSON logs via pino with request ID, method, route, status, duration; cookies/authorization/passwords redacted. Request ID echoed in `X-Request-Id` and error bodies.
- Optional Sentry for API/web errors behind DSN env vars; Vercel logs and deployment history are the baseline.
- Failure handling: DB unavailable → sanitized `503 SERVICE_UNAVAILABLE`; frontend shows error states with retry; readiness returns 503.

## 12. Testing and verification strategy

- Unit tests for business rules (auth primitives, RBAC, transitions, snapshots/velocity, analytics helpers, demo guard).
- API integration tests against real PostgreSQL for every resource, tenancy boundary, role denial, validation, concurrency and transactional behavior.
- Component tests for auth/form/filter/board rollback logic and chart empty states.
- Playwright E2E for the full interview journey (landing → demo → issue create/edit → board valid/invalid move → comment/activity → sprint/burndown → analytics → registration/org), also used for production screenshots and smoke checks.
- CI runs quality, integration (Postgres service), build and E2E; release verification includes live smoke checks. See `DEVELOPMENT_PLAN.md` and `TASKS.md`.

## 13. Open items tracked to later steps

| Item | Step |
|---|---|
| ~~Public URLs, region pairing, Vercel runtime/function limits, Prisma bundling validation, cold/warm latency~~ — resolved in Step 2; see `DEPLOYMENT.md` Section 2 | Step 2 ✅ |
| ~~Exact scrypt cost parameters and benchmark~~ — resolved in Step 4: `scrypt$v1$32768$8$1$…` (N=32768, r=8, p=1, ~32 MiB), hash avg 283.9 ms / verify avg 284.5 ms (5 runs, 2026-12-30) | Step 4 ✅ |
| OpenAPI generation library choice and full schema examples | Step 11 |
| Final font pairing, color tokens, component inventory | Step 13 |
| Optional Sentry/UptimeRobot accounts and monitoring evidence (5-min `/api/health`, hourly `/api/ready`) | Step 20 |
| ~~Vercel Git auto-deploy connection~~ — connected 2026-12-30; repo `yusuf-fasahte-10/devtrack`, Production Branch `main`, push-to-deploy verified | Step 2 ✅ |
