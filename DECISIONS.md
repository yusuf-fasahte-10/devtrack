# DevTrack — Decision Log

> Living record of material technical and product decisions.
> Format: context → decision → consequences / alternatives.
> Approved plan baseline: **2026-12-30** (`plan.md`).

## Index

| ADR | Decision | Status |
|---|---|---|
| 001 | Single pnpm monorepo | Accepted |
| 002 | Single-origin Vercel project + serverless Express + Neon | Accepted (validated live in Step 2) |
| 003 | Opaque rotating cookie sessions, no JWT in browser storage | Accepted |
| 004 | Password hashing with Node `crypto.scrypt` | Accepted |
| 005 | Project-scoped issue keys with atomic counter | Accepted |
| 006 | Strict server-side transition matrix and dedicated transition endpoint | Accepted |
| 007 | Burndown from write-time dated snapshots; velocity persisted at completion | Accepted |
| 008 | Defer Socket.IO/real-time; persisted notifications with polling | Accepted |
| 009 | Shared resettable demo workspace with write allowlist | Accepted |
| 010 | No Docker: Neon branches locally, Postgres service in CI | Accepted |
| 011 | Direct member add for MVP; no invitations | Accepted |
| 012 | Custom daisyUI theme and editorial visual direction; light theme only | Accepted |
| 013 | Analytics split into current snapshot and selected date range | Accepted |

---

## ADR-001 — Single pnpm monorepo

**Context:** The project needs a web app, API, shared validation/permission rules, documentation, and CI. Multiple repositories would add overhead for a two-week solo portfolio project and make contract drift more likely.

**Decision:** One repository with pnpm workspaces: `apps/web`, `apps/server`, `packages/shared`, plus root Vercel entry `api/index.ts` and docs. Node 22 LTS, pnpm 10.x pinned via `.nvmrc` and `packageManager`.

**Consequences:** Shared Zod schemas, DTO types, RBAC and transition matrices have one source of truth; one PR/CI pipeline; simpler deployment. Requires care that the web bundle only imports browser-safe shared modules and that Vercel bundles workspace code correctly (validated in Step 2).

---

## ADR-002 — Single-origin Vercel project + serverless Express API + Neon PostgreSQL

**Context:** The specification recommends React/Vite + Express + PostgreSQL with Vercel for the frontend and a persistent Node host such as Render for the API. Render's free tier sleeps on idle, which is unacceptable for interview demos; paid Render costs money. Socket.IO is optional and deferred (ADR-008), so a persistent process is not otherwise required.

**Decision:** Host the SPA and the Express API in one Vercel project. `/` and `/app/*` serve static Vite assets from the CDN; `/api/*` hits the Express app through a Vercel Node function. Neon provides pooled PostgreSQL. Keep the Express app as a normal app factory so it runs as a long-lived local server and can move to another host with minimal change.

**Consequences:**
- Same-origin cookies and no cross-site cookie blocking; simpler CORS.
- No idle sleep; serverless cold starts still exist and must be measured.
- Free hosting on Vercel Hobby + Neon Free, subject to live quota/terms validation.
- Deployment risk: Express catch-all routing, Prisma engine bundling and Vercel function limits. Mitigated by the Step 2 walking skeleton and a documented fallback.

**Fallback:** If the Step 2 spike fails, deploy the API on Render Starter (paid, no sleep) and keep the SPA on Vercel with a same-origin `/api` proxy rewrite. Requires user approval before incurring cost. Render Free is not an acceptable fallback because of idle spin-down.

**Status note (validated 2026-12-30):** The Step 2 spike passed, so the Render fallback was **not** triggered and no paid resource was created. Live at <https://devtrack-xi-umber.vercel.app>:
- Single Vercel project: Vite SPA + Express 5 API through root `api/index.ts`; `/api/*` rewrites to the function and non-API paths fall back to `index.html`, with unknown API routes returning the JSON 404 envelope.
- Vercel function `api/index` runs `nodejs22.x` in **`iad1`**, 2.4 MB, with Prisma 7 client generated to the package-local path and `@prisma/adapter-pg`; `/api/ready` executes a real `SELECT 1` against Neon `main`.
- Neon project `devtrack` is Free plan, PostgreSQL 18, in **`aws-us-east-1`** (co-located with `iad1`), with `main` / `dev` / `test` branches.
- Measured first-request and warm timings, region evidence, and current Hobby/Neon free-tier limits are recorded in `DEPLOYMENT.md` Section 2. Late-2026 Vercel Hobby fair use explicitly lists SPAs and functions that query databases/APIs; Neon Free scales to zero after 5 minutes idle.
- Operational detail: Vercel **Git integration is connected** to `yusuf-fasahte-10/devtrack` with Production Branch `main`; pushes to `main` auto-deploy production and PR/branch previews use Neon `dev`. `npx vercel deploy --prod --yes` (Vercel's remote builder) remains the fallback. Local `vercel build` + `--prebuilt` on Windows omitted pnpm workspace symlinks and broke the function (`ERR_MODULE_NOT_FOUND`), so that path is not used. GitHub Actions CI and Vercel auto-deploy are both green/verified on `main`.

---

## ADR-003 — Opaque rotating cookie sessions instead of JWT access tokens

**Context:** Auth must support register, login, logout, refresh and HttpOnly secure cookies. Every authenticated request already needs a database lookup for organization/project authorization, so stateless JWT access tokens would not remove the dominant database work.

**Decision:** Use opaque 256-bit random session tokens. Only a SHA-256 hash is stored in `RefreshToken`; the raw token lives solely in an `HttpOnly; Secure` (production) `SameSite=Lax; Path=/api` host-only cookie. `/api/auth/refresh` rotates the token within a family and extends the sliding 7-day expiry up to a 30-day family cap. Replaying a rotated token revokes the family. Logout revokes the family and clears the cookie. No tokens are stored in `localStorage` or exposed to JavaScript.

**Consequences:** XSS cannot read the session; logout/revocation is immediate; one auth path. Each authenticated request incurs a session lookup and update of `lastUsedAt` only on refresh/rotation (not necessarily every request). Same-origin SPA/API plus `SameSite=Lax`, JSON content type and `Origin` verification on unsafe methods provide CSRF protection without a separate CSRF token. If the API is ever hosted cross-site, this decision must be revisited.

---

## ADR-004 — Password hashing with Node `crypto.scrypt`

**Context:** Password hashing must be secure and reliable in Vercel serverless builds. Native modules (argon2/bcrypt) add platform binary risk.

**Decision:** Use Node's built-in `crypto.scrypt` with a per-password 16-byte random salt, versioned encoded hash `scrypt$v1$32768$8$1$<salt>$<hash>`, and `timingSafeEqual` verification. Cost parameters: **N=32768 (2^15), r=8, p=1**, 64-byte derived key (~32 MiB per derivation). Parameters are encoded per hash so they can be raised without invalidating stored passwords. Login uses a dummy verify for missing/demo accounts to avoid account-existence timing signals.

**Consequences:** No native dependency; portable across local/CI/Vercel. Benchmark on the development machine (2026-12-30, Node 22.19.0, 5 runs): hash avg **283.9 ms** (min 280.9 / max 289.7 ms), verify avg **284.5 ms** (min 277.1 / max 290.8 ms). Within the 15 s Vercel function limit and paired with auth rate limits; raising N later is a one-line change plus rehash-on-login.

---

## ADR-005 — Project-scoped issue keys with atomic counter

**Context:** Readable identifiers such as `DEV-101` must be generated safely under concurrent creation. Uniqueness scope (organization vs project) must be defined and enforced.

**Decision:** Uniqueness is **per project**. `Project.key` (uppercase, immutable, unique per organization) plus `Project.issueCounter`. Issue creation runs in one transaction: atomic `UPDATE projects SET issue_counter = issue_counter + 1 WHERE id = ... RETURNING issue_counter`, then insert issue with `number`. Unique `(projectId, number)` is the database backstop. Display identifier is `${key}-${number}` and is never reused.

**Consequences:** Natural Jira-style identifiers per project, no global sequence contention. Concurrent creates serialize on the project row; tested with parallel requests. Moving an issue between projects is not supported in the MVP.

---

## ADR-006 — Strict server-side transition matrix and dedicated transition endpoint

**Context:** Drag-and-drop must not be visual-only; the server must validate transitions and persist activity with rollback on failure.

**Decision:** Status transitions follow an explicit matrix (Backlog→Todo; Todo↔Backlog/In Progress; In Progress↔Todo/In Review; In Review↔In Progress/Done; Done→In Progress reopen). A dedicated `POST /api/issues/:id/transitions` command performs status changes; generic `PATCH /api/issues/:id` rejects `status`. Same-state is a no-op. Invalid transitions return `422 INVALID_TRANSITION`. New issues may start in any non-Done column; Done is reached only via transition. The board updates optimistically and rolls back on rejection.

**Consequences:** One write path for status, guaranteed dated activity for every completion, meaningful server validation that can be demonstrated. Users cannot drag from Todo straight to Done, by design; the UI explains allowed targets.

---

## ADR-007 — Burndown from write-time dated snapshots; velocity persisted at completion

**Context:** Burndown charts must not invent historical progress from current state; completion events without background workers must still produce dated history.

**Decision:** `SprintSnapshot` rows keyed by `(sprintId, UTC snapshotDate)` are upserted for **today only** on sprint start and on relevant issue mutations (create/edit estimate or sprint/delete/transition) affecting an active sprint. Past rows are immutable. Reads carry the last snapshot forward for missing days; future actual points are never fabricated. An ideal line is returned separately. On completion, the final snapshot is captured **before** incomplete issues are moved to the product backlog; `committedPoints` (baseline at start) and `completedPoints` (Done points at completion) are persisted; completed sprints become immutable. Velocity uses the last six completed sprints' `completedPoints`.

**Consequences:** Honest, reproducible charts without a scheduler; reads are simple. Snapshot upserts add a small cost to active-sprint writes. Date buckets use UTC calendar dates consistently.

---

## ADR-008 — Defer Socket.IO/real-time; persisted notifications with polling

**Context:** Real-time collaboration is optional/P2 in the specification. A serverless Vercel API cannot hold long-lived WebSocket connections without additional infrastructure.

**Decision:** Defer Socket.IO/real-time notifications, invitations and advanced permissions. Persist every comment, activity event and notification in PostgreSQL. Clients refetch on mutation, window focus and a polling interval (~60 seconds); the UI never claims "live" updates.

**Consequences:** Zero extra realtime infrastructure/accounts; simpler free deployment; all collaboration data is durable and reconnecting clients always recover from the database. Real-time can be added later on a persistent host with a pub/sub layer if required.

---

## ADR-009 — Shared resettable demo workspace with write allowlist

**Context:** Visitors must enter the demo without credentials and must be able to create/update issues, move them on the board and see persistence. Per-visitor sandbox clones would add significant seeding, cleanup and quota complexity; full write access to shared data would let visitors vandalize the demo.

**Decision:** Seed a clearly labelled **shared** demo workspace (Acme Engineering, plus Nimbus Labs as a second org). `/api/auth/demo` creates a normal session for a seeded demo user (no credentials in browser code). The demo user is Manager + project member in Acme projects and Viewer in Nimbus. A demo guard allows only safe writes: create issue, edit issue fields, transition status, add comment, mark own notifications read. Destructive/admin/project/sprint/label mutations are blocked with `403 DEMO_RESTRICTED`. Seed/reset is a guarded CLI operation that replaces only demo organizations/users inside a transaction and never touches non-demo accounts.

**Consequences:** Simple, free, reliable for interviews; every visitor's changes are real and persistent but shared, so the UI labels the workspace as shared/seeded. Reset before interviews restores pristine data. If sharing proves inadequate, isolated sessions can be added later without changing auth/API fundamentals.

---

## ADR-010 — No Docker: Neon branches locally, Postgres service container in CI

**Context:** Docker is not installed on the development machine. Integration tests still need real PostgreSQL.

**Decision:** Use Neon branches: `dev` for local/preview, `test` for local integration/E2E, `main` for production. CI uses an ephemeral GitHub Actions PostgreSQL service container. Tests reset the dedicated test database via migrations + truncation and refuse production-like targets.

**Consequences:** No local database installation; test branch is shared with local test runs only; CI is isolated and reproducible. Production migrations are run deliberately with `DIRECT_URL`.

---

## ADR-011 — Direct member add for MVP; no invitations

**Context:** `Invitation` is optional in the specification. Organization and project membership must still be manageable.

**Decision:** Organization Owners/Admins can add an **already registered user** by email and assign a role; they can change roles/remove members under last-Owner rules. Project managers can add existing organization members to projects. No invitation emails, tokens or pending states in the MVP.

**Consequences:** Complete membership management without email infrastructure. New users start without an organization and are guided to create one; registration can optionally create the first organization.

---

## ADR-012 — Custom daisyUI theme and editorial visual direction; light theme only

**Context:** Dashboard templates are common in portfolios. The landing page must be distinctive and the app must be cohesive and accessible.

**Decision:** Use Tailwind CSS + daisyUI with a custom theme and design tokens: warm paper-neutral canvas, deep ink typography, crisp hairline borders, one signal accent, semantic status colors, mono issue keys. Landing uses editorial typography, real screenshots and honest demo copy. App is compact and information-dense on a cooler neutral canvas. Light theme only; no dark mode in the MVP. Motion is restrained and respects `prefers-reduced-motion`.

**Consequences:** Coherent, memorable presentation with less surface area to test. Avoids stock daisyUI look and fake marketing content. Exact tokens/fonts are chosen in Step 13 and documented in `ARCHITECTURE.md`/README screenshots.

---

## ADR-013 — Analytics split into current snapshot and selected date range

**Context:** Analytics must show current project/issue health, support date ranges and use real server-side aggregation, without ambiguous date semantics.

**Decision:** Current snapshot metrics (accessible non-archived projects, open/completed issues, status/priority distributions, team workload, active/latest completed sprint, velocity) are not date-filtered. Selected `from`–`to` (inclusive UTC dates) applies to throughput metrics (issues created in range, transitions to Done in range from persisted activity) and recent activity. Headline cards are explicitly labelled. Owner/Admin see all org projects; other roles see only projects they are explicit members of. Aggregation happens server-side with Prisma `groupBy`/`count` and parameterized `$queryRaw` for the workload join.

**Consequences:** Metrics are easy to explain and cannot double-count; date picker has a clear, meaningful effect; empty access scope returns zeros plus an empty state, never another tenant's data.

---

## Pending decisions / follow-ups

| Item | Needed by | Status |
|---|---|---|
| GitHub repository URL/visibility | Step 2 | ✅ Public repo `yusuf-fasahte-10/devtrack` |
| Vercel project + Neon project, region pairing, live URLs | Step 2 | ✅ `devtrack` on Vercel (`iad1`) + Neon (`aws-us-east-1`); <https://devtrack-xi-umber.vercel.app> |
| Exact Vercel runtime/function limits and Prisma bundling approach | Step 2 spike | ✅ Node `nodejs22.x`, 2.4 MB function, Prisma 7 package-local client traced; limits in `DEPLOYMENT.md` §2 |
| Vercel Git auto-deploy connection (GitHub Login Connection) | Before relying on push-to-deploy (optional for Step 3) | ✅ Connected 2026-12-30 — repo `yusuf-fasahte-10/devtrack`, Production Branch `main`; push-to-deploy verified |
| Schema, migrations and test database harness | Step 3 | ✅ Done — full Prisma 7 schema, migration `20261230000000_init` with raw-SQL partial unique index/checks applied to `dev`/`test`/`main`; test helper resets domain tables while preserving `_prisma_migrations`; CI uses `postgres:18` service; `prisma migrate diff` from dev to schema is empty (no drift) |
| API foundation, rotating sessions and auth rate limits | Step 4 | ✅ Done — scrypt params/benchmark recorded in ADR-004; opaque sessions + reuse detection; DB fixed-window buckets (`v1:<scope>:<sha256(ip)>`) with `trust proxy=1`; cookie flags verified via `set-cookie` headers; `demo` returns 503 until Step 12 seed |
| `organizationName` accepted by register schema but org creation deferred | Step 5 | ✅ Done — registration with `organizationName` creates user + organization + initial `OWNER` membership in one transaction and returns the membership; slug collisions get numeric suffixes |
| Shared RBAC location and demo guard timing | Steps 5, 12 | ✅ Step 5 — dependency-free RBAC matrix exported at `@devtrack/shared/rbac` (root export stays dependency-free; web bundle does not pull Zod); org/member schemas at `@devtrack/shared/organizations`. `403 DEMO_RESTRICTED` guard deferred to Step 12 when demo workspaces are seeded |
| Mutating-API and comment-creation rate limit buckets | Steps 8–11 | Pending — auth buckets (login/register/refresh/demo) implemented in Step 4; organization, project, member, label and issue mutations (Steps 5–7) use auth only (mutating buckets deferred until the full mutating route set exists); user+route-group and comment buckets follow with those routes |
| Optional monitoring accounts (Sentry/UptimeRobot) | Step 20 | Optional; use `/api/health` every 5 min + `/api/ready` hourly (5-min `/api/ready` polling exceeds Neon Free's 100 CU-hours/project/month) |
| Real-time collaboration, invitations, mentions, dark mode | Post-MVP | Deferred |
