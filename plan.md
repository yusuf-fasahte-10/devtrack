# DevTrack — Implementation Plan

> **Status:** Draft for approval. No implementation has started.
> **Source specification:** `DevTrack_Project_Specification_and_Agent_Instructions.docx`
> **Prepared:** 2026-12-30
> **Working assumption:** A two-week portfolio MVP that must be publicly demoable in an interview, free to host, backed by real persistence, and safe for visitors to explore.

---

## 1. How this plan will be used

1. You review and approve (or edit) this plan.
2. After approval, implementation runs **one step at a time**, in order.
3. After every step I report: what changed, files touched, commands actually run, test results, known issues, and the next step.
4. A step is not "done" until its **Verify / done when** criteria pass. If a gate fails, I stop and explain rather than continue on a broken foundation.
5. Material changes to architecture or scope are recorded in `DECISIONS.md` and raised for approval before being made.

This file is the master plan. During Step 1 it becomes the input for the required living documents (`ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `API_SPECIFICATION.md`, `DEVELOPMENT_PLAN.md`, `TASKS.md`, `DEPLOYMENT.md`, `DECISIONS.md`, `README.md`).

### Current repository and machine state (inspected)

- Repository contains only the specification `.docx`; **no code, no git repository** yet.
- Local tools found: Node `20.19.5`, npm `10.8.2`, pnpm `8.15.6`, git `2.56.1`.
- Not installed: Docker, GitHub CLI (`gh`), Vercel CLI. Docker is not needed with the chosen managed-database approach.
- Local Node/pnpm will be moved to pinned LTS versions (Node 22 LTS, pnpm 10.x) in Step 2; Vercel uses the same runtime.

---

## 2. What we are building

DevTrack is a **multi-tenant project and issue management SaaS** for software teams. It is not a dashboard mockup: every dashboard, board, sprint chart and activity feed must come from persisted PostgreSQL data.

### 2.1 Core product outcomes

| Area | Outcome the interviewer must be able to see |
|---|---|
| Landing + demo | Public landing page; "Explore Demo" enters a clearly labelled seeded workspace without registration; "View Source" opens the repository. |
| Auth + tenancy | Register, login, logout, rotating sessions, profile, organization creation, membership, five roles, and backend rejection of cross-organization access. |
| Projects | Create/edit/archive projects; statuses, dates, creator, members; progress calculated from real issue completion. |
| Issues | Types, priorities, statuses, assignee, reporter, labels, due date, estimate, comments, activity; safe readable IDs such as `DEV-101`; search/filter/sort/pagination. |
| Kanban | Five-column board with drag-and-drop; every drop validated and persisted server-side with an activity event; optimistic UI rolls back on failure. |
| Sprints | Create/start/complete sprints, assign issues, show scope/completion, keep history, compute velocity from completed points, and draw burndown only from dated snapshots. |
| Collaboration | Issue comments, activity timelines, persisted notifications (polled, not live sockets); seeded records are visibly labelled as seeded. |
| Analytics | Server-aggregated projects, active projects, open/completed issues, status/priority distributions, team workload, sprint completion, velocity, recent activity, date ranges and empty states. |
| Operations | Live HTTPS frontend and API, managed PostgreSQL, health/readiness checks, CI, controlled migrations, safe demo seed/reset, rollback notes, and complete documentation. |

### 2.2 Scope decisions

**In scope (P0 + P1 + required demo/ops work):**

- All mandatory P0 flows: foundation, auth, organization isolation, projects, issues, persistent Kanban, demo data/access.
- All P1 flows: comments, activity, notifications (persisted + polling), sprints with real snapshots, analytics.
- Supporting necessities: direct member management (add existing registered users), labels management, profile, OpenAPI docs, health/readiness, CI, deployment, screenshots, docs.

**Deferred (P2 / optional in the specification), deliberately not built in the MVP:**

- Socket.IO / WebSockets and real-time notification delivery (we poll and refetch instead).
- Email invitations (an optional model in the spec); organization admins can add already-registered users directly.
- `@mention` parsing, advanced/custom permissions, email verification, password reset emails, file attachments, multiple assignees, custom workflows, billing, native apps.
- A dark theme toggle (light theme only unless time remains after Step 19; accessibility is not deferred).

These are stated as known limitations rather than represented as working features. No visible control will be a dead placeholder.

### 2.3 Definition of done (from the specification)

- [ ] Visitor can enter the demo without registering, inspect both organizations and projects, and open issue lists.
- [ ] Visitor can create/edit an issue and see the persisted result after refresh.
- [ ] Visitor can drag an issue between columns, invalid moves are rejected, and valid moves survive refresh.
- [ ] Visitor can inspect sprint scope/completion, comments and activity history.
- [ ] Analytics reflect seeded data and newly created/updated data accurately.
- [ ] Cross-organization access and disallowed roles are rejected by the backend and covered by automated tests.
- [ ] Seeded workspace is clearly labelled and safe for public writes; reset is repeatable and cannot wipe non-demo data.
- [ ] Lint, typecheck, unit, integration and build checks pass in GitHub Actions; critical browser journeys pass in Playwright.
- [ ] Public frontend + API are live and manually verified; `/api/health`, `/api/ready`, migrations, CORS/cookies and cold-start behaviour are checked.
- [ ] README, all required docs, and fresh screenshots of the deployed app are complete.

---

## 3. Architecture proposal

### 3.1 Chosen deployment shape: one Vercel project + Neon PostgreSQL

```text
Browser
   │ HTTPS, same origin
   ▼
Vercel project (one origin, e.g. https://devtrack.vercel.app)
   ├── /, /app/*  → static Vite React SPA served from Vercel's CDN
   └── /api/*     → Express API, packaged as a Vercel Node serverless function
                         │ pooled TLS connection
                         ▼
                    Neon PostgreSQL (orgs, projects, issues, sprints, snapshots, activity, sessions)

GitHub (main + PRs) ──► GitHub Actions: lint · typecheck · unit · integration (Postgres service) · build · Playwright
                    └──► Vercel preview/production builds (controlled release)
```

**Why one Vercel project instead of the literal "Vercel frontend + Render backend" suggestion:**

- The SPA and API share one origin. The session cookie is therefore a normal first-party `HttpOnly; Secure; SameSite=Lax` cookie, avoiding cross-site cookie blocking and CORS complexity.
- Vercel serverless functions do not have Render free-tier idle sleep. Cold starts exist but are much shorter and measurable. Neon scales to zero after 5 minutes idle; Step 20 uses a 5-minute uptime monitor on `/api/health` (no DB query), an hourly `/api/ready` DB-readiness check, and manual pre-demo warm-up so Neon Free's 100 CU-hours/project/month limit is not exhausted.
- It keeps hosting at **$0** on Vercel Hobby + Neon Free for a personal portfolio, while still running Express as the real API framework locally and in production.
- Socket.IO is intentionally out of scope, so no persistent Node process is required.

**Important honesty about the deviation:** the spec recommends Vercel + Render. This plan changes only the hosting adapter, not the stack: React/Vite/TypeScript frontend, Express/TypeScript API, PostgreSQL + Prisma. If the Step 2 deployment spike exposes a hard problem with Express + Prisma inside Vercel functions, the documented fallback is **Render Starter (paid, no sleep) for the API + Vercel for the SPA with an `/api` proxy rewrite**, recorded in `DECISIONS.md` before proceeding. Render Free is not an acceptable fallback because its idle spin-down would hurt live interviews.

### 3.2 Stack choices and rationale

| Layer | Choice | Why this choice |
|---|---|---|
| Monorepo | pnpm workspaces: `apps/web`, `apps/server`, `packages/shared`, root `api/index.ts` | One repo/PR/CI; shared Zod schemas and permission rules prevent frontend/backend drift; root `api/index.ts` is the Vercel function entry. |
| Web | React + TypeScript + Vite, React Router, TanStack Query, React Hook Form + Zod, Tailwind CSS + daisyUI (custom theme), dnd-kit, Recharts, Sonner, lucide-react, Motion sparingly | Matches the spec's recommended frontend; Vite output is static and CDN-friendly; TanStack Query handles caching and optimistic board updates; dnd-kit supports pointer + keyboard dragging. |
| API | Node 22 LTS, Express 5, TypeScript, Zod, Prisma, pino, Helmet, cookie-parser, OpenAPI generation | Express keeps the API contract explicit and independently testable; services hold business rules, routes stay thin; Prisma provides typed data access and SQL migrations. |
| Database | Neon PostgreSQL (Postgres-compatible managed service) | Managed backups/branching, pooled runtime connections, separate direct URL for migrations; no local Docker required. |
| Auth | Opaque 256-bit session token in an `HttpOnly` cookie; SHA-256 hash stored in `RefreshToken`; rotation + reuse detection; Node `crypto.scrypt` password hashing | No JWT in browser storage, no native hashing dependency that can break in serverless bundling, one code path for login, refresh and logout. Meets session-refresh and HttpOnly-cookie requirements. |
| Testing | Vitest (unit + API integration with Supertest), Testing Library, Playwright | Fast unit feedback, real-Postgres API tests for tenancy/transactions, real-browser E2E for the interview journey. |
| CI/CD | GitHub Actions + Vercel + Neon | Free, standard, visible to interviewers; CI runs every quality gate on a real Postgres service container. |
| Hosting config | Single Vercel project; function region co-located with the Neon region; preview and production environments | Same-origin cookies, low latency, no idle sleep; region chosen at provisioning and documented. |

**Rejected/avoided:** Next.js (would discard the spec's Express + Vite split and add framework/caching complexity), Docker/local Postgres (Docker is unavailable; Neon branches cover dev/test), Redis (another account/dependency for a demo-scale rate limiter), Socket.IO (optional P2, conflicts with serverless simplicity), JWT access tokens in `localStorage` (unnecessary XSS exposure).

### 3.3 Repository layout

```text
DevTrack/
├── api/index.ts                 # Vercel Node function wrapper exporting the Express app
├── apps/
│   ├── web/                     # Vite React SPA (src/pages, src/features, src/components, src/lib, tests, e2e)
│   └── server/
│       ├── prisma/              # schema.prisma, migrations/, seed source
│       ├── src/                 # app.ts, server.ts, config, middleware, routes, services, repositories, lib, generated client
│       └── tests/               # API integration + unit tests
├── packages/
│   └── shared/                  # Zod schemas, enums, DTO types, RBAC matrix, transition matrix, formatters
├── docs/screenshots/            # Real screenshots of the deployed app
├── .github/workflows/           # CI and optional deploy workflow
├── vercel.json                  # Build/output, function runtime + region, /api routing headers
├── plan.md                      # This plan
├── README.md, ARCHITECTURE.md, DATABASE_DESIGN.md, API_SPECIFICATION.md,
│   DEVELOPMENT_PLAN.md, TASKS.md, DEPLOYMENT.md, DECISIONS.md
└── package.json, pnpm-workspace.yaml, tsconfig.base.json, eslint config, .env.example
```

Prisma Client is generated to a package-local output path so Vercel's function bundler can trace it. The Vercel config, Express catch-all routing, and Prisma engine bundling are all validated in the Step 2 walking skeleton before any product code depends on them.

### 3.4 Request, auth and tenancy flow

```text
Request
  → request ID + structured logger (pino, secrets/cookies redacted)
  → security headers (Helmet), CORS allowlist, Origin check on unsafe methods
  → cookie parsing → rate limit (DB-backed fixed window where needed)
  → Zod validation (params/query/body, shared schemas)
  → requireAuth (hash cookie token, load unexpired non-revoked session + user)
  → resolve organization membership (never trust orgId from client)
  → load project + project membership (Owner/Admin bypass project-membership requirement)
  → capability check from the shared RBAC matrix
  → thin route handler → service (business rules) → Prisma transaction/repository
  → DTO mapper → { data, meta? } response
  → centralized error handler → consistent error envelope + status code + requestId
```

- **Token handling:** login/register/demo create a family + opaque token; only its SHA-256 hash is stored. `/api/auth/refresh` rotates the token, updates the cookie and detects reuse (revoking the family if a rotated token is replayed). Logout revokes the family and clears the cookie. Session lifetime is 7 days sliding with a 30-day family cap. Cookies are `HttpOnly`, `Secure` in production, `SameSite=Lax`, host-only, path `/api`.
- **CSRF posture:** same-origin SPA/API, `SameSite=Lax`, JSON content type, and `Origin` verification on unsafe methods. No CSRF token is needed for this same-origin JSON API; this is recorded as a decision and tested.
- **Local development:** Vite proxies `/api` to the local Express server, so cookies behave exactly as in production. `PORT`, CORS and cookie security flags are environment-driven.
- **Tenant errors:** resources that exist outside the caller's organizations (or outside their visible projects) return `404` to avoid confirming existence; known resources where the role lacks a capability return `403` with a clear code. Both cases are integration-tested across two organizations.

### 3.5 Key business rules fixed by this plan

**Roles and capabilities** (shared matrix; backend always enforces):

| Capability | Owner | Admin | Manager | Developer | Viewer |
|---|---|---|---|---|---|
| View org, members roster, own profile/notifications | ✅ | ✅ | ✅ | ✅ | ✅ |
| Update organization, manage members | ✅ | ✅ (not Owner role) | — | — | — |
| Create projects / labels / sprints | ✅ | ✅ | ✅ | — | — |
| View a project and its issues/sprints/activity/analytics | ✅ all projects | ✅ all projects | project member only | project member only | project member only |
| Edit project, manage its members | ✅ | ✅ | project member only | — | — |
| Archive/restore project, delete issue | ✅ | ✅ | — | — | — |
| Create/edit issues, transition status, comment, assign sprint | ✅ | ✅ | ✅ (if project member) | ✅ (if project member) | — |
| Start/complete/edit sprints | ✅ | ✅ | ✅ (if project member) | — | — |

- Every organization has at least one Owner; only an Owner can grant/revoke the Owner role; the last Owner cannot be removed or demoted. Owners/Admins are not required to have explicit `ProjectMember` rows, but assignees must be explicit project members. Adding a member requires an existing registered user (no invitations in MVP).
- Project progress = `done issues / all non-deleted issues × 100`; zero issues shows `0%` / "No issues yet", never `NaN`.
- Archived projects are read-only (mutations rejected with `409 PROJECT_ARCHIVED`), excluded from default lists and current analytics, and restorable by Owner/Admin.

**Issue identifiers (project-wide scope):**

- Project has an immutable uppercase `key` (`^[A-Z][A-Z0-9]{1,5}$`, unique per organization) and `issueCounter`. Issues store `projectId` + `number`, unique `(projectId, number)`.
- Creation runs in a transaction: `UPDATE projects SET issue_counter = issue_counter + 1 WHERE id = $1 RETURNING issue_counter`, then insert the issue with that number. Row locking serializes concurrent creates; the unique constraint is the final backstop. Identifier `${project.key}-${number}` is immutable and never reused. Example: Developer Portal (`DEV`) produces `DEV-101`.

**Kanban status transitions (validated server-side, shared matrix):**

| From | Allowed to |
|---|---|
| Backlog | Todo |
| Todo | Backlog, In Progress |
| In Progress | Todo, In Review |
| In Review | In Progress, Done |
| Done | In Progress (reopen) |

Same-status calls are no-ops. Any other transition returns `422 INVALID_TRANSITION` with the allowed targets, writes nothing, and the board rolls back the optimistic move and shows the reason. A dedicated `POST /api/issues/:id/transitions` command handles all later status changes; `PATCH /api/issues/:id` rejects `status` so there is one write path. New issues may start in any non-Done column (default Backlog); Done is reachable only through a transition, so every completion has a dated `status_changed` event and `completedAt` is never set without one. Moving to Done sets `completedAt`; reopening clears it.

**Sprints, burndown and velocity:**

- Sprint statuses: `PLANNED → ACTIVE → COMPLETED`; at most one Active sprint per project, enforced by a transaction plus a PostgreSQL partial unique index. Completed sprints are immutable and retained.
- Start: requires a non-future start date; records `startedAt`, the baseline `committedPoints` (never overwritten), activity, and the first dated snapshot. Complete: captures the final snapshot **before** rollover, records `completedAt` and `completedPoints` (Done points at completion), writes `sprint_completed`, then moves incomplete issues (and their not-Done status) to the product backlog (`sprintId = null`) in the same transaction. The completed sprint therefore keeps its Done issues for history while the final snapshot records any unfinished scope truthfully.
- `SprintSnapshot(sprintId, snapshotDate, scopePoints, completedPoints, remainingPoints)` is upserted for **today (UTC date)** whenever an active sprint starts or an issue in it is created, edited (estimate/sprint), deleted, or transitioned. Past rows are never overwritten. Reads carry the last known snapshot forward for days without a write; no actual values are invented for future days. The response includes a separately labelled ideal line (straight line from baseline to zero). Completed sprints show actual snapshots only up to `completedAt`.
- Velocity = `completedPoints` of completed sprints (last 6, average), persisted at completion so later issue edits cannot rewrite history. Active-sprint progress is computed from its current issues; completed-sprint completion is `completedPoints / committedPoints`.

**Demo access and data safety:**

- Seeded workspace: **Acme Engineering** (primary, demo user = Manager and project member of all five Acme projects) and **Nimbus Labs** (second org, demo user = Viewer on the Developer Portal). This gives two-org browsing and a visible role boundary.
- `/api/auth/demo` creates a normal session for the seeded demo user. No demo credentials exist in browser code. If the seed is missing it returns `503 DEMO_UNAVAILABLE`.
- Shared demo workspace is labelled as a shared, seeded demo in the UI. The demo guard allows only safe writes for the demo user: create issue, edit issue fields, transition status, add comment, mark own notifications read. It blocks deletes, organization/member changes, project/sprint/label mutations, and any destructive action with `403 DEMO_RESTRICTED`. All mutations are rate-limited.
- Reset is a CLI/seed operation, not a public endpoint: it transactionally replaces only the two demo organizations and demo users, leaving every other organization/user untouched. It refuses production unless an explicit confirmation env var is present, and is tested for idempotency.

**Demo dataset (deterministic, relative to seed date):**

| Entity | Target | Notes |
|---|---|---|
| Organizations | 2 | Acme Engineering (demo workspace, `isDemoWorkspace=true`), Nimbus Labs |
| Users | 12 | Fictional `@devtrack.demo` identities including one demo user; mixed memberships/roles |
| Projects | 6 | Acme: Payment Gateway (`PAY`), Customer Dashboard (`DASH`), Mobile Application (`MOB`), Authentication Service (`AUTH`), Analytics Platform (`DATA`); Nimbus: Developer Portal (`DEV`) |
| Labels | 15 | Org-scoped, realistic colors/names |
| Sprints | 8 | 4 completed, 1 active (with dated history), 3 planned across projects |
| Issues | 100 | All types/priorities/statuses, assigned/unassigned, some overdue, distributed across sprints/backlog |
| Comments | 100 | Dated sample history, marked `isSeeded` |
| Notifications | 30 | Mostly read history for demo user; others for seeded teammates |
| Activity events | ~150+ | Dated sample history, marked `isSeeded`; generated truthfully so every seeded comment and every seeded Done state has its matching activity event (the 150 target may be slightly exceeded to keep that invariant) |

Seed dates are spread across the last ~90 days and the next few weeks so analytics date presets, velocity and burndown all have meaningful data. Seeded comments/activity/notifications carry `isSeeded=true` and are rendered with a "Sample history" label; they are never presented as live activity.

### 3.6 Visual direction (fixed now, detailed in Step 13)

- **Concept:** an editorial "engineering desk" rather than a generic dark-purple SaaS template. Warm paper-neutral canvas, deep ink typography, crisp hairline borders, one strong signal accent plus restrained semantic status colors, and monospace issue keys/metrics.
- **Landing:** oversized editorial headline, real product screenshot(s) in a browser-window frame, a short feature narrative, an honest explanation of the seeded demo, and clear "Explore Demo" / "View Source" actions. No fake logos, testimonials or invented metrics.
- **App:** cooler neutral canvas, compact information-dense layout, strong hierarchy, project tabs, keyboard-accessible tables/forms/board. Custom daisyUI theme rather than stock components; self-hosted fonts (final pairing chosen in Step 13); light theme only. Motion is limited to purposeful reveals/feedback and respects `prefers-reduced-motion`.

---

## 4. Data model

```text
User 1─* OrganizationMember *─1 Organization 1─* Project 1─* ProjectMember *─1 User
Organization 1─* Label 1─* IssueLabel *─1 Issue
Project 1─* Issue 1─* Comment
Project 1─* Sprint 1─* SprintSnapshot
Issue 1─* Activity;  Project 1─* Activity;  User 1─* RefreshToken
User 1─* Notification;  Organization 1─* Notification
```

All primary keys are UUIDs. All timestamps are UTC `timestamptz`; calendar dates (`startDate`, `targetDate`, `dueDate`, sprint dates, snapshot dates) are date-only. Organization-owned tables carry `organizationId` for direct scoping and indexing, but the server always derives it from the authorized parent resource — client-supplied ownership IDs are validated for consistency and never trusted.

| Entity | Key fields | Constraints, indexes and deletion rules |
|---|---|---|
| **User** | `id`, `name`, `email` (stored lowercase), `passwordHash`, `isDemo`, timestamps | Unique `email`; users are not hard-deleted in MVP. Demo user cannot log in with a password (login endpoint rejects it; only `/api/auth/demo`). |
| **Organization** | `id`, `name`, `slug` unique, `isDemoWorkspace`, timestamps | Unique `slug`; organizations are not deleted in MVP. |
| **OrganizationMember** | `organizationId`, `userId`, `role` (`OWNER`, `ADMIN`, `MANAGER`, `DEVELOPER`, `VIEWER`), `createdAt` | Unique `(organizationId, userId)`; index `userId`; cascade on org/user. Last-Owner invariant enforced in service transactions. |
| **Project** | `id`, `organizationId`, `key`, `name`, `description`, `status` (`PLANNED`, `ACTIVE`, `ON_HOLD`, `COMPLETED`, `ARCHIVED`), `startDate?`, `targetDate?`, `createdById`, `issueCounter`, `archivedAt?`, timestamps | Unique `(organizationId, key)`; indexes `(organizationId, status)`, `(organizationId, archivedAt)`; check `targetDate >= startDate`; project delete is a soft archive; no hard delete. |
| **ProjectMember** | `projectId`, `userId`, `addedById?`, `createdAt` | Unique `(projectId, userId)`; index `userId`; cascade on project/user. Membership alone never grants org-level access. |
| **Label** | `id`, `organizationId`, `name`, `color`, timestamps | Unique `(organizationId, name)`; color validated as hex; delete removes `IssueLabel` joins only. |
| **Issue** | `id`, `organizationId`, `projectId`, `number`, `title`, `description`, `type` (`FEATURE`, `BUG`, `IMPROVEMENT`, `TASK`, `TECH_DEBT`), `status` (`BACKLOG`, `TODO`, `IN_PROGRESS`, `IN_REVIEW`, `DONE`), `priority` (`URGENT`, `HIGH`, `MEDIUM`, `LOW`), `reporterId`, `assigneeId?`, `sprintId?`, `dueDate?`, `estimate?` (integer story points 0–100), `completedAt?`, `deletedAt?`, `createdAt`, `updatedAt` | Unique `(projectId, number)`; indexes `(organizationId, status)`, `(projectId, status)`, `assigneeId`, `sprintId`, `(organizationId, updatedAt)`, `(projectId, deletedAt)`; reporter/sprint/project references restrict or null per rules; issue delete is soft (`deletedAt`) so keys/history are never reused or lost. |
| **IssueLabel** | `issueId`, `labelId` | Composite primary key; cascade on issue/label; service verifies label and issue share the same organization. |
| **Sprint** | `id`, `organizationId`, `projectId`, `name`, `goal`, `startDate`, `endDate`, `status` (`PLANNED`, `ACTIVE`, `COMPLETED`), `startedAt?`, `completedAt?`, `committedPoints?` (baseline at start, never overwritten), `completedPoints?` (Done points recorded at completion), `createdById`, timestamps | Check `endDate >= startDate`; index `(projectId, status)`; partial unique index `(projectId) WHERE status = 'ACTIVE'`; no hard delete in UI; completed rows immutable. |
| **SprintSnapshot** | `id`, `sprintId`, `snapshotDate`, `scopePoints`, `completedPoints`, `remainingPoints`, `capturedAt` | Unique `(sprintId, snapshotDate)`; values non-negative checks; historical rows never updated. |
| **Comment** | `id`, `organizationId`, `issueId`, `authorId`, `body`, `isSeeded`, `createdAt` | Index `(issueId, createdAt)`; body 1–5000 chars; no edit/delete in MVP; author must still be an org member to post. |
| **Activity** | `id`, `organizationId`, `projectId?`, `issueId?`, `actorId?`, `type`, `metadata` (JSON), `isSeeded`, `createdAt` | Indexes `(organizationId, createdAt)`, `(issueId, createdAt)`, `(projectId, createdAt)`, `actorId`; appended in the same transaction as the business write. Types include `issue_created`, `issue_updated`, `status_changed`, `issue_deleted`, `comment_added`, `sprint_started`, `sprint_completed`, `issue_added_to_sprint`, `issue_removed_from_sprint`. |
| **Notification** | `id`, `organizationId`, `userId` (recipient), `actorId?`, `issueId?`, `projectId?`, `type`, `title`, `body`, `readAt?`, `isSeeded`, `createdAt` | Index `(userId, readAt, createdAt)`; only the recipient can read/update; generated in the same transaction as the triggering write. |
| **RefreshToken** | `id`, `userId`, `tokenHash` unique, `familyId`, `expiresAt`, `revokedAt?`, `replacedById?`, `createdAt`, `lastUsedAt?` | Index `(userId, expiresAt)`, `(familyId)`; stores only token hashes; rotation and reuse detection in service. |
| **RateLimitBucket** | `key` (PK), `count`, `resetAt` | Fixed-window limiter for auth/demo/mutation routes; stores hashed IP/email keys, not raw values. |

`Invitation` is intentionally omitted (optional in the spec and deferred). Database constraints are reinforced with raw SQL additions where Prisma's schema cannot express them (partial unique active sprint, check constraints). Migrations and seed are separate commands; seeding never runs automatically on deploy.

**Planned indexes in plain terms:** every tenant lookup path starts with organization scoping; every board/list/filter query is covered by `(projectId, status)`, `(organizationId, status)`, assignee, sprint and `deletedAt`; activity/comment timelines use `(createdAt)` within their parent; notification badge counts use `(userId, readAt)`.

---

## 5. API contract

### 5.1 Conventions

- Base path: `/api`. JSON only. Request IDs accepted/generated and returned as `X-Request-Id`.
- **Success:** single resource `{ "data": { ... } }`; list `{ "data": [ ... ], "meta": { "page": 1, "pageSize": 20, "total": 0, "totalPages": 0 } }`. `204` has no body.
- **Error:** `{ "error": { "code": "STRING_CODE", "message": "Human readable", "details"?: ..., "requestId": "..." } }`.
- **Status codes:** `200` OK, `201` created, `204` deleted/logged out, `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 FORBIDDEN` / `DEMO_RESTRICTED`, `404 NOT_FOUND` (also used for out-of-tenant resources), `409 CONFLICT` (duplicate email/key/label, archived project, state conflict), `422 INVALID_TRANSITION` / `SPRINT_STATE_INVALID` / `BUSINESS_RULE`, `429 RATE_LIMITED`, `503 SERVICE_UNAVAILABLE` (DB/demo unavailable), `500 INTERNAL_ERROR`.
- **Pagination:** `page` default 1, `pageSize` default 20, max 100; deterministic sort with a unique tiebreaker (`id`). Invalid params → `400`.
- **Validation:** all params/query/body validated with shared Zod schemas; `.strict()` rejects unknown ownership fields such as `organizationId` or `reporterId` where the server derives them. Responses are explicit DTOs (no password hashes, no token hashes).
- **Permissions notation:** Public = no session; Auth = any signed-in user; Org member = valid membership in `:organizationId`; Project read = Owner/Admin or explicit project member; Project write = Owner/Admin or project member with Developer/Manager role; Project manage = Owner/Admin or project Manager.

### 5.2 Endpoints

| Method | Path | Access | Purpose / notable rules |
|---|---|---|---|
| POST | `/api/auth/register` | Public | `{name,email,password,organizationName?}`; optional org creation in same transaction; 409 duplicate email; sets session cookie. |
| POST | `/api/auth/login` | Public | Email/password; demo user has no password login; rate-limited; sets session cookie. |
| POST | `/api/auth/demo` | Public | Creates session for seeded demo user; rate-limited; `503 DEMO_UNAVAILABLE` if not seeded. |
| POST | `/api/auth/refresh` | Session cookie | Rotates token/family and cookie; detects reuse; 401 if invalid. |
| POST | `/api/auth/logout` | Session cookie | Revokes family, clears cookie; idempotent. |
| GET | `/api/auth/me` | Auth | Current user, memberships with organizations/roles, unread notification count. |
| PATCH | `/api/auth/me` | Auth | Update own name (profile). |
| GET, POST | `/api/organizations` | Auth | List caller's organizations; create organization (creator = Owner). |
| GET, PATCH | `/api/organizations/:id` | Org member / Owner or Admin | Organization detail + caller capabilities / update name. |
| GET, POST | `/api/organizations/:id/members` | Org member / Owner or Admin | Roster / add existing registered user by email with role. |
| PATCH, DELETE | `/api/organizations/:id/members/:userId` | Owner or Admin | Change role / remove member (last-Owner rules, Owner role only by Owner, transactional cleanup of project memberships + unassign issues). |
| GET, POST | `/api/organizations/:id/labels` | Org member / Manager+ | List org labels / create `{name,color}`. |
| PATCH, DELETE | `/api/labels/:id` | Manager+ in label's org | Rename/recolor / delete label (detaches from issues). |
| GET, POST | `/api/projects` | Auth / Manager+ | List accessible projects in `organizationId` (filters, pagination, computed progress) / create `{organizationId,key,name,description,status,startDate?,targetDate?,memberIds?}`. |
| GET | `/api/projects/:id` | Project read | Detail incl. members, computed progress, status counts, active sprint summary, caller capabilities. |
| PATCH, DELETE | `/api/projects/:id` | Project manage / Owner or Admin | Edit fields/status / soft-archive (restore via PATCH `status`). Archived projects reject writes. |
| GET, POST | `/api/projects/:id/members` | Project read / Project manage | Project members / add org members to project. |
| DELETE | `/api/projects/:id/members/:userId` | Project manage | Remove project member; unassigns their issues in that project in the same transaction; the project creator cannot be removed. |
| GET, POST | `/api/issues` | Project read / Project write | List with `projectId` or `organizationId` + `q,status,priority,type,assigneeId,sprintId,labelIds,sort,order,page,pageSize`; create. Create body: `projectId,title,description,type,priority,status?,assigneeId?,sprintId?,labelIds?,dueDate?,estimate?`; `status` may be any non-Done column. |
| GET, PATCH, DELETE | `/api/issues/:id` | Project read / Project write / Owner or Admin | Detail / update editable fields (not status; not reporter/number) / soft delete. Reference IDs must belong to the issue's org and project. |
| POST | `/api/issues/:id/transitions` | Project write | `{toStatus}`; validates transition matrix; updates status/completedAt; writes `status_changed` activity and snapshots atomically. Invalid → 422. |
| GET | `/api/projects/:id/board` | Project read | Issues grouped by the five columns; optional `sprint=active|backlog|<id>`; Done column capped to 50 most recently completed with metadata. |
| GET | `/api/projects/:id/activity` | Project read | Paginated recent project activity for the project overview and timeline widgets. |
| GET, POST | `/api/issues/:id/comments` | Project read / Project write | Paginated comments (oldest→newest display) / add comment; creates activity + notifications in one transaction. |
| GET | `/api/issues/:id/activity` | Project read | Paginated issue timeline (newest first), includes `isSeeded`. |
| GET | `/api/projects/:id/sprints` | Project read | Sprints with scope/completion metrics, velocity series + average. |
| POST | `/api/sprints` | Project manage | `{projectId,name,goal,startDate,endDate}` → Planned. |
| GET, PATCH | `/api/sprints/:id` | Project read / Project manage | Detail (issues, metrics, burndown series, capabilities) / edit (Planned fields, limited Active goal/end date, never Completed). |
| POST | `/api/sprints/:id/start` | Project manage | Planned→Active; one active per project; non-future start; baseline + first snapshot + activity. |
| POST | `/api/sprints/:id/complete` | Project manage | Active→Completed; stores metrics; moves incomplete issues to product backlog; final snapshot + activity. |
| GET | `/api/analytics/overview` | Org member (data limited to accessible projects) | `organizationId`, `from?`, `to?` inclusive UTC dates; snapshot metrics + range metrics + distributions + workload + sprint/velocity + recent activity. |
| GET | `/api/notifications` | Auth | Caller's notifications (pagination, `unreadOnly`, optional `organizationId`), includes unread count. |
| GET | `/api/notifications/unread-count` | Auth | Cheap badge endpoint for polling. |
| PATCH | `/api/notifications/:id/read` | Owner of notification | Mark one read; other users' notification IDs → 404. |
| POST | `/api/notifications/read-all` | Auth | Mark caller's notifications read (optional org filter). |
| GET | `/api/health` | Public | Liveness: process up, version, timestamp; no DB dependency, no secrets. |
| GET | `/api/ready` | Public | Readiness: real `SELECT 1` against PostgreSQL; 200 ready or 503 not ready; used by uptime monitor. |
| GET | `/api/openapi.json`, `/api/docs` | Public | Generated OpenAPI 3.1 document + Swagger UI. |

**Analytics semantics (documented in the API spec and UI labels):**

- **Current snapshot (not date-filtered):** accessible non-archived projects total/active/by-status; open vs completed issues; status distribution; priority distribution; team workload (open issues and points grouped by assignee, unassigned included); active sprint summary and latest completed sprint with velocity.
- **Selected date range (`from`–`to`, inclusive UTC):** issues created in range, transitions to Done in range (counted from persisted `status_changed` activity, not guessed), and recent activity in range.
- Caller access determines the project set: Owner/Admin → all org projects; Manager/Developer/Viewer → projects they are explicit members of. No accessible projects returns zeros with an explicit empty state, never another tenant's data.
- Implementation uses Prisma `groupBy`/`count` plus parameterized `$queryRaw` for the workload join — real server-side SQL aggregation.

**OpenAPI:** every route declares shared Zod schemas plus method, path, auth/permission summary, status codes and error cases; the document is generated in Step 11, served at `/api/docs`, and checked in CI. `API_SPECIFICATION.md` summarizes conventions, the permission matrix, analytics semantics and error codes, and links to the live/generated spec.

---

## 6. Frontend route map and UX rules

| Route | Access | Purpose |
|---|---|---|
| `/` | Public | Landing: value proposition, real product previews, feature overview, seeded-demo explanation, "Explore Demo", "View Source", responsive nav/footer. |
| `/login`, `/register` | Public (redirect to `/app` if signed in) | Accessible forms with inline validation, server error mapping, demo entry on login, optional workspace name on register. |
| `/app` | Auth | Dashboard: real summary cards (accessible projects/issues), my open items, active sprint highlights, recent activity; onboarding empty state if user has no organization. |
| `/app/projects` | Auth | Accessible projects with status/search filters, progress, role-aware create button. |
| `/app/projects/:projectId` | Project read | Project overview: header/status/dates, progress, active sprint card, issue breakdown, members, recent activity; tabs to Issues, Board, Sprints. |
| `/app/projects/:projectId/issues` | Project read | URL-synced search/filter/sort/pagination list; New Issue (Project write); loading/empty/filtered-empty/error states. |
| `/app/projects/:projectId/board` | Project read | Five-column dnd-kit board with sprint filter, column counts, drag overlay, keyboard sensor; optimistic move + rollback + toast; read-only explanation for Viewer/archived. |
| `/app/projects/:projectId/sprints` | Project read | Planned/active/completed groups, velocity chart/average, create/edit/start/complete (Project manage), disabled-with-reason for others. |
| `/app/projects/:projectId/sprints/:sprintId` | Project read | Sprint header, stats, actual-vs-ideal burndown, issue scope table, assign/remove sprint actions, read-only completed history. |
| `/app/issues/:issueId` | Project read | Issue detail: description, metadata, allowed status actions, edit/delete, comments composer + list, activity timeline with "Sample history" labels. |
| `/app/analytics` | Auth (org-scoped) | Org analytics: date range presets/custom, snapshot KPIs, status/priority charts, workload, sprint/velocity summary, recent activity, scope note, empty/error states. |
| `/app/notifications` | Auth | Notification list, unread filter, mark one/all read, links to issues, empty state. |
| `/app/settings` | Auth | Tabs: Profile (own name), Organization (edit; Owner/Admin), Members (Owner/Admin), Labels (Manager+). Demo/role restrictions explained in place. |
| `*` | Public | Not-found page with navigation back to safety. |

**Cross-cutting UX rules:**

- The selected organization persists in URL/localStorage and is validated against the session; project pages sync the switcher. The demo user lands in Acme Engineering.
- TanStack Query owns server state. A shared API client sends cookies (`credentials: 'include'`), normalizes errors, attempts a single-flight `/api/auth/refresh` and retry once on 401, then clears auth state and redirects to `/login`.
- Every page implements **loading skeleton, empty, filtered-empty, error-with-retry and success feedback**. Forms use RHF + shared Zod schemas and map server field errors. Permission-denied buttons are hidden or disabled with a visible explanation (e.g., "Viewers can't create issues", "Shared demo: this action is disabled").
- Notifications are fetched on focus/interval (~60s) and after mutations; no "live" indicator is shown. Activity/board/analytics queries invalidate after mutations so counts stay consistent.
- Board drag enables pointer, touch and keyboard sensors with dnd-kit `DragOverlay` and screen-reader announcements. Allowed transitions are shown as hints, but the server remains the authority: an invalid drop is optimistically shown, rejected with 422, rolled back, and explained.
- Charts (Recharts) have responsive containers, labelled axes/legends, explicit empty states and a text/table summary so values are not conveyed by color alone. Burndown labels actual vs ideal; no future actual points.
- Accessibility: semantic landmarks, skip link, labelled controls, visible focus, native `<dialog>`/focus-managed modals where needed, contrast-checked custom daisyUI theme, reduced-motion support, keyboard-operable menus/board. Checked at 360px, 768px and 1280px; board scrolls horizontally on small screens.
- Motion (Motion/Framer) is limited to landing reveals, drawers/toasts and subtle state feedback; no animation blocks a workflow.

---

## 7. Test plan

Tests are written alongside the step that introduces the behavior, not only at the end. CI runs on every push/PR; the Step 19 QA pass fills gaps and adds real-browser coverage of the full interview journey.

| Layer | Tooling | What it must prove |
|---|---|---|
| Unit | Vitest | Password hashing/verification; session token hashing/rotation/reuse logic; RBAC capability matrix; Kanban transition matrix; issue-key service edge cases; sprint snapshot/velocity/burndown math; analytics date helpers; demo guard allowlist; DTO/formatter logic. |
| API integration | Vitest + Supertest + real PostgreSQL | Full auth lifecycle (cookie flags, refresh rotation, reuse detection, logout); organization/membership rules; cross-organization access rejection for every resource family; role allow/deny matrix; validation/400s; 404 for missing/out-of-tenant; duplicate email/key/label 409; concurrent issue creation (no duplicate numbers); issue filters/sort/pagination boundaries; soft-delete visibility; transitions (all valid/invalid pairs, no activity on failure); comments/notifications/read permissions; sprint start race (only one active), completion rollover, historical snapshots unchanged by later edits, velocity; analytics expected values across date ranges and scopes; seed idempotency + non-demo preservation; demo restrictions; rate limiting 429; `/api/health` and `/api/ready` including DB-unavailable 503. |
| Frontend component | Vitest + Testing Library | Auth guard/refresh behavior; form validation and server error mapping; URL-synced filter state; permission-gated controls with explanations; board optimistic update helper and rollback on rejected promise; chart/burndown empty states; accessible names for key controls. |
| End-to-end | Playwright (Chromium; mobile viewport smoke) | Landing → Explore Demo → projects → issues; create/edit issue and reload to confirm persistence; board valid move + reload persistence; invalid move rolls back with message; comment + activity; sprint detail/burndown; analytics changes after new issue/Done move; register → create org; demo-restricted actions; notifications mark-read; responsive smoke. Also used to capture README screenshots from the deployed app. |
| Security/ops checks | CI commands, curl, header/cookie inspection, dependency audit | No secrets in repo/bundle/logs; cookie flags; Auth 401/403/404 paths; CORS rejects unknown origins; JSON body limit; rate limits; security headers; health/readiness; production smoke script. |

**Database strategy without local Docker:** local integration tests and Playwright use a dedicated **Neon `test` branch** via `TEST_DATABASE_URL` (schema reset before runs); developers use a `dev` branch. CI uses a GitHub Actions PostgreSQL service container with the same migrations. No test or seed command is allowed to point at production accidentally: scripts refuse `VERCEL_ENV=production`/a guarded `ALLOW_PRODUCTION_SEED` flag unless explicitly intended, and seed/reset only touches demo records.

**Quality commands (exact scripts finalized in Step 2):** `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, `pnpm build`. CI jobs: (1) quality — lint, format, typecheck, unit; (2) integration — Postgres service, migrate deploy, API integration + seed tests; (3) build — shared/server/web production builds; (4) E2E — built app + seeded test DB + Playwright (may run on main/PR depending on runtime; target under ~8 minutes total).

**Verification culture:** a command is reported as passing only after it was actually run in that step; outputs/links are recorded in `TASKS.md`. Visual claims are checked in a real browser, not inferred from code.

---

## 8. Deployment and operations plan

### 8.1 Environments

| Environment | Frontend | API | Database | Purpose |
|---|---|---|---|---|
| Local dev | Vite dev server (`localhost:5173`) proxying `/api` | Express (`localhost:4000`) | Neon `dev` branch | Daily development; cookies behave same-origin through the Vite proxy. |
| Test / CI | Built app served locally for E2E | Express test instance | Neon `test` branch locally; Postgres service container in CI | Automated integration, seed and E2E tests; wiped freely. |
| Preview | Vercel preview deployment | Same Vercel project `/api` | Neon `dev` branch (non-production) | PR review and design QA; never destructive to production data. |
| Production | Vercel production deployment | Same Vercel project `/api` | Neon `main` branch | Public portfolio, seeded demo, uptime checks. |

Vercel function region is set to match the Neon region (chosen at provisioning, e.g. Frankfurt `fra1` + Neon `eu-central-1`, or US East `iad1` + `us-east-1`); the actual choice and latency measurement go in `DEPLOYMENT.md`.

### 8.2 Environment variables (documented in `.env.example` and `DEPLOYMENT.md`)

| Variable | Where | Secret? | Notes |
|---|---|---|---|
| `DATABASE_URL` | API (all envs), local scripts | Yes | Pooled Neon connection string used at runtime. |
| `DIRECT_URL` | Migrations/seed only | Yes | Direct (non-pooled) Neon connection for `prisma migrate deploy`. Not needed in the function runtime if unused there. |
| `APP_ORIGIN` | API | No | Exact allowed browser origin(s) for CORS/Origin checks, comma-separated (e.g. `http://localhost:5173` locally). |
| `NODE_ENV`, `PORT`, `LOG_LEVEL` | API | No | `PORT` for local server; Vercel provides runtime env. |
| `SESSION_COOKIE_NAME` | API | No | Default `devtrack_session`; flags derived from environment. |
| `DEMO_MODE_ENABLED` | API | No | Enables `/api/auth/demo`; default true in demo environments. |
| `ALLOW_PRODUCTION_SEED` | Seed CLI only, transient | No | Required confirmation to seed/reset production demo data; never stored as a normal runtime secret. |
| `VITE_REPO_URL` | Web build | No | Public GitHub URL for "View Source". |
| `VITE_API_BASE_URL` | Web build | No | Defaults to same-origin `/api`; needed only if a fallback proxy/API domain is used. |
| `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | GitHub Actions (if automated deploy) | Yes | Host-managed secrets; never committed. |
| Sentry/UptimeRobot keys (optional) | Host-managed | Yes | Only if monitoring accounts are available; otherwise documented limitation. |

No secret ever enters the web bundle (`VITE_*` values are public by definition), logs (pino redaction), or git (`.env*` ignored except `.env.example`).

### 8.3 Early deployment, release and rollback

1. **Deploy early:** Step 2 puts a real skeleton (static page + `/api/health` + `/api/ready` hitting Neon) on public Vercel HTTPS URLs. This de-risks Express + Prisma bundling, same-origin routing and environment variables before feature work.
2. **Migrations are deliberate:** checked into git; applied with `prisma migrate deploy` to dev → test → production, before deploying code that needs them. Changes follow expand/contract so old and new versions overlap safely. No `migrate dev` or `db push` against production; no auto-seed on deploy.
3. **Release runbook:** run full CI locally/remotely → back up/verify Neon restore point → apply production migrations via direct URL → deploy production (Vercel Git integration for previews; production deploy via documented CLI/GitHub Actions release step after migrations) → run smoke checks (`/api/health`, `/api/ready`, demo login, key page loads) → optionally reset demo data to pristine seed.
4. **Seed/reset:** `pnpm db:seed` for initial demo data; `pnpm db:seed -- --reset-demo` for controlled refresh. Both guard against production accidents, operate transactionally on demo records only, and are idempotent. The exact commands are documented for interview use.
5. **Rollback/recovery:** Vercel instant rollback to the previous deployment for code regressions; forward-fix migrations (expand/contract) instead of destructive down-migrations; Neon point-in-time restore/branch for data recovery. If a migration breaks compatibility, restore/redeploy previous version and fix forward. Written in `DEPLOYMENT.md` with evidence from at least one rollback/restore rehearsal if feasible.
6. **Monitoring/uptime:** `/api/health` (liveness, no DB) + `/api/ready` (DB readiness); pino request logs with request IDs visible in Vercel logs; optional Sentry for exceptions if an account is available; UptimeRobot (or equivalent free monitor) pinging `/api/health` every 5 minutes for uptime and `/api/ready` hourly for DB readiness. Never poll `/api/ready` every 5 minutes on Neon Free: that keeps compute awake nearly 24/7 (~730 h × ≥0.25 CU ≈ ≥182.5 CU-hours/month, over the 100 CU-hour/project allowance and suspending compute until the next billing period). Manual checks: response times, cold start, cookie flags, CORS from disallowed origin.

### 8.4 External dependencies to validate before relying on them

- **Accounts/access needed from you (or browser login during Step 2):** GitHub (public repo + Actions), Vercel (Hobby/free), Neon (free project). Optional: UptimeRobot and Sentry accounts for monitoring. No paid plan is required for this plan. If Render Starter ($7/month) is needed as fallback, I will ask before incurring cost.
- **Validate on Day 1–2 (live, not assumed):** current free-tier quotas/terms, Vercel function limits (duration/memory/bundle size), Node 22 runtime availability, Neon branch limits and cold-resume behaviour, Prisma + Vercel bundling, Vercel Git integration, and whether pnpm 10 installs cleanly in the Vercel build image. Record findings in `DECISIONS.md`/`DEPLOYMENT.md`.
- **If access is blocked at Step 2:** local Steps 1 and 2 scaffolds can proceed, but production deployment is a **hard gate** for the milestone; I will stop and report exactly what credential/action is needed rather than defer deployment to the end. No secrets should be pasted into chat or committed; use local env/CLI login or host secret settings.

---

## 9. Risk register

| # | Risk | Impact / likelihood | Mitigation and trigger |
|---|---|---|---|
| R1 | Express + Prisma inside a Vercel function fails to bundle/route (engines, `api/` catch-all, static SPA coexistence) | High / Medium | Validate with a focused walking skeleton in Step 2 (health + DB query through `/api`, SPA page, production URL) before feature work. Trace Prisma client to a package-local output, check Vercel build logs. **Trigger to fallback:** if not solved within one focused spike, move API to Render Starter + Vercel rewrite proxy (and record decision); never ship a broken deploy. |
| R2 | Cross-site cookies/auth break in production | High / Low (architecture avoids it) | Single origin, host-only cookie, Vite proxy locally. Verify cookie flags + refresh in production on Day 2 with curl/browser. Fallback is same-origin proxy/custom domain. |
| R3 | Tenant data leak or missing role enforcement | Critical / Medium | Central RBAC matrix + authorization middleware/services; no query without org/project scope; 404 out-of-tenant; integration tests across two orgs for every resource; QA includes manual cross-org attempt with a second account. |
| R4 | Duplicate issue keys under concurrency | High / Low | Atomic counter `UPDATE … RETURNING` inside transaction + unique `(projectId, number)`; parallel-create integration test. |
| R5 | Kanban moves look saved but are not, or invalid moves corrupt state | High / Medium | Dedicated transition endpoint, transaction includes activity + snapshot, cache rollback tested, E2E reload check, UI disabled states only as hints. |
| R6 | Burndown/velocity show invented or rewritten history | High / Medium | Dated snapshots only on writes; past snapshots immutable; velocity persisted at completion; tests edit/reopen issues later and assert history unchanged. |
| R7 | Public demo data gets vandalized or reset destroys real data | High / Medium | Shared demo labelled; demo guard allowlist; rate limits; reset scoped to demo orgs/users in transaction; prod confirmation flag; run reset before interviews. Optionally upgrade to isolated demo clones only if shared mode proves inadequate. |
| R8 | Neon/DB cold start or Vercel cold start slows live interview | Medium / High | Co-locate regions; 5-min uptime monitor on `/api/health` plus hourly `/api/ready` check (5-min `/api/ready` polling would exceed Neon Free CU-hours); measure production latency in Step 2/20; manually warm up with `/api/ready` before demo; document timing. If unacceptable, escalate to paid Render/Railway or Neon paid tier with approval. |
| R9 | Free-tier quotas/pricing/terms change (Vercel, Neon, uptime tools) | Medium / Medium | Validate live quotas/terms in Steps 1–2 and again before release; record limits; keep provider-agnostic Express service so moving to Render/Fly/Railway is a small deployment change. |
| R10 | Scope creep (Socket.IO, invitations, mentions, dark mode) consumes two-week budget | High / High | P2 explicitly deferred; each step has exit criteria; no optional feature until Steps 1–19 pass; material changes require approval. |
| R11 | CI slow/flaky or tests depend on mutable shared DB | Medium / Medium | Ephemeral Postgres service in CI; dedicated Neon test branch locally; deterministic seed; serial integration runs; timeouts and traces for Playwright. |
| R12 | Secrets leak or auth/session mistakes | Critical / Low | `.env` ignored; scrypt; hashed opaque tokens; HttpOnly/Secure/SameSite cookies; Origin checks; redacted logs; no tokens/user data in error responses; secret scanning pass in QA. |
| R13 | Missing accounts/CLI or deployment access blocks release | High / Medium | Exact account checklist in Step 1.1; interactive login or tokens; `npx` for CLIs; no Docker or paid tool needed; if blocked, report immediately with exact need. |
| R14 | Visual polish/accessibility slips under time pressure | Medium / Medium | Design system + polished landing scheduled before QA (Steps 13, 18); real screenshots; keyboard/contrast/responsive checks and Playwright/axe checks in Steps 18–19. |

---

## 10. Execution plan: steps, substeps and reasons

**Rules for every step:** start only when the previous step's exit criteria pass; work on a branch or coherent commits; update `TASKS.md` with commands actually run and outcomes; update affected docs in the same step; finish with a step report (files changed, functionality, commands/tests, known issues, next step). Steps map to the spec's milestones as: Steps 1–2 = M0; Steps 3–5 = M1; Steps 6–7 = M2; Steps 8–9 = M3; Steps 10–11 = M4; Step 12 and Steps 19–20 = M5; Steps 13–18 deliver the UI across P0/P1.

**Indicative sequencing (two-week target, adjust only after Step 2):** Days 1–2 → Steps 1–2; Days 3–4 → Steps 3–5; Days 5–7 → Steps 6–9; Days 8–9 → Steps 10–12; Days 10–13 → Steps 13–18; Day 14 → Steps 19–20. Backend goes first because UI built on unverified tenancy/state rules creates expensive rework.

---

### Step 1 — Documentation baseline, decisions and repository setup (M0)

**Outcome:** A git repository with agreed architecture/data/API/test/deployment documents and a tracked task list, before application code exists.
**Why now:** The spec mandates these artifacts before coding; writing them surfaces ambiguities (roles, transitions, demo safety, analytics semantics) while changes are cheap. It also captures the external-account checklist early.

- **1.1 Confirm access and project facts** — Confirm GitHub repo name/visibility (public recommended for "View Source"), Vercel and Neon accounts, region preference, and $0 budget; note current quotas/terms. **Why:** deployment is a day-one dependency; discovering a missing account after building wastes time, and budget decides whether Render Starter is an allowed fallback.
- **1.2 Initialise git and repo hygiene** — `git init`, `.gitignore` (env files, build output, generated client, Playwright artifacts), `.editorconfig`, README skeleton, `.env.example`; pin Node 22 LTS and pnpm 10.x via `.nvmrc`/`packageManager`; install/verify toolchain. **Why:** version pinning prevents local/CI/Vercel drift; ignoring `.env` before any secret exists prevents accidental commits.
- **1.3 Write the required living documents from this plan** — `ARCHITECTURE.md` (components, request flow, threat model), `DATABASE_DESIGN.md` (ERD + constraints), `API_SPECIFICATION.md` (initial contract + permission matrix + analytics semantics), `DEVELOPMENT_PLAN.md`, `TASKS.md` (step/substep checklist), `DEPLOYMENT.md` (environments/env vars/runbook draft), `DECISIONS.md` (stack/hosting/session/demo/key-scope decisions and alternatives). **Why:** interviewers read these; they also keep later implementation honest and make deviations explicit.
- **1.4 Define the quality scripts contract** — Decide root scripts (`dev`, `build`, `lint`, `typecheck`, `test`, `test:integration`, `test:e2e`, `db:migrate`, `db:seed`) and branch/commit conventions. **Why:** consistent entry points let CI, docs and local work share one vocabulary from the first commit.

**Verify / done when:** all eight docs exist with no unresolved core decisions; `git status` is clean after the initial commit; Node/pnpm versions are pinned and reported. **Report after completion.**

---

### Step 2 — Walking skeleton, live deployment and CI bootstrap (M0)

**Outcome:** The real monorepo skeleton is deployed publicly: Vercel serves the SPA, `/api/health` reports liveness, `/api/ready` proves a real Neon query, and GitHub Actions is green.
**Why now:** The biggest technical unknowns are Vercel + Express + Prisma bundling, same-origin `/api` routing and Neon connectivity. Proving them on a tiny app is cheap and satisfies the spec's "deploy early" rule; every later step then deploys onto a known-good pipeline.

- **2.1 Scaffold pnpm workspaces** — Root package/tsconfig/ESLint/Prettier; `packages/shared` with a placeholder exported constant; `apps/server` with Express app factory + `server.ts`; `apps/web` with Vite React TS starter; root `api/index.ts` exporting the Express app; `vercel.json`. **Why:** App-factory separation enables Supertest without ports and lets the same app run locally and as a function.
- **2.2 Implement skeleton endpoints and page** — `/api/health` (no DB), `/api/ready` (`SELECT 1` via Prisma), basic error envelope + request ID + pino; minimal Vite page calls `/api/ready` and displays real status. **Why:** This proves the full request path (browser → Vercel → function → Neon) and the error/logging plumbing before features.
- **2.3 Provision Neon and Vercel, deploy production** — Create Neon project with `main`, `dev`, `test` branches; co-locate Vercel function region; configure env vars; generate/point Prisma at the Neon dev branch; deploy and verify the public URL. If the spike fails, switch to the Risk R1 fallback (Render Starter + Vercel proxy) and record it. **Why:** early public deployment exposes platform limits (runtime, bundle size, cold start, routing) with minimal code to debug; production URL in README from Day 2.
- **2.4 Create CI workflow** — GitHub Actions job(s): pnpm install with cache, lint, format check, typecheck, unit test, build. **Why:** every later step is automatically verified; reviewers can see quality discipline in commit history.
- **2.5 Record measured facts** — Live URLs, cold/warm timings, region pairing, Vercel runtime, observed free-tier limits, and how `/api` + SPA coexistence works. **Why:** assumptions become documented evidence; Step 20 and DEPLOYMENT.md depend on these facts.

**Verify / done when:** public HTTPS SPA loads and displays live API/DB readiness; `/api/health` and `/api/ready` are reachable at the public domain; CI is green; no secrets are committed. **Report after completion — hard gate before feature work.**

---

### Step 3 — Database schema, migrations and test database (M1)

**Outcome:** The complete PostgreSQL schema from Section 4 exists via checked-in Prisma migrations, with raw-SQL constraints/indexes, and both dev and test databases can be created from zero.
**Why now:** Auth, tenancy and every feature depend on these tables and invariants. Putting constraints in the database early prevents data shapes that later code has to work around.

- **3.1 Write Prisma schema** — All models/enums/relations from Section 4, generated client to a package-local path, pooled runtime URL vs direct migration URL. **Why:** typed data access and migration history; package-local generation keeps Vercel bundling reliable (tested in Step 2).
- **3.2 Add raw-SQL migration objects** — Partial unique index for one Active sprint per project; check constraints (estimate range, sprint/target dates, non-negative snapshot points); confirm normalized-email uniqueness and expected indexes. **Why:** Prisma cannot express partial indexes/checks; enforcing them in Postgres protects against races and bad writes from any code path.
- **3.3 Apply migrations to dev/test/prod and verify from scratch** — `prisma migrate deploy` on empty branches; inspect constraints/indexes; document ERD/constraint rationale in `DATABASE_DESIGN.md`. **Why:** a migration that only works on an existing database is not deployable; production schema is ready for the skeleton.
- **3.4 Build the test database harness** — `TEST_DATABASE_URL`; reset helper (truncate domain tables, preserve migration state); CI Postgres service + migrate deploy; local tests use the Neon `test` branch; add a tiny DB smoke test in CI. **Why:** real-Postgres integration tests are required for tenancy/transactions; this avoids mocks and shared-state flakiness.

**Verify / done when:** fresh databases migrate cleanly in dev/test/CI; constraints rejected by tests/SQL checks (e.g., second Active sprint, negative estimate); `/api/ready` still works on the deployed skeleton. **Report after completion.**

---

### Step 4 — API foundation, auth and rotating sessions (M1)

**Outcome:** A hardened Express foundation plus complete register/login/logout/refresh/me flows using HttpOnly cookie sessions and scrypt passwords, covered by integration tests.
**Why now:** Every later route needs the error model, validation, logging, rate limiting and authenticated actor context. Auth/session design is security-critical and easier to test before org/project logic exists.

- **4.1 Core middleware and error handling** — Request ID, pino with redaction, Helmet, CORS allowlist, Origin check on unsafe methods, JSON size limit, cookie parser, Zod validation helpers, `AppError` classes, consistent success/error envelopes, Prisma error mapping, async wrapper. **Why:** one tested error/validation path prevents inconsistent routes and leaked internals.
- **4.2 Password and token primitives** — `scrypt` hash/verify with per-password salt and timing-safe comparison; random 256-bit tokens hashed with SHA-256; session config (TTL, cookie flags, family cap). Unit-test tamper/wrong-password cases. **Why:** pure Node crypto avoids native-module deployment risk and gives explicit control.
- **4.3 Auth service and routes** — Register (optional organization creation deferred to Step 5 transaction; baseline creates user + session), login, refresh rotation with reuse detection, logout revocation, `GET/PATCH /api/auth/me`; demo endpoint returns `503` until Step 12 seed. **Why:** implements the required session lifecycle; reuse detection and rotation are security differentiators to explain in interviews.
- **4.4 Rate limiting and abuse controls** — DB-backed fixed-window limiter on login/register/refresh with hashed keys, `429` + retry info; trust-proxy handling documented for Vercel. **Why:** public auth endpoints need brute-force protection; DB storage works across serverless instances without Redis.
- **4.5 Integration tests** — Register, duplicate email, login (wrong/right, demo rejected, rate-limited), cookie attributes, refresh rotation, old-token replay revokes family, logout, `/me` 401/200, profile validation. **Why:** lock in session behavior before other modules depend on `requireAuth`.

**Verify / done when:** all auth tests pass against real Postgres in CI; cookies verified via Supertest headers; production skeleton still healthy. **Report after completion.**

---

### Step 5 — Organizations, membership, RBAC and tenant isolation (M1)

**Outcome:** Organizations and memberships work end-to-end at the API level; the shared RBAC matrix and reusable authorization guards enforce tenant and role boundaries, proven by cross-org tests.
**Why now:** This is the security backbone for every later resource. Building it before projects/issues means new endpoints plug into existing guards instead of retrofitting authorization.

- **5.1 Organization and membership services/routes** — List/create org (creator Owner; optional org created atomically with registration), get/update org, roster, add existing registered user by email with role, change role, remove member; enforce last-Owner invariant and Owner-only Owner changes; removal transaction cleans project memberships and unassigns issues. **Why:** covers "organization creation and membership" without the optional invitation system; invariants prevent orphaned organizations and dangling assignments.
- **5.2 Shared RBAC + authorization middleware** — Capability matrix in `packages/shared`; backend `requireOrgMember`, `requireOrgCapability`, project access resolver, `resolveAccessibleProjectIds`; 403 vs 404 semantics; attach actor/capabilities DTOs. **Why:** one source of truth prevents endpoint-by-endpoint permission drift and gives the frontend accurate disabled/hidden states.
- **5.3 Wire routes and OpenAPI metadata** — Org and member endpoints with validation, pagination/ordering where relevant, and documented errors. **Why:** keeps the API contract current while the code is fresh.
- **5.4 Integration tests for identity boundaries** — Two orgs/two users: member lists only own orgs; non-member gets 404; Manager/Developer/Viewer denied Owner/Admin actions; Owner vs Admin differences; last-Owner demotion/removal blocked; removed member loses project access and assigned issues are unassigned; duplicate membership rejected. **Why:** tenancy and role enforcement are explicit core requirements; these tests become the regression net for every future route.

**Verify / done when:** all role allow/deny and cross-org tests pass in CI; new org creation and member management usable via API; docs updated. **Report after completion.**

---

### Step 6 — Projects, project membership and labels (M2)

**Outcome:** Project CRUD/archive with computed progress, project member management and org label management are implemented with role/scoping tests.
**Why now:** Projects are the container for issues, sprints, boards and analytics; labels must exist before issues can reference them.

- **6.1 Project service/routes** — List accessible projects in an org with filters/pagination + computed progress and issue counts; create (key validation/immutability, creator auto-member, optional initial members); detail; edit (project manage); soft archive/restore (Owner/Admin); project-member add/remove (org members only; removal unassigns their issues in that project and the project creator cannot be removed, all in one transaction). **Why:** implements required project fields, delete/archive behavior and progress from real issues (counts are zero until Step 7, computed query already in place).
- **6.2 Label service/routes** — Org label list; create/rename/recolor/delete with hex color validation, unique name per org, Manager+ permission; label deletion detaches joins. **Why:** issues need labels; org-scoped labels keep reporting consistent across projects.
- **6.3 Permissions and tenancy tests** — Project visibility for Owner/Admin vs explicit members; Manager+ creation; Developer/Viewer denials; archive blocks writes and hides from default list; duplicate key within org 409, same key in different org allowed; progress math with fixtures; label isolation and unique conflicts; cross-org ID injection rejected. **Why:** catches subtle project-membership vs org-role mistakes early, before issues multiply the paths.

**Verify / done when:** project/label integration tests pass; OpenAPI metadata added; `/api/projects` returns real computed data from test fixtures. **Report after completion.**

---

### Step 7 — Issues, safe identifiers, filtering and pagination (M2)

**Outcome:** Issue create/read/update/soft-delete, atomic project-scoped identifiers, search/filter/sort/pagination, and board data endpoint work with role/tenant enforcement and activity writes.
**Why now:** Issues are the core aggregate; identifiers and query semantics must be stable before the board, comments, sprints and analytics are built on top.

- **7.1 Issue write service with atomic keys** — Transaction: lock/increment `project.issueCounter` via `UPDATE … RETURNING`, insert issue with `number`, validate project not archived, reporter = actor, assignee is project member, labels in same org, sprint in same project; initial status limited to non-Done columns; create/update field rules; soft delete (Owner/Admin) with `deletedAt`; DTO includes identifier `${key}-${number}`. **Why:** concurrency-safe readable IDs are an explicit risk; deriving ownership server-side blocks ID-injection attacks.
- **7.2 Read APIs** — List with projectId/organizationId scope, `q`, multi-status, priority/type/assignee/sprint/labels, whitelisted sort/order, pagination meta; detail with permissions; `GET /api/projects/:id/board` grouped by column with `sprint` filter and capped Done column; `GET /api/projects/:id/activity` for project overview widgets. **Why:** required search/filter/sort/pagination plus an efficient board payload; stable ordering avoids pagination duplicates.
- **7.3 Activity on issue writes** — `issue_created`, field-diff `issue_updated`, `issue_deleted` inside the same transaction; assignment notification when assignee changes and is not the actor. **Why:** audit trail and notifications must not diverge from data; doing it now avoids backfilling later.
- **7.4 Integration tests** — Happy paths; validation (title/description/estimate/enum/dates); unknown/cross-org project, assignee, label, sprint rejected; concurrent creation (e.g., 20 parallel requests → 20 unique sequential numbers, no 5xx); filters/sort/pagination boundaries incl. last page/empty; soft-deleted issues hidden from list/detail/board and not reusing keys; Viewer/Developer/Manager permissions. **Why:** the identifier race and tenant references are high-risk areas that must be proven, not assumed.

**Verify / done when:** all issue/board tests pass in CI; concurrent test proves uniqueness; docs/OpenAPI updated. **Report after completion.**

---

### Step 8 — Server-validated Kanban transitions (M3)

**Outcome:** Status changes happen only through the transition service, obey the matrix, persist atomically with activity, update `completedAt`, and reject invalid transitions cleanly.
**Why now:** The board UI later depends on a trustworthy transition endpoint. Separating the command from field edits makes server-side validation explicit and testable before drag-and-drop is involved.

- **8.1 Transition service and route** — Shared transition matrix; validate current→target, archived project, project write permission; same-state no-op; update status + `completedAt`; append `status_changed` activity with `{from,to}` in one transaction; return updated DTO. Reject `status` in generic PATCH with a clear validation message. **Why:** one write path prevents unauthorized status changes and guarantees audit consistency.
- **8.2 Matrix and failure tests** — Every allowed edge succeeds; every disallowed edge returns 422 and leaves status/activity unchanged; same-state; Done reopen; archived project 409; Viewer denied; out-of-tenant 404. Board endpoint reflects transitions. **Why:** exhaustive matrix tests are small and catch policy regressions cheaply.

**Verify / done when:** transition tests pass; all writes auditable; no direct status mutation path remains. **Report after completion.**

---

### Step 9 — Comments, activity timeline and notifications (M3)

**Outcome:** Issue discussions, paginated activity history and persisted notifications with unread counts/read actions are complete at the API level.
**Why now:** Collaboration builds on the issue model and activity infrastructure from Steps 7–8; it must be finished before sprints/analytics and before the UI consumes timelines and notification counts.

- **9.1 Comment service/routes** — `GET/POST /api/issues/:id/comments`; validate 1–5000 chars plain text; Project write permission; in one transaction insert comment (`isSeeded=false`), `comment_added` activity, and notifications to reporter/assignee/other commenters (deduplicated, excluding actor); pagination. **Why:** meets collaboration requirement and keeps comment/activity/notification consistent.
- **9.2 Timeline and notification services/routes** — Issue activity pagination plus project activity endpoint; notification list with unread count/filter, unread-count endpoint, mark-one-read, mark-all-read; strictly recipient-scoped; org/project context included for links. **Why:** exposes persisted data for issue/project/dashboard timelines and supports polling without real-time infrastructure.
- **9.3 Tests** — Comment permission (Viewer denied), validation, cross-org 404; activity ordering/pagination and `isSeeded` field; notification generation/exclusion/dedupe, read state, cannot read/update another user's notification (404), read-all only affects caller; archived project blocks comments. **Why:** notification IDOR and comment authorization are common bugs interviewers probe.

**Verify / done when:** comment/activity/notification tests pass; timeline data available for later sprints/analytics. **Report after completion.**

---

### Step 10 — Sprints, dated snapshots, burndown and velocity (M4)

**Outcome:** Sprint lifecycle and metrics work with immutable dated history, one active sprint per project, correct completion rollover and velocity.
**Why now:** Sprint planning is P1 and depends on issues/transitions. Building snapshots before analytics means analytics can expose real sprint data without special-casing.

- **10.1 Sprint CRUD and lifecycle** — List with metrics, create (Planned), detail, PATCH rules (Planned editable; Active limited; Completed immutable); start (transaction + permission + non-future start + one-active check/partial index; baseline `committedPoints`, first snapshot, `sprint_started` activity); complete (final snapshot before rollover, record `completedPoints`, `sprint_completed` activity, move incomplete issues to product backlog in the same transaction). **Why:** explicit commands enforce state machine rules that generic PATCH could bypass.
- **10.2 Snapshot service integrated with issue writes** — Capture/upsert today's snapshot on sprint start and any active-sprint issue create/update(estimate/sprint)/delete/transition; read-side carry-forward for missing days; never touch historical dates or fabricate future actual values. **Why:** spec explicitly forbids inventing burndown history; snapshots are simpler and more reliable than reconstructing from events at read time.
- **10.3 Burndown and velocity queries** — Actual series from snapshots (plus separate ideal line), baseline committed/completed/remaining points, active completion from current issues (completed sprint completion from stored `completedPoints / committedPoints`), velocity series/average from completed sprints. **Why:** powers sprint pages and analytics with one definition.
- **10.4 Tests** — Permissions/roles; invalid dates; second Active sprint blocked (including concurrent starts); complete rollover retains non-Done issue status and clears sprint; historical snapshots unchanged after later estimate/status/sprint edits; reopen increases remaining today only; deleting/moving points out updates today; completed sprint immutable; velocity excludes active/planned; seeded snapshot math (later); archived project rejected. **Why:** sprint history bugs are subtle and directly visible in charts.

**Verify / done when:** sprint and snapshot tests pass; burndown output contains dated actual points only up to today; OpenAPI/docs updated. **Report after completion.**

---

### Step 11 — Analytics, OpenAPI and API hardening (M4)

**Outcome:** Real server-aggregated analytics endpoint, generated OpenAPI/Swagger docs, and a security/operational hardening pass over the whole API.
**Why now:** Analytics needs every domain table and activity/snapshot semantics finalized. Finishing docs and security here means the frontend builds against a complete, documented API.

- **11.1 Analytics overview service/route** — Parameterized aggregations for snapshot and date-range semantics from Section 5; accessible project scope; workload join; active/latest-completed sprint + velocity; recent activity; empty scope returns zeros. **Why:** meets analytics requirement with real SQL and prevents cross-project leakage through aggregates.
- **11.2 Analytics tests** — Seed a small known fixture and assert exact counts/distributions/workload/sprint values; range boundary inclusivity; adding an issue and completing one updates snapshot/range numbers; archived/soft-deleted excluded; role-limited project scope changes totals; cross-org denied; empty state; parameter tampering safe. **Why:** aggregate bugs are easy to hide in charts; exact expected numbers catch them.
- **11.3 OpenAPI 3.1 + Swagger UI** — Generate from shared Zod/route metadata; serve `/api/openapi.json` and `/api/docs`; test every registered route appears; finalize `API_SPECIFICATION.md` (auth, permissions, errors, analytics definitions, examples). **Why:** spec requires complete API docs beyond the outline; generated docs cannot silently drift as easily.
- **11.4 Hardening pass** — Review all routes for capability/tenant guards, rate-limit mutations/demo, payload limits, archived guards, error leakage, log redaction, cookie/security headers, CORS; test `/api/ready` with an unavailable DB (503 JSON, no internals); run dependency audit and fix highs. **Why:** batching a focused security review before UI work catches systemic issues once, and health/readiness behavior is verified.

**Verify / done when:** analytics and hardening tests pass; `/api/docs` and `/api/openapi.json` live on preview; no unresolved high-severity audit findings; docs updated. **Report after completion.**

---

### Step 12 — Full demo seed and safe demo mode (M5, pulled before UI)

**Outcome:** A deterministic, repeatable seed populates the exact demo dataset from Section 3.5, `/api/auth/demo` works, demo guardrails are enforced, and reset is safe.
**Why now:** UI development and screenshots need rich, consistent, real data. Building demo access before the frontend lets the public "Explore Demo" flow be tested once and used throughout UI work.

- **12.1 Seed generator** — Deterministic fictional data (2 orgs, 12 users, 6 projects, 15 labels, 8 sprints incl. dated snapshots, 100 issues, 100 comments, 30 notifications, ~150+ activity events including a matching event for every seeded comment and Done state, consistent counters/completedAt/memberships, `isSeeded` flags, relative dates). **Why:** dashboards/charts need meaningful distributions and history; deterministic data makes tests and screenshots repeatable.
- **12.2 Idempotent reset CLI** — Transactionally replace only demo orgs/users; refuse production unless `ALLOW_PRODUCTION_SEED=true`; refuse if non-demo data would be touched; verify counts after run; document `db:seed` and reset. **Why:** shared demo writes require a trustworthy reset that can never wipe a real user's org; spec demands deliberate, safe seeding.
- **12.3 Demo auth and restrictions** — Implement `/api/auth/demo` (session for demo user, rate-limited, 503 if not seeded); demo guard allowlist per Section 3.5; apply as middleware/policy overlay; ensure seeded demo user cannot password-login or gain Owner role; expose `isDemo`, `isDemoWorkspace`, `isSeeded` in DTOs. **Why:** safe public writes without credentials in browser code; enables the required "create/update issue" journey without exposing destructive power.
- **12.4 Tests + apply to dev/test** — Seed twice = same counts, non-demo org/user preserved; reset restores mutated demo records; demo login works; allowed writes persist; blocked actions 403 `DEMO_RESTRICTED`; cross-org demo restrictions (Viewer in Nimbus); snapshot consistency for seeded active sprint. Seed dev/test databases and query counts. **Why:** proves demo safety before it becomes the public landing CTA.

**Verify / done when:** seed/reset tests pass; dev/test branches populated at target counts; `/api/auth/demo` works on preview (or local if preview env not yet seeded) with cookie; OpenAPI/docs updated. **Report after completion.**

---

### Step 13 — Frontend foundation, design system, auth pages and app shell (M1 UI)

**Outcome:** A polished, accessible React foundation: design tokens/custom daisyUI theme, reusable UI primitives, API/auth client, login/register/demo flows, protected app shell with org switcher, navigation, error boundaries and initial org-onboarding state.
**Why now:** Backend contract is stable and seeded data exists. Establishing design and data-fetching patterns first prevents one-off page code and inconsistent visuals.

- **13.1 Visual direction and design system** — Load design/daisyUI guidance; finalize tokens (paper/ink palette, one signal accent, semantic colors, radii, shadows, spacing, type scale), self-hosted fonts, custom daisyUI theme; build primitives (Button, IconButton, Input, Select, Textarea, Field, Badge, Avatar, Card, Tabs, Dialog using native `<dialog>`, Dropdown, Toast, Skeleton, EmptyState, ErrorState, PageHeader, Spinner). Check contrast/focus states. **Why:** a small coherent system is faster than restyling pages later and is the difference between a portfolio project and a template.
- **13.2 API client, auth and query layer** — Typed fetch wrapper (credentials, error normalization, single-flight refresh-once on 401, retry, logout redirect), TanStack Query provider/defaults, AuthProvider bootstrapping `/api/auth/me`, route guards, permission helpers consuming shared matrix. **Why:** one correct auth/caching path avoids per-page bugs and token leakage (no tokens in storage).
- **13.3 Auth pages** — Login, register (optional workspace name), inline Zod validation, server errors, loading/success, demo entry button calling `/api/auth/demo`, redirect-if-authenticated, links between pages. Landing placeholder remains until Step 18. **Why:** required entry points and the demo path; accessible forms set the standard for later forms.
- **13.4 App shell and navigation** — Responsive sidebar + mobile drawer, org switcher (demo lands Acme), notification bell with unread polling hook, user menu/logout, skip link, error boundary, 404, `/app` onboarding empty state for users with no org (create org). **Why:** consistent navigation/context for all subsequent screens; empty state handles the real no-org user.
- **13.5 Component tests and preview check** — Guard/refresh tests, auth form tests, shell keyboard/focus smoke, verify local + preview against real API. **Why:** validates patterns before many pages copy them.

**Verify / done when:** can sign in, register, enter demo, switch org, see unread count, log out; protected routes redirect correctly; component tests pass; no console errors; responsive shell at 360/768/1280. **Report after completion.**

---

### Step 14 — Dashboard, projects, members and settings UI (M2 UI)

**Outcome:** Authenticated dashboard with real summary data; projects list/detail, create/edit/archive, project members; settings for profile, organization, members and labels — all role-aware with real API behavior.
**Why now:** Projects are the context users navigate into; finishing management screens before issue-heavy pages gives every later route its header, tabs and permission patterns.

- **14.1 `/app` dashboard** — Greeting, real KPI cards from `/api/analytics/overview`, my open issues across accessible projects, active sprint highlight, recent activity; loading/empty/error states; onboarding CTA when no org. **Why:** first screen after login must immediately feel like a coherent product backed by real data.
- **14.2 Projects list + project overview** — Cards/rows with status, dates, progress; status/search filters; create/edit/archive dialogs (role-aware, disabled explanations); project overview header, metadata, progress, active sprint card, status counts, members management, recent activity, tabs to child pages. **Why:** covers required project lifecycle UI and computed progress visibility.
- **14.3 Settings tabs** — Profile name editing; Organization name (Owner/Admin); Members table with add-by-email, role change/remove rules, last-Owner messaging; Labels table/create/edit/delete (Manager+); demo guard explains disabled actions. **Why:** exposes membership/roles and labels so the product is administrable beyond seeded data.
- **14.4 Component/manual verification** — Form validation and server-error mapping; role-gated controls; progress updates reflected after data changes; responsive tables/dialogs; tests for key forms and permission gating. **Why:** catches role UI gaps before issues/sprints add more permission combinations.

**Verify / done when:** create/edit/archive project, add/remove member, edit profile, add label, and create a new user org all work against the API; non-privileged roles see accurate disabled/hidden states; tests pass. **Report after completion.**

---

### Step 15 — Issues UI: list, detail, forms, comments, activity, notifications (M2/M3 UI)

**Outcome:** Full issue workflow in the browser: filterable list, create/edit forms, detail with status actions, comments, activity timeline, and notification center.
**Why now:** Issue CRUD is the central interview journey; completing it before the board ensures cards can open real details and mutations/query invalidation are already proven.

- **15.1 Issue list** — URL-synced search (debounced), status/priority/type/assignee/sprint/label filters, sort/order, pagination, clear-filters, filter chips, result count; New Issue (Project write); loading skeleton, empty vs filtered-empty, error retry; responsive rows/table. **Why:** makes backend search/filter/sort/pagination usable and shareable; URL state survives refresh.
- **15.2 Create/edit issue forms** — RHF + shared Zod schemas; project/type/priority/status(on create)/assignee(project members)/sprint/labels/due date/estimate; server field-error mapping; success toast + targeted query invalidation; archived/role restrictions explained. **Why:** required fields and validation consistency; project-member/label/sprint options are scoped correctly.
- **15.3 Issue detail** — Description, metadata side panel, allowed status action buttons with server-rejection handling, edit, delete (Owner/Admin), comments composer/list, activity timeline with "Sample history"/seeded tags and human-readable event copy. **Why:** demonstrates persistence, collaboration and role boundaries on one page; comment/update flows invalidate timeline and analytics queries.
- **15.4 Notifications UI** — `/app/notifications` list, unread filter, mark one/all read, links to issues, empty state; bell count refresh on focus/interval/mutations. **Why:** completes persisted notification feature without claiming real-time delivery.
- **15.5 Tests** — Form validation/server errors; filter URL sync; permission-gated comment/post actions; timeline rendering and seeded label; notification read updates. **Why:** protects complex form/filter behavior before E2E.

**Verify / done when:** create/edit/comment/status-change/delete-as-admin flows work in browser and survive refresh; Viewer/demo restrictions visible and enforced; component tests pass. **Report after completion.**

---

### Step 16 — Kanban board with dnd-kit, optimistic persistence and rollback (M3 UI)

**Outcome:** Five-column board with accessible drag-and-drop, real server-validated moves, optimistic caching, rollback + explanation on failure, and reload persistence.
**Why now:** Board depends on issue DTOs, transition endpoint, activity and query patterns from Steps 7–9 and 15. It is the most interaction-heavy screen and gets a dedicated step.

- **16.1 Board structure and cards** — Five columns from shared enums, cards showing identifier/title/priority/assignee/labels/due date, column counts, sprint filter (active/all/backlog), create-issue shortcut with suitable default status, horizontal scroll on mobile, empty/loading/error states, read-only mode for Viewer/archived with explanation. **Why:** meets card content/layout requirements and ensures the board works on varied data and devices.
- **16.2 dnd-kit drag-and-drop** — Pointer/touch + keyboard sensors, droppable columns, DragOverlay, announcements, drag disabled with explanation when no write permission. Allowed transitions hinted; invalid drops are attempted optimistically so the server's validation is real (not visual-only). **Why:** accessible and honest; the server remains authoritative per spec.
- **16.3 Optimistic mutation + rollback** — `onMutate` cancels queries, snapshots board cache, moves card; `onError` restores snapshot and shows server's `INVALID_TRANSITION` message; `onSettled` invalidates board/issue/activity/analytics/sprint/notification queries; success toast/announcement. **Why:** snappy UX without lying to the user; explicitly required rollback on failure.
- **16.4 Tests and QA** — Unit-test optimistic helper/rollback on rejected promise; component test read-only/disabled states; manual + Playwright later for valid move persistence after reload and invalid move rollback; keyboard drag check; reduced-motion/focus check. **Why:** drag-and-drop is the highest-risk interaction; verify pointer, keyboard and persistence paths.

**Verify / done when:** valid moves persist after hard refresh; invalid moves roll back with a clear message and no activity; Viewer cannot drag; keyboard DnD works; tests pass. **Report after completion.**

---

### Step 17 — Sprints and analytics UI (M4 UI)

**Outcome:** Sprint planning/history pages with real burndown and velocity, plus a responsive analytics dashboard with date ranges, charts, workload and empty/error states.
**Why now:** These screens depend on finalized sprint snapshot/analytics APIs and existing issue/project UI patterns. Keeping them after issue/board flows means charts can be verified against actions users just performed.

- **17.1 Sprints list** — Planned/active/completed groups, sprint cards with dates/progress, velocity chart + average, create/edit/start/complete dialogs (Project manage) with validation, history retained, disabled explanations for Developer/Viewer/demo. **Why:** covers sprint management lifecycle in UI with role clarity.
- **17.2 Sprint detail** — Header/goal/dates/status, scope/completion stats, actual-vs-ideal Burndown chart (Recharts, accessible summary, empty state before snapshots), issue scope table, assign/remove issue actions where allowed, completed sprint read-only history. **Why:** makes dated snapshots visible and honest; issue assignment updates board/sprint/analytics via invalidation.
- **17.3 Analytics page** — Date presets (7/30/90 days, All time) + custom inclusive range, snapshot KPI cards (projects/active/open/completed), throughput range cards, status and priority charts, team workload, active/latest sprint + velocity, recent activity, scope note (projects visible), loading/empty/error states. **Why:** fulfills analytics requirements with server-side aggregations and clear date-range semantics.
- **17.4 Chart/component tests and data checks** — Fixtures for populated and empty data; verify charts render accessible summaries and labels; manual check that creating an issue and moving it to Done updates analytics after invalidation. **Why:** charts must reflect real data; empty states must not look broken.

**Verify / done when:** seeded sprints show plausible burndown/velocity; starting/completing a sprint in a new project updates history and analytics; analytics changes after issue create/Done; no chart errors/console warnings; tests pass. **Report after completion.**

---

### Step 18 — Landing page, real screenshots, design polish and accessibility pass (M5)

**Outcome:** A distinctive public landing page with real product previews and clear CTAs, freshly captured screenshots of the deployed app, and a UI-wide polish/accessibility/responsive pass.
**Why now:** The landing page should showcase the finished product, not a promise; screenshots must come from the real deployed app after seeding and design polish. This is the first impression for interviewers and must not look templated.

- **18.1 Build the landing page** — Editorial hero with concise value proposition, real app screenshot/preview in a browser frame, feature sections (issues, Kanban, sprints/burndown, analytics, multi-tenant roles), honest seeded-demo explanation, tech/architecture credibility strip, Explore Demo (real demo API flow), View Source (`VITE_REPO_URL`), responsive nav/mobile menu, footer; restrained Motion reveals with reduced-motion support; SEO title/description/favicon/OG image. **Why:** meets landing requirements and converts visitors into the demo reliably; no fake logos/testimonials/live activity.
- **18.2 Capture real screenshots** — Use Playwright against the seeded deployed preview app to capture landing, dashboard, board, sprint/burndown, analytics and issue detail at a consistent viewport; store in `docs/screenshots/` and use selected images on landing; re-capture from production after the final release in Step 20 if the build changed. **Why:** spec requires screenshots of the deployed app; real images keep the landing honest and showcase actual craft.
- **18.3 Cross-app polish and control audit** — Consistent tokens/typography/spacing; check wrapping/truncation/long text/long emails; audit every visible button/link/tab/filter/menu/chart tooltip for meaningful action or explained disabled state; remove dead placeholders; ensure success/error/loading/empty states everywhere; keyboard/focus/contrast/aria audit (axe + manual); reduced-motion; 360/768/1280 responsive checks; copy pass removing jargon/fake claims. **Why:** spec explicitly requires every control to work and accessibility/responsiveness are common interview probes.
- **18.4 End-to-end visual check of the public journey** — Landing → Explore Demo → dashboard → project → board → issue → analytics on local/preview; verify demo CTA has pending/error states (e.g., API unavailable message) and no auth flicker. **Why:** the landing CTA is the single most important demo path; test it as a visitor would.

**Verify / done when:** landing works signed-out, Explore Demo enters Acme workspace, View Source points to the real repo, screenshots match the live app, axe/keyboard checks show no critical issues, and 360px layout is usable. **Report after completion.**

---

### Step 19 — QA convergence: Playwright E2E, full matrix, CI and independent bug pass (M5)

**Outcome:** Automated browser coverage of the complete interview journey, all remaining test gaps closed, CI running the full gate, and a documented independent QA pass with found issues fixed and re-tested.
**Why now:** Features are complete; this is the dedicated verification step the spec requires. Separating "build" from "try to break it" surfaces integration and consistency bugs that unit tests miss.

- **19.1 Playwright E2E suite** — Against built web + local API + seeded test DB (CI Postgres service): landing → Explore Demo; browse orgs/projects/issue list; create + edit issue and confirm after reload; valid board move + reload; invalid board move rolls back with message; comment + activity; sprint detail/burndown; analytics updates after new issue/Done; register → create org; demo-restricted action feedback; notifications mark-read; mobile viewport smoke. **Why:** directly mirrors the interviewer journey and proves real browser + cookie + persistence behavior.
- **19.2 Close coverage gaps** — Review Section 7 matrix against actual tests; add missing role/cross-org/validation/duplicate/rate-limit/concurrency/snapshot/analytics/reset/health tests; fix failures at the right layer (not by weakening assertions); optional coverage report for critical services. **Why:** guarantees every mandatory acceptance boundary has an automated guard, not just manual confidence.
- **19.3 Finalize CI** — Add integration and E2E jobs (Postgres service, migrate deploy, seed, Playwright browser install/cache, artifacts for traces/screenshots on failure); keep total runtime reasonable; make required checks pass on the latest commit. **Why:** CI is the public proof of quality; flaky or missing jobs undermine the interview story.
- **19.4 Independent QA pass** — Fresh exploratory session on preview/production: every page/control, console/network errors, rapid clicks/double submits, back/forward, expired session/401 refresh, deep links, empty filters, long text, cross-org attempt with second account, demo restrictions, mobile, headers/cookies, secrets in bundle/logs, seed reset before/after, basic performance trace. Log findings in `TASKS.md` with severity; fix all critical/high and re-run affected tests. **Why:** spec demands a separate QA pass; real usage finds what automated tests do not.

**Verify / done when:** CI green including E2E; all critical/high QA findings closed; every definition-of-done item demonstrably passes; test commands/results recorded. **Report after completion.**

---

### Step 20 — Production release, live verification, monitoring, documentation and final report (M5)

**Outcome:** The final app is live, pristine demo data is seeded, all public URLs and monitoring are verified, docs/screenshots are complete, and the final report matches the spec's required format.
**Why now:** Release is a deliberate, verified operation after QA — not an afterthought. This step turns a working project into a portfolio asset an interviewer can open without guidance.

- **20.1 Pre-release and controlled deployment** — Ensure main is clean/CI-green; verify Vercel/Neon env vars; confirm Neon restore point; apply any remaining production migrations via direct URL; deploy production (after migrations) and confirm deployment ID/commit; if any release step differs from the runbook, update `DEPLOYMENT.md`. **Why:** controlled migration-before-deploy prevents schema/code mismatch; documented deployment is itself an interview deliverable.
- **20.2 Production seed/reset and live QA** — Run the guarded seed/reset against production to restore pristine demo data; run production smoke checks: `/api/health`, `/api/ready`, landing, Explore Demo cookie, browse projects, create/edit issue + reload, valid/invalid board moves, comment, sprint/burndown, analytics, second-account cross-org rejection, CORS rejection, security headers/cookie flags; measure cold/warm latency; reset demo data again after destructive QA so the interview starts clean. **Why:** only the real deployment proves the release; spec requires manual production verification and a clean demo state.
- **20.3 Monitoring and upkeep** — Add UptimeRobot (or equivalent) monitors: `/api/health` every 5 minutes for app uptime (no DB query) and `/api/ready` hourly for DB readiness; never poll `/api/ready` every 5 minutes on Neon Free (it keeps compute awake ~24/7 and exceeds the 100 CU-hour/project monthly allowance). Enable Sentry behind env DSNs if accounts are available; verify a request ID appears in Vercel logs; document what to do on downtime (logs → Neon status → Vercel deployment → rollback) and manual pre-demo warm-up. **Why:** basic error/uptime monitoring within free-tier limits; if optional accounts are unavailable, record the limitation and keep the manual smoke script.
- **20.4 Documentation and screenshots finalization** — README: overview, live demo + source links, features, screenshots, stack, architecture summary, DB overview, API docs link, local setup, env vars, migrations, seed/reset, tests, deployment, known limitations, demo instructions; update ARCHITECTURE, DATABASE_DESIGN, API_SPECIFICATION, DEVELOPMENT_PLAN, TASKS (all outcomes/commands), DEPLOYMENT, DECISIONS; confirm screenshots are from the final deployed build. **Why:** spec lists exact required docs; an interviewer may read the repo before or after the demo, and docs must match what is live.
- **20.5 Final acceptance walkthrough and report** — Walk the Section 2.3 checklist against production, tag `v1.0.0`, ensure GitHub repo and live URLs are public, prepare a short demo script (Landing → Demo → Board move + reload → Sprint → Analytics → 403 cross-org talking point) and deliver the final report in the spec's 10-part format: implemented features; architecture/decisions; frontend/API URLs; repository URL; demo access; seed/migration commands; tests actually run and results; deployment verification; known limitations; unfinished work. **Why:** leaves nothing implied or unverified, and gives a repeatable interview narrative.

**Verify / done when:** public URLs are live and healthy from a fresh browser, all checklist items pass, docs/screenshots match production, demo data is pristine, monitoring is active (or limitation documented), and the final report is delivered. **Report after completion.**

---

## 11. Approval and what I need from you

**To approve this plan, reply with approval (and any edits).** On approval I will begin at Step 1 and report after every step.

Before or during Step 2 I will need:

1. **Accounts/access:** GitHub (public repo recommended), Vercel (free Hobby), Neon (free project) — either browser login when prompted or tokens set in the local environment (never paste secrets into chat). Optional: UptimeRobot/Sentry for monitoring.
2. **Budget confirmation:** $0 assumed. If the Step 2 fallback to Render Starter is needed, it costs roughly $7/month and I will ask first.
3. **Repo name/visibility and source URL** for the landing page's "View Source" button.
4. **Confirmation of the two explicit deviations/choices:** single-origin Vercel SPA + serverless Express API on Neon (not Render), and a shared resettable demo workspace with a write allowlist (not isolated per-visitor sandboxes or read-only demo).

If you prefer strict spec hosting (Vercel frontend + Render backend + Neon) or isolated per-visitor demo clones, say so before approval — both change Steps 2, 12, 13 and 19 and should be decided now rather than mid-build.
