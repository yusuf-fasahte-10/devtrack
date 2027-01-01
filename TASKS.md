# DevTrack — Tasks and Evidence

> Live checklist for the 20-step plan in `plan.md`. A checkbox is ticked only when the substep and its step-level verification are actually complete. Commands and outcomes are recorded in the Evidence log — never inferred.

## Milestone status

| Milestone | Steps | Status | Notes |
|---|---|---|---|
| M0 — Foundation | 1–2 | ✅ Complete | Steps 1–2 complete; walking skeleton live at <https://devtrack-xi-umber.vercel.app>; CI green |
| M1 — Auth + tenancy | 3–5, 13 | 🟡 In progress | Steps 3–5 complete (schema/migrations/test DB; API foundation + rotating cookie auth; organizations, membership, RBAC and tenant isolation); Step 13 auth UI pending |
| M2 — Projects + issues | 6–7, 14–15 | 🟡 In progress | Steps 6–7 complete (projects, project members, labels, computed progress; issues CRUD, atomic identifiers, filters/sort/pagination, board, project activity, assignment notifications); Steps 14–15 UI pending |
| M3 — Workflow + collaboration | 8–9, 16 | 🟡 In progress | Steps 8–9 complete (server-validated Kanban transitions; comment create/list with atomic activity + deduplicated notifications; issue activity timeline; recipient-scoped notification list/unread-count/read/read-all); Step 16 UI pending |
| M4 — Sprints + analytics | 10–11, 17 | 🟡 In progress | Step 10 complete (sprint lifecycle, dated snapshots, burndown, velocity); Step 11 analytics/OpenAPI/hardening and Step 17 UI pending |
| M5 — Demo, QA, release | 12, 18–20 | ⬜ Not started | |

Legend: ⬜ not started · 🟡 in progress · ✅ complete · ⛔ blocked

## Current gate

**Next action:** Step 11 — analytics, OpenAPI and API hardening (M4). Step 10 is complete: shared strict sprint schemas/DTOs/helpers at `@devtrack/shared/sprints` and sprint capabilities in `@devtrack/shared/rbac`; `GET /api/projects/:id/sprints` with metrics and six-sprint velocity; `POST /api/sprints`; `GET /api/sprints/:id` with issues, capabilities and burndown; state-specific `PATCH /api/sprints/:id`; transactional `POST /api/sprints/:id/start` (baseline, initial snapshot, activity, one-active race guarding via row lock + partial unique index); transactional `POST /api/sprints/:id/complete` (final snapshot before rollover, completed points, activity, incomplete issue rollover); snapshot upserts in active-sprint issue create/update/delete/transition transactions; carry-forward burndown with no future actual points; completed immutability and archived guards; OpenAPI route metadata and unit/integration tests. The public API remains live at <https://devtrack-xi-umber.vercel.app>. See Step 10 evidence, `API_SPECIFICATION.md` §8, and `ARCHITECTURE.md` §8.3.

---

## Step 1 — Documentation baseline, decisions and repository setup ✅

- [x] 1.1 Confirm access and project facts (accounts pending; no tokens found in environment; $0 budget; plan approved)
- [x] 1.2 Initialise git and repo hygiene (`.gitignore`, `.gitattributes`, `.editorconfig`, `.env.example`, `.nvmrc`, `package.json`, `pnpm-workspace.yaml`, `README.md`)
- [x] 1.3 Write required living documents (ARCHITECTURE, DATABASE_DESIGN, API_SPECIFICATION, DEVELOPMENT_PLAN, TASKS, DEPLOYMENT, DECISIONS, README)
- [x] 1.4 Define quality scripts contract (documented in DEVELOPMENT_PLAN.md Section 5; scripts wired in Step 2)

**Step 1 verification:** all 8 documents exist; docs links/files present; tracked files contain no real secrets; git repository initialized on `main`; Node 22.19.0 + pnpm 10.34.10 pinned and binary versions verified. Commands and outcomes in Evidence log.

---

## Step 2 — Walking skeleton, live deployment and CI bootstrap ✅

- [x] 2.1 Scaffold pnpm workspaces (root configs, shared/server/web skeleton, root `api/index.ts`, `vercel.json`)
- [x] 2.2 Implement `/api/health`, `/api/ready` (real DB query), error envelope, request ID, pino; minimal Vite page showing live readiness
- [x] 2.3 Provision Neon (`main`/`dev`/`test`) + Vercel (co-located region), deploy production, verify URL; fallback decision if spike fails — spike passed, fallback not triggered
- [x] 2.4 Create GitHub Actions CI (install, lint, format check, typecheck, unit, build) — run `52611346903` green
- [x] 2.5 Record live URLs, region, runtime, cold/warm timings, free-tier limits in `DEPLOYMENT.md`/`DECISIONS.md` (Vercel Git auto-deploy later connected and verified 2026-12-30)

**Step 2 verification:** ✅ <https://devtrack-xi-umber.vercel.app> serves the SPA and renders live API health + DB readiness (headless Chrome DOM: `Healthy`, `Ready`, `Database responded to SELECT 1.`); `/api/health` and `/api/ready` return 200 over public HTTPS; GitHub Actions CI green; no secrets committed. Full commands/results below.

## Step 3 — Database schema, migrations and test database ✅

- [x] 3.1 Write full Prisma schema (15 models, 6 enums, relations, package-local client output, pooled runtime vs direct migration URLs)
- [x] 3.2 Add raw-SQL migration objects (partial unique active sprint index, 12 check constraints, all documented indexes verified)
- [x] 3.3 Apply migrations to dev/test/prod from empty branches, verify migration status up to date, update DATABASE_DESIGN.md
- [x] 3.4 Test database harness (`TEST_DATABASE_URL`, production-refusal guard, reset helper, CI Postgres 18 service, DB smoke/constraint tests)

**Step 3 verification:** ✅ `20261230000000_init` applied cleanly to fresh empty Neon `dev`/`test`/`main` branches; `migrate status` up to date on all three; Prisma diff from migrated dev schema is empty (no drift); integration tests 12/12 verify tables/indexes/checks/uniques/reset and reject second ACTIVE sprint, negative estimate, bad snapshot math, invalid dates/color/body; `pnpm lint`, `format:check`, `typecheck`, `test` (9), `build` pass; deployed `/api/ready` returns 200 `database: up`. Full evidence below.

## Step 4 — API foundation, auth and rotating sessions ✅

- [x] 4.1 Core middleware/error handling (request ID, pino redaction, Helmet, CORS, Origin check, Zod validation, AppError, envelopes, Prisma error mapping)
- [x] 4.2 Password/token primitives (scrypt, SHA-256 tokens, session config, unit tests)
- [x] 4.3 Auth service/routes (register, login, refresh rotation + reuse detection, logout, me GET/PATCH; demo 503 until Step 12)
- [x] 4.4 Rate limiting (DB fixed-window buckets on auth, 429 details, trust-proxy)
- [x] 4.5 Auth integration tests (validation, duplicates, wrong/right login, cookie flags, rotation, replay revokes family, logout, 401/200, rate limit)

**Step 4 verification:** ✅ Complete: 32 server + 2 web unit tests pass; 33/33 integration tests pass against real PostgreSQL (locally Neon `test` branch; 21 auth/session/rate-limit + 12 DB) and CI run `52730318258` on `b7066a2` is green for both `verify` and `Integration tests (PostgreSQL)`; cookies verified via `set-cookie` headers in unit/integration tests and live production logout (HttpOnly, SameSite=Lax, Path=/api, host-only, Secure in production; cleared cookie on logout); `lint`, `format:check`, `typecheck`, `test`, `build` pass; production `/api/health` and `/api/ready` return 200 on `b7066a2`.

## Step 5 — Organizations, membership, RBAC and tenant isolation ✅

- [x] 5.1 Organization/membership services/routes (create/list/get/update, roster, add existing user, role change, remove with cleanup; last-Owner invariants; optional org on registration)
- [x] 5.2 Shared RBAC + authorization middleware (capability matrix, org/project guards, 403 vs 404, accessible project resolver)
- [x] 5.3 Wire routes + OpenAPI metadata + validation
- [x] 5.4 Integration tests (two-org isolation, role allow/deny, Owner vs Admin, last-Owner, removed member cleanup, duplicate membership)

**Step 5 verification:** ✅ Complete: 45 server + 2 web unit tests pass (8 new RBAC tests, 5 organization schema/slug tests, 1 `BusinessRuleError` test); 45/45 integration tests pass against real PostgreSQL (locally Neon `test` branch; 12 new organization/tenant tests + 21 auth + 12 DB/ready); CI run `52924330721` on `9c49a3d` is green for both jobs; `pnpm lint`, `format:check`, `typecheck`, `test`, `build` pass; member management works via API (create/list/detail/update, roster, add/role change/remove with cleanup); live `/api/health` and `/api/ready` return 200 on `9c49a3d`; docs updated. Full commands/results and known issues below.

## Step 6 — Projects, project membership and labels ✅

- [x] 6.1 Project service/routes (accessible list + progress/counts, create, detail, edit, archive/restore, member add/remove with unassign; creator protection)
- [x] 6.2 Label service/routes (org list/create/rename/recolor/delete, uniqueness, color validation, Manager+)
- [x] 6.3 Permissions/tenancy tests (visibility, creation roles, archive guard, duplicate key, progress math, label isolation, cross-org injection)

**Step 6 verification:** ✅ Complete: project/label routes implemented with shared strict schemas and DTO helpers, progress/counts computed from non-deleted issues, archive/restore and member cleanup enforced in transactions, label organization derived from the label row, and OpenAPI route metadata added. Local `lint`, `format:check`, `typecheck`, unit tests (56 server + 2 web), integration tests, and `build` pass; full commands, counts, timings, CI run and live verification are recorded below.

## Step 7 — Issues, safe identifiers, filtering and pagination ✅

- [x] 7.1 Issue write service (atomic counter in transaction, validations, non-Done initial status, reference ownership checks, soft delete, DTO)
- [x] 7.2 Read APIs (list filters/sort/pagination, detail, board grouped endpoint + sprint filter + Done cap, project activity)
- [x] 7.3 Activity on issue writes (created/updated/deleted, assignment notification)
- [x] 7.4 Integration tests (validation, cross-org refs, 20-way concurrent creation, filters/sort/pagination, soft delete, permissions)

**Step 7 verification:** ✅ Complete: 68/68 unit tests pass (66 server + 2 web); `pnpm test:integration` passes **62/62** tests across 7 files in 1699.92 s against remote Neon `test` branch (53 existing + 9 new issue tests); 20 parallel creations produce unique sequential numbers with no 5xx and correct counter; `pnpm lint`, `format:check`, `typecheck`, `test` and `build` pass; OpenAPI route metadata and Step 7 API/decision notes updated. Full commands, files, known issues and CI/live evidence below.

## Step 8 — Server-validated Kanban transitions ✅

- [x] 8.1 Transition service/route (matrix, archived guard, same-state no-op, status/completedAt, activity atomic, rejection of status in PATCH)
- [x] 8.2 Matrix/failure tests (all allowed/disallowed edges, no side effects on failure, Done reopen, archived, Viewer denied, out-of-tenant 404, board reflects)

**Step 8 verification:** ✅ Complete: 69/69 unit tests pass (67 server + 2 web); targeted transitions integration file 3/3 passed in 219.56 s; full `pnpm test:integration` **65/65** passed across 8 files in **1550.90 s** against remote Neon `test` branch; all allowed edges, every disallowed edge (422 with `details.allowed`, no status/`completedAt`/activity/`updatedAt` changes), same-state no-op, Done `completedAt` set, DONE reopen clears, roles, archived `409`, missing/soft-deleted/cross-tenant `404`, invalid body `400`, PATCH `status` rejection, activity metadata/actor/`isSeeded=false`, board reflection and concurrent serialization covered; lint/format/typecheck/build pass. Full evidence, CI run and live checks below.

## Step 9 — Comments, activity timeline and notifications ✅

- [x] 9.1 Comment service/routes (GET/POST, plain text 1–5000, Project write, atomic activity + dedup notifications excluding actor)
- [x] 9.2 Timeline/notification services/routes (issue + project activity, list/unread count, mark one/all read, recipient-scoped)
- [x] 9.3 Tests (comment perms/validation/cross-org, activity order/isSeeded, notification recipients/read isolation, archived guard)

**Step 9 verification:** ✅ Complete: 77/77 unit tests pass (75 server + 2 web); targeted collaboration integration file 4/4 passed in 209.59 s; full `pnpm test:integration` **69/69** passed across 9 files in **2303.64 s** against remote Neon `test` branch; lint, format, typecheck and build pass. Comments (oldest-first pagination, plain-text validation, Viewer 403, archived 409, atomic activity + deduplicated notifications, rollback on failure), issue activity (newest-first, `isSeeded`, actor/issue context, tenant isolation), and recipient-scoped notification list/unread-count/read/read-all with 404 isolation are covered. Full evidence, CI run and live checks below.

## Step 10 — Sprints, dated snapshots, burndown and velocity ✅

- [x] 10.1 Sprint CRUD/lifecycle (list/velocity, create, detail, PATCH rules, start with baseline + one-active check, complete with pre-rollover final snapshot + rollover)
- [x] 10.2 Snapshot service integrated with active-sprint issue writes; historical dates immutable; carry-forward reads
- [x] 10.3 Burndown/velocity queries (actual vs ideal, baseline/completed/remaining, active vs completed completion, velocity)
- [x] 10.4 Tests (roles, dates, concurrent start, rollover, history immutability on later edits, reopen/move/delete snapshot effects, completed immutable, archived guard, velocity scope)

**Step 10 verification:** ✅ Complete: 88/88 unit tests pass (86 server + 2 web); targeted sprints integration file 7/7 passed in 604.69 s; full `pnpm test:integration` **76/76** passed across 10 files in **2969.46 s** against remote Neon `test` branch; lint, format, typecheck and build pass; sprint lifecycle, snapshots, carry-forward, burndown, velocity, concurrency, rollover, immutability and archived guards covered; OpenAPI route metadata and docs updated. Full evidence below.

## Step 11 — Analytics, OpenAPI and API hardening ⬜

- [ ] 11.1 Analytics overview service/route (snapshot + range scopes, accessible projects, workload, sprint/velocity, recent activity, empty scope)
- [ ] 11.2 Analytics tests (exact fixtures, inclusive boundaries, create/Done updates, archived/deleted exclusions, scope changes by role, cross-org, empty, tamper safety)
- [ ] 11.3 OpenAPI 3.1 + Swagger UI, route-coverage test, finalize API_SPECIFICATION.md
- [ ] 11.4 Hardening pass (guards review, rate limits, limits, archived guards, error leakage, redaction, test readiness 503 with bad DB, dependency audit)

**Step 11 verification (pending):** analytics/hardening tests pass; `/api/docs` and `/api/openapi.json` live on preview; no high audit findings.

## Step 12 — Full demo seed and safe demo mode ⬜

- [ ] 12.1 Deterministic seed generator (all target counts, dates, snapshots, activity coverage, isSeeded, counters)
- [ ] 12.2 Idempotent reset CLI (demo-only transaction, production guard, non-demo preservation, count verification, docs)
- [ ] 12.3 Demo auth + restrictions (`/api/auth/demo`, demo guard allowlist, DTO flags, no password login/owner escalation)
- [ ] 12.4 Seed/demo tests + apply to dev/test (seed twice, reset restore, preserved non-demo, allowed/blocked demo writes, Viewer in Nimbus, snapshot consistency)

**Step 12 verification (pending):** seed/reset tests pass; dev/test populated; demo login works on preview/local cookie.

## Step 13 — Frontend foundation, design system, auth pages and app shell ⬜

- [ ] 13.1 Visual direction/design system (tokens, fonts, custom daisyUI theme, primitives, contrast/focus)
- [ ] 13.2 API client/auth/query layer (credentials, error normalization, single-flight refresh, QueryClient, AuthProvider, guards)
- [ ] 13.3 Auth pages (login, register optional workspace, validation, server errors, demo entry, redirects)
- [ ] 13.4 App shell/navigation (responsive sidebar/drawer, org switcher, notification bell polling, user menu/logout, skip link, 404, no-org onboarding)
- [ ] 13.5 Component tests + preview check (guards/refresh, auth forms, shell a11y, responsive 360/768/1280)

**Step 13 verification (pending):** sign in/register/demo/switch org/unread/logout work; guards correct; console clean.

## Step 14 — Dashboard, projects, members and settings UI ⬜

- [ ] 14.1 `/app` dashboard (real KPI cards, my open issues, active sprint highlight, recent activity, states, onboarding)
- [ ] 14.2 Projects list + overview (filters, create/edit/archive/restore, progress, active sprint card, members, recent activity, tabs)
- [ ] 14.3 Settings (profile, organization, members add/role/remove, labels CRUD, demo/role explanations)
- [ ] 14.4 Component/manual verification (forms, server errors, role gating, responsive, tests)

**Step 14 verification (pending):** project/member/profile/label/org flows work against API; role-gated controls accurate.

## Step 15 — Issues UI: list, detail, forms, comments, activity, notifications ⬜

- [ ] 15.1 Issue list (URL-synced search/filters/sort/pagination, clear, New Issue, loading/empty/filtered-empty/error, responsive)
- [ ] 15.2 Create/edit forms (RHF + shared Zod, all fields, server error mapping, invalidation, restrictions)
- [ ] 15.3 Issue detail (metadata, allowed transitions, edit, delete admin, comments, activity with seeded tags)
- [ ] 15.4 Notifications UI (list, unread filter, mark read/all, links, empty, polling)
- [ ] 15.5 Tests (form validation/errors, URL sync, comment permissions, timeline seeded label, notification reads)

**Step 15 verification (pending):** issue flows persist after refresh; restrictions visible and enforced; tests pass.

## Step 16 — Kanban board with dnd-kit, optimistic persistence and rollback ⬜

- [ ] 16.1 Board structure/cards (columns, fields, counts, sprint filter, create shortcut, scroll, read-only modes, states)
- [ ] 16.2 dnd-kit drag-and-drop (pointer/touch/keyboard sensors, overlay, announcements, hints, permission gating)
- [ ] 16.3 Optimistic mutation + rollback (onMutate snapshot/cancel/move, onError restore + message, onSettled invalidation)
- [ ] 16.4 Tests/QA (optimistic helper unit tests, read-only component tests, persistence and invalid rollback checks, keyboard/focus)

**Step 16 verification (pending):** valid moves persist after hard refresh; invalid moves roll back; Viewer read-only; keyboard DnD works.

## Step 17 — Sprints and analytics UI ⬜

- [ ] 17.1 Sprints list (groups, cards, velocity + average, create/edit/start/complete, disabled reasons)
- [ ] 17.2 Sprint detail (header, stats, actual-vs-ideal burndown, scope table, assign/remove, completed read-only)
- [ ] 17.3 Analytics page (date presets/custom, KPI cards, throughput, status/priority charts, workload, sprint/velocity, recent activity, scope note, states)
- [ ] 17.4 Chart/component tests + data checks (fixtures, empty, accessible summaries, updates after new/Done issue)

**Step 17 verification (pending):** seeded charts plausible; lifecycle updates; analytics reacts to issue changes; no chart warnings.

## Step 18 — Landing page, real screenshots, design polish and accessibility pass ⬜

- [ ] 18.1 Landing page (editorial hero, real preview, features, demo honesty, tech strip, CTAs, nav/footer, Motion, SEO/OG)
- [ ] 18.2 Capture real screenshots from deployed seeded app into docs/screenshots and landing
- [ ] 18.3 Cross-app polish/control audit (tokens, text wrap, every control works/explained disabled, states, a11y/axe, reduced motion, responsive, copy)
- [ ] 18.4 Public journey check (landing → demo → board → issue → analytics, demo CTA pending/error, no auth flicker)

**Step 18 verification (pending):** landing works signed out; demo enters Acme; View Source real; screenshots match; no critical a11y issues; 360px usable.

## Step 19 — QA convergence: Playwright E2E, full matrix, CI and independent bug pass ⬜

- [ ] 19.1 Playwright E2E suite (demo journey, create/edit persistence, board valid/invalid moves, comment/activity, sprint/burndown, analytics update, register/new org, demo restrictions, notifications, mobile smoke)
- [ ] 19.2 Close test-matrix gaps (roles, cross-org, validation, duplicates, rate limits, concurrency, snapshots, analytics, reset, health; fix at right layer)
- [ ] 19.3 Finalize CI (integration + E2E jobs, Postgres service, seed, browser install/cache, artifacts; reasonable runtime; required checks green)
- [ ] 19.4 Independent QA pass (exploratory preview/prod; every page/control, console/network, double submits, history/back, 401 refresh, deep links, long text, cross-org, demo restrictions, mobile, headers/cookies, secret scan, seed reset, performance; log/fix/re-test)

**Step 19 verification (pending):** CI green including E2E; critical/high findings closed; every done item passes; evidence recorded.

## Step 20 — Production release, live verification, monitoring, documentation and final report ⬜

- [ ] 20.1 Pre-release/controlled deployment (clean main, CI green, env check, restore point, prod migrations, deploy, verify commit)
- [ ] 20.2 Production seed/reset + live QA (pristine seed, health/ready, demo cookie, journeys, cross-org, CORS/headers/cookies, latency, reset after QA)
- [ ] 20.3 Monitoring/upkeep (uptime monitor on `/api/health` 5-min + `/api/ready` hourly — never 5-min ready polling, optional Sentry, request-ID log check, downtime/rollback docs + manual pre-demo warm-up)
- [ ] 20.4 Finalize docs/screenshots (README + all docs, real screenshots from final build, known limitations)
- [ ] 20.5 Final acceptance walkthrough and 10-part report; tag `v1.0.0`; demo script; repo/URLs public

**Step 20 verification (pending):** production URLs healthy from fresh browser; all checklist items pass; docs/screenshots match; demo pristine; monitoring active or documented; final report delivered.

---

## Evidence log

### Step 1 — 2026-12-30

**Scope:** Documentation baseline + repository/toolchain setup only. No application code, no deployments, no test suites yet.

| Command / check | Outcome |
|---|---|
| Read specification `.docx` (Python stdlib `zipfile` + `xml.etree.ElementTree`) | Full document parsed: sections 1–15, 150 content blocks (149 non-empty paragraphs, 1 table) plus header/footer. No extra embedded instructions in header/footer. |
| Directory inspection | Initially only `DevTrack_Project_Specification_and_Agent_Instructions.docx`. After Step 1: docs/config files below. |
| `node --version` | `v20.19.5` on default PATH (system Node remains 20 after `nvm use`; nvm symlink update needs elevation). |
| `"$APPDATA/nvm/v22.19.0/node.exe" --version` | `v22.19.0` — Node 22 LTS binary present and verified; `.nvmrc` pins `22.19.0`; Vercel/CI target Node 22. |
| `nvm install 22.24.0` / `nvm use 22.19.0` | Did not switch default shell PATH (nvm-windows requires elevated permissions to update `C:\Program Files\nodejs`). No project blocker; Step 2 will use Node 22 explicitly or elevated shell. |
| `npm install -g pnpm@10.34.10` + `pnpm --version` | Installed; outputs `10.34.10`. Matches `packageManager` pin. |
| `git init -b main` | Initialized empty Git repository on `main`; global identity already set (`Yusuf Fasahte`). |
| Access check (`VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `NEON_API_KEY`, `DATABASE_URL`, `DIRECT_URL`, `TEST_DATABASE_URL`, `GH_TOKEN`, `GITHUB_TOKEN`) | All unset; `gh`, `docker`, `vercel` CLIs not installed. Accounts/browser login or tokens needed at Step 2. `npx` can run CLIs later. |
| Static verification script | All 16 required files exist (9 docs incl. `plan.md` + 7 config files); secret-pattern scan found only the 3 documented `USER:PASSWORD` placeholder URLs in `.env.example`; no `.env` present; `.gitignore` ignores `.env` and `.env.local` and tracks `.env.example`. `git add --renormalize .` + `git diff --cached --check` passed with LF line endings enforced by `.gitattributes`; `package.json` parses as valid JSON. |
| `git status` / commit | Initial Step 1 commit `51e5b51` (`docs: add architecture baseline, decision log, and repo setup`) created on `main` (17 files, 2580 insertions). |
| Test suites | None exist yet; `pnpm test` not run because scripts are wired in Step 2. No test result claimed. |

**Files added in Step 1:** `.editorconfig`, `.env.example`, `.gitattributes`, `.gitignore`, `.nvmrc`, `package.json`, `pnpm-workspace.yaml`, `plan.md` (written before approval, committed in Step 1), `README.md`, `ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `API_SPECIFICATION.md`, `DEVELOPMENT_PLAN.md`, `DEPLOYMENT.md`, `DECISIONS.md`, `TASKS.md`, specification `.docx` (pre-existing, now tracked).

**Known issues / carry-forward:**
- Default local shell Node remains 20.19.5 until an elevated `nvm use 22.19.0` or explicit Node 22 path; `engines` requires Node 22. Resolve operationally in Step 2 (tooling uses Node 22).
- `API_SPECIFICATION.md` refines a few baseline details from the plan (project restore via PATCH sole status change, idempotent project-member add, comments oldest-first, workload rows only for assignees with open issues); these do not change scope and will be reflected in generated OpenAPI/Step 11 docs.

**Next:** Step 2 — needs GitHub/Vercel/Neon access (or interactive login) before live deployment can pass.

### Step 2 — 2026-12-30

**Scope:** Walking skeleton only — pnpm workspaces, Express app factory, `/api/health`, `/api/ready` (real Neon `SELECT 1`), minimal Vite status page, Vercel production deploy, GitHub Actions CI. No domain features yet.

**Provisioned resources (no secrets recorded):**

- GitHub public repo `yusuf-fasahte-10/devtrack`, branch `main`; Vercel CLI `69.10.0`, account `yusuffasahte-6186`, project `devtrack` (`prj_8cMAXSDBZs03apOwlHljAJAbRdk6`).
- Neon project `devtrack` (project ID `royal-lake-89327414`), Free plan, PostgreSQL 18, region `aws-us-east-1`; primary branch renamed `main`, plus `dev` and `test` branches ready; database `neondb`, role `neondb_owner`.
- Local ignored env files: `.env` (dev + test pooled/direct URLs, local defaults, `VITE_REPO_URL`), `.env.neon` (Neon IDs + `main` URLs for Vercel Production), `.env.deploy` (`NEON_API_KEY`). None staged/committed.
- Vercel env vars set via CLI (values not printed): Production (`DATABASE_URL` = `main` pooled, `DIRECT_URL` = `main` direct, `LOG_LEVEL=info`, `DEMO_MODE_ENABLED=true`, `SESSION_COOKIE_NAME=devtrack_session`, `APP_ORIGIN=https://devtrack-xi-umber.vercel.app`, `VITE_API_BASE_URL=/api`, `VITE_REPO_URL`); Preview and Development (`DATABASE_URL`/`DIRECT_URL` = `dev` branch, same non-secret defaults; Development `APP_ORIGIN=http://localhost:5173`). Pooled/direct URLs in Vercel use `sslmode=verify-full`.
- Vercel project settings updated with CLI: framework `vite`, build `pnpm build`, install `pnpm install --frozen-lockfile`, output `apps/web/dist`, Node `22.x`; `vercel.json` sets `regions: ["iad1"]`, function `maxDuration: 15`, API + SPA rewrites.

**Commands and results:**

| Command / check | Outcome |
|---|---|
| `pnpm install` (Node 22.19.0, pnpm 10.34.10) | 4 workspace projects resolved; lockfile written; `postinstall` ran `prisma generate` (Prisma 7.10.1) into package-local `apps/server/src/generated/prisma`. Build scripts allowed for `esbuild`, `@prisma/engines`, `prisma`. Default shell Node is 20.19.5, so Node 22 was selected explicitly (temp PATH wrapper in `%TEMP%`; no repo file). |
| `pnpm lint` | Passed, exit 0, no findings. |
| `pnpm format:check` | Passed, "All matched files use Prettier code style!". |
| `pnpm typecheck` | Passed, exit 0 (shared build + typecheck, server typecheck, web typecheck, server build, root `api/index.ts` typecheck). |
| `pnpm test` | Passed: server unit **7/7** (health no-DB, request-ID echo/sanitise, ready 200, sanitised 503, timeout 503, JSON 404 envelope, malformed JSON 400); web unit **2/2** (`formatUptime`). Total 9 tests. |
| `pnpm test:integration` | Passed: **2/2** against Neon `test` branch — Prisma `SELECT 1 AS ok` returns 1, and `/api/ready` returns 200 `{status:"ready", checks:{database:"up"}}`. |
| `pnpm build` | Passed: shared + server (`tsc`, emits `.js`/`.d.ts`) + web (`tsc --noEmit && vite build`). Web output: `index.html` 0.61 kB, CSS 3.77 kB (gzip 1.41 kB), JS 226.54 kB (gzip 70.84 kB). |
| Local API: `node apps/server/dist/server.js` | `:4000` `/api/health` 200 JSON with `X-Request-Id`; `/api/ready` 200 `database: up` via real Neon `dev` branch; `/api/nope` 404 JSON error envelope; pino JSON request logs with `requestId`. |
| Local dev proxy: `pnpm exec vite --host 127.0.0.1` + API | `http://127.0.0.1:5173/` 200 (`<title>DevTrack — Engineering project management</title>`); proxied `/api/health` 200 (0.022 s warm); proxied `/api/ready` 200 (2.653 s — first dev-branch DB wake). Ports cleaned up afterward. |
| `npx vercel link --yes --project devtrack` / `vercel git connect` | Project created/linked; **GitHub repo auto-connect failed** both times: "You need to add a Login Connection to your GitHub account first." Vercel Git auto-deploy remains open (user action). |
| `npx vercel build --prod --yes` (first try) | Failed config validation: `invalid_function_runtime` because `functions["api/index.ts"].runtime = "nodejs22.x"` is not a valid functions runtime value. Removed `runtime` from `vercel.json`; runtime is chosen by project Node `22.x` (build warning about `engines` confirmed Node 22.x). |
| `npx vercel build --prod --yes` + `vercel deploy --prebuilt --prod --yes` (local Windows build) | Build/upload/alias succeeded, but `/api/health` + `/api/ready` returned **500 plain text**; runtime log: `ERR_MODULE_NOT_FOUND: Cannot find package 'express' imported from /var/task/apps/server/dist/app.js`. Prebuilt function folder had `node_modules/.pnpm` store but no `apps/server/node_modules/*` pnpm symlinks. **Not used**; documented in `DEPLOYMENT.md` §5. |
| `npx vercel deploy --prod --yes` (remote builder) | **Passed.** First remote deploy: build 37.2 s, function 2.4 MB `[iad1]`; after code commit `6f0eee2`: deployment `dpl_Ee5zBwbmudTSrgSTFYsUXko4TW4E`, build 30 s, function 2.4 MB `[iad1]`, alias `https://devtrack-xi-umber.vercel.app`, runtime `nodejs22.x`, `deployedTo: ["iad1"]`, timeout 15 s. |
| Live HTTPS checks | `/` → 200 HTML; `/api/health` → 200 `{"status":"ok","version":"0.1.0","commit":"6f0eee2",...}`; `/api/ready` → 200 `{"status":"ready","checks":{"database":"up"}}`; `/api/nope` → 404 JSON envelope (`NOT_FOUND`, request ID); `/projects/anything` → 200 SPA `index.html`; headers `X-Request-Id`, `Cache-Control: no-store`; `X-Vercel-Id: bom1::iad1::…` (Mumbai edge → `iad1` function). |
| Headless Chrome DOM check (`chrome --headless=new --dump-dom`, virtual time 15 s) | Public page rendered: `Healthy`, `Ready`, `Database responded to SELECT 1.`, `v0.1.0 · commit 6f0eee2 · up 4m 28s` — browser → Vercel → function → Neon path proven in a real browser engine. |
| Vercel runtime logs (`vercel logs --since 15m --json`) | pino JSON lines for `/api/health`, `/api/ready`, `/api/nope` with `requestId`, `statusCode`, `durationMs`; runtime `nodejs22.x`. |
| Latency (public HTTPS, single `curl` samples from India, after deploy of `6f0eee2`) | First `/api/health`: **0.593 s** (200); first `/api/ready`: **0.560 s** (200, DB up). Warm `/api/health`: 0.584 / 0.525 / 0.306 s; warm `/api/ready`: 1.331 / 0.323 s; SPA `/`: 0.341 / 0.299 s. After 5 min 18 s with no DB query (21:00:08 UTC): `/api/ready` **200 in 1.860 s** (`database: up`; `X-Vercel-Id: bom1::iad1::…`), immediate repeat **0.348 s** — Neon 5-min scale-to-zero adds ~1.5 s on resume. |
| GitHub Actions CI | Workflow `.github/workflows/ci.yml` (run `52611346903`, push `6f0eee2`): **success**, 52 s; all steps green (checkout, pnpm 10.34.10, Node from `.nvmrc`, cached frozen install, lint, format check, typecheck, unit tests, build). |
| Secret scan before commit | Checked 23 secret-like values from ignored env files against staged diff: only public non-secret values matched (`APP_ORIGIN`, `SESSION_COOKIE_NAME`, `VITE_REPO_URL`); no credentials/tokens staged. `git status` confirmed `.env*` (except `.env.example`), `dist/`, generated client and `.vercel/` ignored. |
| Free-tier terms check (2026-12-30) | Vercel Hobby docs + Fair Use Guidelines and Neon pricing fetched and recorded in `DEPLOYMENT.md` §2; Hobby allows SPAs and DB-querying functions under fair use; Neon Free = 100 CU-hours/project/month, 1 GB storage, 5 GB egress, 5-min scale-to-zero; no paid plan enabled. |

**Files added/changed in Step 2:** root `package.json`, `tsconfig.base.json`, `tsconfig.json`, `eslint.config.js`, `.prettierrc.json`, `.prettierignore`, `.vercelignore`, `vercel.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` (formatting), `.gitignore` (newline), `.env.example` (`TEST_DIRECT_URL`), `.github/workflows/ci.yml`, `api/index.ts`, `scripts/not-implemented.mjs`; `packages/shared/*`; `apps/server/{package.json,tsconfig*.json,prisma.config.ts,prisma/*,vitest*.ts,src/**,tests/**}`; `apps/web/{package.json,tsconfig.json,vite.config.ts,index.html,src/**}`; docs `README.md`, `DEPLOYMENT.md`, `DECISIONS.md`, `ARCHITECTURE.md`, `DEVELOPMENT_PLAN.md`, `TASKS.md`.

**Known issues / carry-forward (status after follow-up below):**
- Vercel Git auto-deploy: **resolved 2026-12-30** — account owner completed the GitHub Login Connection + Vercel GitHub App access; project connected to `yusuf-fasahte-10/devtrack`, Production Branch `main`; push-to-deploy verified. CLI remote deploy remains the fallback (`DEPLOYMENT.md` §5 item 10).
- Local Windows default shell: **resolved 2026-12-30** — elevated `nvm use 22.19.0` done; default shell reports Node `v22.19.0`. Switching Node exposed an older global pnpm `8.15.6`, so pnpm was reinstalled under Node 22 (`npm install -g pnpm@10.34.10`); default shell now reports pnpm `10.34.10` (`DEPLOYMENT.md` §6).
- `apps/server/prisma/schema.prisma` placeholder `ServicePing` model (no migration): intentional, replaced by full schema/migrations in Step 3.
- `pnpm db:seed` (Step 12), `pnpm test:e2e` (Step 19), CI integration job (Step 3) and CI E2E job (Step 19): intentional placeholders, documented in `DEPLOYMENT.md` §6/§12.
- Local `sslmode=require` `pg` warning: **fixed** — `.env.example` and local ignored env URLs now use `sslmode=verify-full`; integration and local `/api/ready` checks are warning-free.
- Single region `iad1` and Neon 5-min scale-to-zero; cold-start/resume latency measured above; monitoring deferred to Step 20 with quota-safe cadence (`/api/health` 5 min + `/api/ready` hourly + manual pre-demo warm-up; never 5-min `/api/ready` polling).

### Step 2 known-issues follow-up — 2026-12-30

**Scope:** Address or explicitly classify the Step 2 carry-forward items before Step 3; no product features added.

| Item | Action / result |
|---|---|
| Vercel Git auto-deploy | **Fixed 2026-12-30:** account owner added GitHub Login Connection + Vercel GitHub App repo access. `npx vercel project inspect devtrack` shows Git Repository `yusuf-fasahte-10/devtrack (GitHub)` and Production Branch `main`; `npx vercel git connect` reports "already connected to your project". The docs commit recording this was pushed to `main` as the verification push and auto-deployed production; live `/api/health` reports the same commit. CLI remote build remains fallback. |
| Local Node 22 default shell | **Fixed 2026-12-30:** elevated `nvm use 22.19.0` done; default shell reports `node --version` → `v22.19.0`. The switch exposed old global pnpm `8.15.6`; `npm install -g pnpm@10.34.10` under Node 22 restored `pnpm --version` → `10.34.10`. Other Windows machines should follow `DEPLOYMENT.md` §6. |
| `pg` `sslmode=require` warning | **Fixed:** updated `.env.example` and ignored local `.env` (4 URLs) / `.env.neon` (2 URLs) to `sslmode=verify-full` without printing secrets. Re-ran integration tests and local `/api/ready`: both 200 and **0** `sslmode`/SSL warnings (previously 2 warning lines). |
| Placeholder schema/scripts/CI jobs | **Classified as intentional planned work, not defects:** `ServicePing` → Step 3; `db:seed` → Step 12; `test:e2e` + CI E2E job → Step 19; CI integration job → Step 3. Documented in `DEPLOYMENT.md` §6/§12 and `DEVELOPMENT_PLAN.md` §7. |
| Neon monitoring risk | **Fixed in docs/plan (no monitor configured yet):** replaced 5-minute `/api/ready` guidance with `/api/health` every 5 min (liveness, no DB) + `/api/ready` hourly (DB readiness) + manual pre-demo `curl /api/ready`; updated `plan.md` §3.1/§8.3/R8/§20.3, `DEPLOYMENT.md` §2/§10/§12, `ARCHITECTURE.md` §11, `DEVELOPMENT_PLAN.md` §8, `DECISIONS.md`, README and TASKS Step 20.3. Five-minute `/api/ready` polling would hold Neon compute awake ~24/7 (≈730 h × ≥0.25 CU ≈ ≥182.5 CU-hours/month > 100 CU-hour/project allowance); hourly polling uses ≈15 CU-hours/month at 0.25 CU. |

**Follow-up verification commands:**

| Command / check | Outcome |
|---|---|
| `pnpm test:integration` (Node 22.19.0, after env update) | **2/2 passed** in 4.26 s; 0 SSL/`sslmode` warning lines (before fix: 2 warning lines). |
| Local API `PORT=4100 node apps/server/dist/server.js` → `GET /api/ready` | **200**, `{"data":{"status":"ready","checks":{"database":"up"}}}` in 2.79 s (Neon `dev` branch wake); 0 SSL warnings. |
| `pnpm test` | **9/9 passed** (server 7, web 2). |
| `pnpm lint` / `pnpm format:check` / `pnpm typecheck` / `pnpm build` | All exit 0 (format check clean after doc edits; web build JS 226.54 kB, gzip 70.84 kB). |
| Docs audit (`rg` over `*.md`) | No stale "Git auto-deploy not connected" instructions remain; 5-minute `/api/ready` polling appears only as an explicit prohibition (health 5-min + ready hourly is the documented cadence). |
| Local Node/pnpm check (2026-12-30, default shell) | `node --version` → `v22.19.0`; `pnpm --version` → `10.34.10` after `npm install -g pnpm@10.34.10`. |
| Vercel project inspection | `vercel project inspect devtrack`: Git Repository `yusuf-fasahte-10/devtrack (GitHub)`, Production Branch `main`, Node.js `22.x`, region `iad1`. |
| Vercel Git push-to-deploy | Docs update commit pushed to `main`; Vercel auto-deployed production via Git integration; live `GET /api/health` commit matches pushed commit. |

**Files changed in follow-up:** `.env.example`, docs `DEPLOYMENT.md`, `README.md`, `ARCHITECTURE.md`, `DEVELOPMENT_PLAN.md`, `plan.md`, `DECISIONS.md`, `TASKS.md` (plus ignored local `.env`/`.env.neon` URL parameters).

**Next:** Step 3 — database schema, migrations and test database.

### Step 3 — 2026-12-30

**Scope:** Full PostgreSQL data model (`DATABASE_DESIGN.md` §3–4), checked-in initial migration with raw-SQL constraints/indexes, apply to Neon `dev`/`test`/`main`, and test database harness + CI integration job. No domain API routes yet (Step 4).

| Command / check | Outcome |
|---|---|
| `pnpm db:generate` (after replacing placeholder schema) | First pass revealed Prisma scalar typo (`Integer` → `Int`) and a misplaced self-relation back-reference; both fixed. Final `prisma generate` succeeded (Prisma 7.10.1) into `apps/server/src/generated/prisma`; `prisma validate` reports schema valid. |
| `prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script` | Generated deterministic SQL for all tables/enums/indexes/FKs into `apps/server/prisma/migrations/20261230000000_init/migration.sql` (427 lines before raw-SQL additions). |
| Raw-SQL section appended to migration | Added partial unique index `Sprint_one_active_per_project_key` (`("projectId") WHERE "status" = 'ACTIVE'`) and 12 named check constraints: Project issueCounter/key format/dates; Label hex color; Issue number positive/estimate 0–100; Sprint dates/committed/completed points non-negative; SprintSnapshot points non-negative/remaining matches; Comment body length 1–5000. |
| `pnpm db:migrate:deploy` (Neon `dev`, `DIRECT_URL`) | Applied `20261230000000_init` to empty dev branch. |
| `DIRECT_URL=$TEST_DIRECT_URL pnpm db:migrate:deploy` (Neon `test`) | Applied `20261230000000_init` to empty test branch. |
| `DIRECT_URL=$NEON_MAIN_DIRECT_URL pnpm db:migrate:deploy` (Neon `main`) | Applied `20261230000000_init` to empty production branch (before any code deploy; skeleton app remains compatible). |
| `prisma migrate status` on dev / test / main | All three: **"Database schema is up to date!"** (1 migration). |
| `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` | **"-- This is an empty migration."** — raw-SQL objects are ignored by Prisma diff (no drift / accidental drops). |
| `pnpm test:integration` (Neon test branch) | **12/12 passed** (2 test files, 76.37 s): existing 2 readiness tests + 10 new DB tests covering 15 domain tables + `_prisma_migrations`, no `ServicePing`, all expected indexes incl. partial active-sprint index, all check constraints installed, reset truncates domain tables while preserving migration history, duplicate email/project-key/issue-number/label-name rejected (key allowed in another org), one ACTIVE sprint per project (planned/completed unrestricted, slot freed after completion), invalid sprint dates/points/snapshot math rejected, invalid project/label/issue/comment values rejected, boundary values (dates equal, points 0/100, snapshot 0/0/0 and 10/10/0, body 1/5000) accepted. |
| `pnpm lint` | Passed, exit 0. |
| `pnpm format:check` | Initially flagged `tests/integration/helpers/database.ts`; formatted with Prettier, then passed ("All matched files use Prettier code style!"). |
| `pnpm typecheck` | Passed, exit 0 (shared/server/web/root). |
| `pnpm test` | **9/9 passed** (server 7 unit, web 2 unit) — unchanged. |
| `pnpm build` | Passed (shared/server/web; web JS 226.54 kB gzip 70.84 kB). |
| Public `GET https://devtrack-xi-umber.vercel.app/api/ready` | **200** `{"data":{"status":"ready","checks":{"database":"up"}}}` after production migration. |
| CI integration job | Added `integration` job to `.github/workflows/ci.yml`: `postgres:18` service (`devtrack_test`), job-level `TEST_DATABASE_URL`/`TEST_DIRECT_URL` (`127.0.0.1`), step `DIRECT_URL=${{ env.TEST_DIRECT_URL }} pnpm db:migrate:deploy`, then `pnpm test:integration`. Run `52724584995` on `7354770`: **success** (verify + integration jobs). See follow-up below. |

**Files added/changed in Step 3:** `apps/server/prisma/schema.prisma` (replaced placeholder), `apps/server/prisma/migrations/20261230000000_init/migration.sql`, `apps/server/tests/integration/helpers/database.ts`, `apps/server/tests/integration/database.integration.test.ts`, `apps/server/tests/integration/ready.integration.test.ts` (uses shared helper), `package.json` (`test:integration` builds `@devtrack/shared` first), `.github/workflows/ci.yml`, docs `DATABASE_DESIGN.md`, `TASKS.md`, `DEPLOYMENT.md`, `DEVELOPMENT_PLAN.md`, `README.md`, `DECISIONS.md`.

**Known issues / carry-forward:**
- `ServicePing` placeholder model removed; production schema now has the full domain tables. `pnpm db:seed` remains a Step 12 placeholder; `pnpm test:e2e` remains a Step 19 stub.
- Local integration tests use the Neon `test` branch and are slower (~74–76 s due to per-test truncation/network round trips); CI against the local PostgreSQL 18 service is much faster (~1.1 s of test execution).
- Step 4 auth/API code has not started; `RateLimitBucket`, `RefreshToken` and all domain tables are ready for it.

### Step 3 CI follow-up — 2026-12-30

| Item | Action / result |
|---|---|
| Integration job failed on first run `52723130268` | `ready.integration.test.ts` imports `app.ts`, which imports `@devtrack/shared`; the fresh CI integration job had not built shared `dist/`, so Vitest failed to resolve the package. The database-only tests passed (10/10) in that run. Fixed by making root `test:integration` run `pnpm --filter @devtrack/shared build` first (also makes the command work after a fresh install locally), and using `127.0.0.1` for the CI Postgres URL. |
| Temporary debug workflow steps | Added a failure-annotation wrapper to surface the CI log via check-run annotations while diagnosing; removed before the final push (no debug code remains in `.github/workflows/ci.yml`). |
| `pnpm test:integration` after script fix (local, Neon `test`) | **12/12 passed** (2 files, 73.88 s); `pnpm format:check` and `pnpm lint` exit 0. |
| CI run `52724584995` on `7354770` | **success** — verify job (lint, format, typecheck, 9 unit tests, build) and integration job (Postgres 18 service, fresh `migrate deploy`, 12 integration tests). |
| Final docs commit | Pushed to `main` after CI evidence recorded; Vercel Git auto-deploy rebuilds the skeleton with the new Prisma client (no API behavior change; `/api/ready` verified 200 earlier after production migration). |

**Next:** Step 4 — API foundation, auth and rotating sessions (M1).

### Step 4 — 2026-12-30

**Scope:** Express API foundation and rotating cookie auth (M1): core middleware/error handling, scrypt password + SHA-256 token primitives, register/login/demo/refresh/logout/me routes, DB fixed-window auth rate limits, unit tests and real-Postgres integration tests. No organization/project/issue routes (Step 5+); demo seed remains Step 12.

| Command / check | Outcome |
|---|---|
| Dependencies added | `zod@4.6.7` to `@devtrack/shared` and `@devtrack/server`; `cookie-parser@1.4.7`, `cors@2.8.6`, `@types/cookie-parser@1.4.10`, `@types/cors@2.8.19` to `@devtrack/server`; `pnpm-lock.yaml` updated; `pnpm install` postinstall re-ran Prisma generate. |
| Shared package structure | Root `@devtrack/shared` entry stays dependency-free (`APP_NAME`, `APP_VERSION`, `API_PREFIX`); auth schemas/DTOs moved to subpath `@devtrack/shared/auth` so the web bundle does not pull in Zod (web JS stayed 226.54 kB / 70.84 kB gzip instead of 308.69 kB / 94.71 kB). |
| scrypt benchmark (5 runs) | Params `N=32768, r=8, p=1`, keyLength 64, saltLength 16 (~32 MiB); hash avg **283.9 ms** (280.9–289.7), verify avg **284.5 ms** (277.1–290.8) on project machine; encoded as `scrypt$v1$32768$8$1$salt$hash`. |
| `pnpm --filter @devtrack/server test` | **32/32 passed** across 6 unit files (app health/ready/errors, password hash/verify/tamper, token/session/cookie config, shared Zod validation, AppError/Prisma mapping, CORS/Origin/body-limit/pino-redaction/rate-limit key hashing). Existing 7 app tests preserved; new 413 `PAYLOAD_TOO_LARGE` envelope covered. |
| `pnpm format` / `pnpm lint` / `pnpm format:check` | Passed after formatting new files; fixed one type-only import lint error in `prisma-errors.ts`. |
| `pnpm typecheck` | Passed exit 0 (shared build/typecheck, server typecheck/build, web typecheck, root `api/index.ts`). |
| `pnpm test` | **34/34 passed** (server 32 + web 2). |
| `pnpm build` | Passed; web output unchanged 226.54 kB JS (70.84 kB gzip), CSS 3.77 kB. |
| `pnpm test:integration` (first full run) | **9 failures / 24 passed**: `auth.integration.test.ts` and `database.integration.test.ts` ran concurrently and both truncate the shared test DB (`resetTestDatabase`), deleting each other's fixtures. Fixed by setting `fileParallelism: false` in `vitest.integration.config.ts` so integration files run serially against the shared database. |
| `pnpm test:integration` (after config fix, Neon `test`) | **33/33 passed** (3 files, 182.10 s): 12 existing DB/readiness + 21 auth tests covering register normalization/validation/409 duplicate, cookie flags via `set-cookie` (HttpOnly/SameSite=Lax/Path=/api/host-only/Max-Age; no Secure in test env, Secure in production config incl. logout clear), login wrong/unknown generic 401, demo password rejected, `/api/auth/demo` 503 `DEMO_UNAVAILABLE` (unseeded/disabled) and 200 for seeded demo, refresh rotation chain (`replacedById`, same family, sliding expiry), old-token replay revoking whole family and invalidating newest token, logout revocation/clear/idempotency incl. older rotated cookie, `/api/auth/me` 401/200 with memberships ordered by name + unreadCount, PATCH name validation/update, login 429 with `Retry-After` + `details.retryAfterSeconds` + hashed bucket key + X-Forwarded-For isolation, and separate register/refresh/demo buckets. |
| Origin/CORS and body limit checks | Unit: allowlisted origin gets `Access-Control-Allow-Origin`/credentials; unlisted Origin on unsafe method returns `403 FORBIDDEN`; preflight 204; no Origin allowed; >limit body returns 413 envelope. Integration: unlisted Origin on register creates no user; allowlisted Origin passes. |
| Push + GitHub Actions CI | Commit `b7066a2` pushed to `main`; run `52730318258` **success**: job `Lint, format, typecheck, unit tests and build` success and job `Integration tests (PostgreSQL)` (Postgres 18 service) success. |
| Live production checks (Vercel auto-deploy of `b7066a2`) | `/api/health` **200** (`commit: b7066a2`); `/api/ready` **200** `database: up`; `GET /api/auth/me` no cookie **401** `UNAUTHENTICATED`; `POST /api/auth/demo` **503** `DEMO_UNAVAILABLE` (unseeded); `POST /api/auth/login` with `Origin: https://evil.example.com` **403** `FORBIDDEN`; `POST /api/auth/logout` no cookie **204** with `Set-Cookie: devtrack_session=; Path=/api; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax` (no Domain). No production users created. |

**Files added/changed in Step 4:** `packages/shared/src/auth.ts` (new), `packages/shared/src/index.ts`, `packages/shared/package.json`; `apps/server/package.json`, `pnpm-lock.yaml`; `apps/server/src/app.ts`, `apps/server/src/config/env.ts`, `apps/server/src/server.ts`, `apps/server/src/lib/{errors,logger,password,prisma-errors,session,tokens}.ts`; `apps/server/src/middleware/{async-handler,auth,rate-limit,security,validate}.ts`; `apps/server/src/routes/auth.routes.ts`; `apps/server/src/services/auth.service.ts`; `apps/server/tests/unit/{app,errors,password,security,session,validation}.test.ts`; `apps/server/tests/integration/auth.integration.test.ts`; `apps/server/vitest.integration.config.ts`; docs `.env.example`, `API_SPECIFICATION.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `DEPLOYMENT.md`, `DATABASE_DESIGN.md`, `README.md`, `TASKS.md`.

**Known issues / carry-forward:**
- Register accepts and validates optional `organizationName` but Step 4 creates only user + session; atomic org creation + Owner membership is intentionally deferred to Step 5 (documented in API spec/DECISIONS).
- `POST /api/auth/demo` returns `503 DEMO_UNAVAILABLE` until the Step 12 demo seed; when a demo user exists it issues a normal session. Password login for `isDemo` users is always rejected with generic 401.
- Only auth rate-limit buckets exist now; mutating-API (user+route group) and comment-creation buckets arrive with those routes (Steps 5–11).
- Local Neon test-branch integration run is slow (~182 s for 33 tests) because tests share the remote branch serially; CI uses local PostgreSQL service.
- `GET/PATCH /api/auth/me` performs session lookup by token hash each request; intentional opaque-session model (no JWT/localStorage).

### Step 5 — 2026-12-31

**Scope:** Organizations, membership, RBAC and tenant isolation (M1): shared RBAC matrix and organization schemas, organization/membership services and routes, authorization middleware and project-access resolver, atomic organization creation on registration, route metadata, unit tests and real-Postgres integration tests. Labels (Step 6), demo guard (Step 12) and OpenAPI document generation (Step 11) remain out of scope.

| Command / check | Outcome |
|---|---|
| `pnpm --filter @devtrack/shared build` / `pnpm typecheck` | Passed exit 0 after adding `@devtrack/shared/rbac` and `@devtrack/shared/organizations` subpath exports; fixed two Express 5 `req.params.id` (`string \| string[]`) narrowing errors in the new middleware. |
| `pnpm lint` / `pnpm format:check` | Passed after formatting; fixed one unused destructured test variable. |
| `pnpm test` | **47/47 passed** (server **45/45** across 8 files + web **2/2**). New unit coverage: shared organization RBAC matrix and DTO flags, project visibility/capability matrix, slugify/collision suffix helpers, strict organization/member Zod schemas and UUID params, `BusinessRuleError` (`422 BUSINESS_RULE`). |
| `pnpm test:integration` (first run, Neon `test`) | **6 failures / 39 passed**: 5 organization tests exceeded the 30 s `testTimeout` because each test makes many sequential HTTP calls against the remote Neon branch (~1 s per query); one later test cascaded while timed-out requests still ran. Raised `testTimeout`/`hookTimeout` in `apps/server/vitest.integration.config.ts` from 30 s to 120 s for remote-DB latency (CI local Postgres remains fast). |
| `pnpm test:integration` (organizations file rerun) | **12/12 passed** in 312.41 s. Covers register atomic org/Owner membership + slug collision suffix + duplicate rollback, organization create/list/detail/update and unique slugs, validation/auth 401, two-org isolation (all six cross-tenant org/member operations return `404 NOT_FOUND` with request ID, invalid UUID `400`), role-specific capabilities and roster ordering, role allow/deny for Manager/Developer/Viewer, Admin member management vs Owner-only Owner grant/modify/remove, last-Owner demote/remove `422 BUSINESS_RULE`, member removal cleanup (org project memberships deleted, org issues unassigned, comments retained, other org untouched), and project access resolver visibility/capabilities for Owner/Admin/Manager/Developer/Viewer/outsider. |
| `pnpm test:integration` (full run, Neon `test`) | **45/45 passed** across 4 files in 494.64 s (12 new organization/tenant + 21 auth/session/rate-limit + 12 DB/ready). Existing auth integration test updated to expect the returned `OWNER` membership when `organizationName` is supplied. |
| `pnpm build` | Passed: shared + server (`tsc`) + web (`tsc --noEmit && vite build`); web bundle unchanged at 226.54 kB JS (70.84 kB gzip) because RBAC subpath is dependency-free and not imported by the skeleton page. |
| Demo guard | Not yet enforced on organization mutations (`403 DEMO_RESTRICTED`); intentionally deferred to Step 12 when demo organizations are seeded. No demo organizations exist before then. |
| Mutating-API rate limits | Not added for Step 5 organization routes; auth buckets remain the only buckets, per scope decision to defer mutating buckets until the full mutating route set exists (Steps 6–11). |
| Push + GitHub Actions CI | Commit `9c49a3d` pushed to `main`; run `52924330721` **success**: job `Lint, format, typecheck, unit tests and build` success and job `Integration tests (PostgreSQL)` (Postgres 18 service) success. |
| Live production checks (Vercel auto-deploy of `9c49a3d`) | `/api/health` **200** with `commit: 9c49a3d`; `/api/ready` **200** with `checks.database: up`. No production data mutated. |

**Files added/changed in Step 5:** `packages/shared/src/rbac.ts` (new), `packages/shared/src/organizations.ts` (new), `packages/shared/src/auth.ts`, `packages/shared/package.json`; `apps/server/src/lib/{errors,slug}.ts`; `apps/server/src/services/{organization,project-access}.service.ts` (new), `apps/server/src/services/auth.service.ts`; `apps/server/src/middleware/{organization,project}.ts` (new); `apps/server/src/openapi/route-metadata.ts` (new); `apps/server/src/routes/organization.routes.ts` (new); `apps/server/src/app.ts`; `apps/server/tests/unit/{rbac,organization,errors}.test.ts`; `apps/server/tests/integration/{auth,organizations}.integration.test.ts`; `apps/server/vitest.integration.config.ts`; docs `API_SPECIFICATION.md`, `DECISIONS.md`, `TASKS.md`.

**Known issues / carry-forward:**
- Demo-write guard (`403 DEMO_RESTRICTED`) on organization mutations is deferred to Step 12; Step 5 routes are protected by authentication, membership and capability checks only.
- Mutating-API rate-limit buckets are still deferred; organization mutations currently rely on auth + Origin/CORS checks.
- Local Neon `test` branch integration run is slow (~495 s for 45 tests); integration `testTimeout`/`hookTimeout` raised to 120 s to accommodate remote latency, while CI uses local PostgreSQL.
- Project authorization middleware and resolvers are implemented and unit/integration-tested at service level; project HTTP routes are wired in Step 6.
- Member removal leaves authored comments/activity intact (audit history) and only nulls assignments in the organization; documented in API spec implementation notes.

**Next:** Step 6 — projects, project membership and labels (M2).

### Step 6 — 2026-12-31

**Scope:** Projects, project membership and organization labels (M2): shared project/label schemas and DTO types, project list/detail/create/edit/archive/restore, project member management with assignment cleanup, label CRUD with tenant-derived authorization, seven-key project capabilities, OpenAPI route metadata, unit tests and real-Postgres integration tests. Issue/sprint CRUD, demo guard (`403 DEMO_RESTRICTED`, Step 12), mutating rate-limit buckets and OpenAPI document generation (Step 11) remain out of scope.

| Command / check | Outcome |
|---|---|
| `pnpm --filter @devtrack/shared build` / `pnpm typecheck` | Passed exit 0 after adding `@devtrack/shared/projects` and `@devtrack/shared/labels` subpath exports and the seven-key `ProjectDetailCapabilitiesDto` helper; root `@devtrack/shared` remains dependency-free. |
| `pnpm format` / `pnpm lint` / `pnpm format:check` | Passed; no lint findings and Prettier reports all matched files formatted. |
| `pnpm test` | **58/58 passed** (server **56/56** across 9 files + web **2/2**). New unit coverage: project/label strict Zod schemas (key exact format, calendar dates, target ≥ start, label color/name, UUIDs, sizes, unknown/immutable field rejection), progress rounding, all five status counts, seven-key project capabilities for active/archived projects and all roles, plus organization-role-derived `canManageLabels`. |
| `pnpm test:integration` (full run, Neon `test` branch) | **53/53 passed** across 6 files in 890.27 s (existing 45 + 6 project + 2 label tests). New project tests cover accessible list visibility, filters/search/sort/pagination, non-member 404/401/400 validation, Manager+ creation rules, duplicate key within org vs same key in another org, org-member-only `memberIds`, strict validation, progress/status counts from non-deleted issues only, active sprint summary, archive idempotency/default list hiding/restore rules/archived read-only capabilities, member add idempotency and creator protection, member removal unassigning only that project's issues, and final merged project date validation (`422 BUSINESS_RULE`). Label tests cover org list/create/rename/recolor/delete, name uniqueness, color/name strict validation, Manager+ checks, non-member 404, cross-tenant label ID 404, derived label organization, and `IssueLabel` cascade while issues remain. |
| `pnpm build` | Passed: shared + server (`tsc`) + web (`tsc --noEmit && vite build`). Web output unchanged at 226.54 kB JS (70.84 kB gzip) / 3.77 kB CSS, confirming no Zod dependency pulled into the web bundle. |
| Demo guard | Not enforced on project/member/label mutations (`403 DEMO_RESTRICTED`); intentionally deferred to Step 12 when demo workspaces are seeded. |
| Mutating-API rate limits | Not added for Step 6 routes; auth buckets remain the only buckets, per scope decision to defer mutating buckets until the full mutating route set exists (Steps 7–11). |
| Push + GitHub Actions CI | Implementation commit `89794df` pushed to `main`; run `52979471313` **success** (both jobs completed 2026-12-31 14:13 UTC): `Lint, format, typecheck, unit tests and build` success and `Integration tests (PostgreSQL)` (Postgres 18 service) success. |
| Live production checks (Vercel auto-deploy of `89794df`) | `/api/health` **200** (`status: ok`, `commit: 89794df`); `/api/ready` **200** (`status: ready`, `checks.database: up`). No production data mutated. |

**Files added/changed in Step 6:** `packages/shared/src/projects.ts` (new), `packages/shared/src/labels.ts` (new), `packages/shared/src/rbac.ts`, `packages/shared/package.json`; `apps/server/src/lib/errors.ts`; `apps/server/src/services/project.service.ts` (new), `apps/server/src/services/label.service.ts` (new); `apps/server/src/routes/project.routes.ts` (new), `apps/server/src/routes/label.routes.ts` (new); `apps/server/src/openapi/route-metadata.ts`; `apps/server/src/app.ts`; `apps/server/tests/unit/project.test.ts` (new); `apps/server/tests/integration/projects.integration.test.ts` (new), `apps/server/tests/integration/labels.integration.test.ts` (new); docs `API_SPECIFICATION.md`, `DECISIONS.md`, `TASKS.md`.

**Known issues / carry-forward:**
- Demo-write guard (`403 DEMO_RESTRICTED`) on project, project-member and label mutations is deferred to Step 12; Step 6 routes rely on authentication, organization/project membership and role capability checks.
- Mutating-API rate-limit buckets remain deferred until the full mutating route set exists (Steps 7–11).
- Local Neon `test` branch full integration suite is slow (~890 s for 53 tests); `testTimeout`/`hookTimeout` remain 120 s for remote latency while CI uses local PostgreSQL 18.
- Project creation/edit validation returns `400 VALIDATION_ERROR` for schema-level invalid payloads and `422 BUSINESS_RULE` when the merged stored-plus-patch date pair would make `targetDate < startDate`; this split is documented in `API_SPECIFICATION.md`.
- Project detail member/creator shapes were made explicit (`{ userId, name, email, addedAt }` and `{ id, name, email }`) in `API_SPECIFICATION.md`; archived project capabilities are read-only except Owner/Admin restore and organization-level label management.
- Project key and label color are exact-format values (not trimmed); project/label names are trimmed. Documented in the shared schemas and API specification.

**Next:** Step 7 — issues, safe identifiers, filtering and pagination (M2).

### Step 7 — 2026-12-31

**Scope:** Issues, safe identifiers, filtering, pagination and board/activity reads (M2): shared issue constants/schemas/helpers/DTOs, issue capabilities, issue create/detail/update/soft-delete routes, list filters/sort/pagination, project board with sprint filter and Done cap, project activity pagination, issue write activity and assignment notifications inside transactions, OpenAPI route metadata, unit tests and real-Postgres integration tests. Transitions (Step 8), comments/notification routes (Step 9), active-sprint snapshot writes (Step 10), OpenAPI document generation (Step 11) and demo guard (Step 12) remain out of scope.

| Command / check | Outcome |
|---|---|
| `pnpm --filter @devtrack/shared build` / `pnpm typecheck` | Passed exit 0 after adding `@devtrack/shared/issues` with strict create/update/query/params Zod schemas, transition matrix/helper, semantic priority rank/compare, overdue/board helpers, activity/notification constants, DTO types and `getIssueCapabilities`; root `@devtrack/shared` stays dependency-free. |
| `pnpm lint` / `pnpm format:check` | Passed; no lint findings and Prettier reports all matched files formatted. |
| `pnpm test` | **68/68 passed** (server **66/66** across 10 files in 4.14 s + web **2/2** in 0.86 s). 10 new unit tests cover create/update/list/board/activity schemas, multi-value filter normalization, semantic priority ordering (`URGENT → HIGH → MEDIUM → LOW`), all transition-matrix edges, issue capabilities for roles/membership/archived state, overdue flags, constants and strict field rejection. |
| Targeted issue integration tests | All 9 tests in `apps/server/tests/integration/issues.integration.test.ts` pass via targeted runs; tests cover sequential identifiers and server-derived ownership/activity/notification, validation and cross-tenant reference rejection without side effects, 20 parallel creates with unique numbers 1–20 and `issueCounter=20`, update diffs/label replacement/assignment notifications/no-op handling/forbidden fields, soft delete hidden everywhere without identifier reuse and archive `409 PROJECT_ARCHIVED`, Owner/Admin/Manager/Developer/Viewer capabilities and 404 tenant isolation, list scope/q/multi-status/priority/type/assignee/unassigned/sprint filters/label AND/sort orders/pagination including last and empty pages, board priority/Done ordering/counts/Done cap 50/`doneTruncated`/sprint filters/no-active-sprint/invalid sprint `400`, and project activity newest-first/pagination/actor/issue/seeded/project scoping. |
| `pnpm test:integration` (full run, Neon `test` branch) | **62/62 passed** across 7 files in **1699.92 s** (53 existing + 9 new issue tests). |
| `pnpm build` | Passed: shared + server (`tsc`) + web (`tsc --noEmit && vite build`); web output unchanged at 226.54 kB JS (70.84 kB gzip) / 3.77 kB CSS, confirming Zod and issue schemas are not pulled into the web bundle. |
| Test-harness latency adjustment | Remote Neon integration runs for 20 concurrent interactive transactions required `max: 10` and `connectionTimeoutMillis: 60_000` in `apps/server/tests/integration/helpers/database.ts`, transaction `{ maxWait: 30_000, timeout: 60_000 }` on issue creation, and 300 s per-test timeout in `issues.integration.test.ts`; CI uses local PostgreSQL 18 and is much faster. |
| OpenAPI metadata | Added metadata for `GET/POST /api/issues`, `GET/PATCH/DELETE /api/issues/:id`, `GET /api/projects/:id/board`, and `GET /api/projects/:id/activity` in `apps/server/src/openapi/route-metadata.ts`; document generation remains Step 11. |
| Push + GitHub Actions CI | Implementation commit `d859488` pushed to `main`; run `52993317530` **success** — both jobs completed: `Lint, format, typecheck, unit tests and build` success and `Integration tests (PostgreSQL)` (Postgres 18 service) success. |
| Live production checks (Vercel auto-deploy of `d859488`) | `/api/health` **200** (`status: ok`, `commit: d859488`); `/api/ready` **200** (`status: ready`, `checks.database: up`). No production data mutated. |

**Files added/changed in Step 7:** `packages/shared/src/issues.ts` (new), `packages/shared/src/rbac.ts`, `packages/shared/package.json`; `apps/server/src/services/issue.service.ts` (new), `apps/server/src/middleware/issue.ts` (new), `apps/server/src/routes/issue.routes.ts` (new), `apps/server/src/app.ts`, `apps/server/src/openapi/route-metadata.ts`; `apps/server/tests/unit/issue.test.ts` (new), `apps/server/tests/integration/issues.integration.test.ts` (new), `apps/server/tests/integration/helpers/database.ts`; docs `API_SPECIFICATION.md`, `DECISIONS.md`, `TASKS.md`.

**Known issues / carry-forward:**
- Status transitions (`POST /api/issues/:id/transitions`) are Step 8; `PATCH /api/issues/:id` rejects `status`, and `IssueDetail.allowedTransitions` is informational from the shared matrix until then.
- Comment endpoints, issue-activity endpoint and notification list/read routes are Step 9; assignment notifications are persisted in the same transaction as issue create/update, excluding self-assignment and clearing/removing an assignee.
- Active-sprint snapshot updates on issue writes are deferred to Step 10 (documented in `API_SPECIFICATION.md` §6 implementation notes).
- Demo-write guard (`403 DEMO_RESTRICTED`) is deferred to Step 12; mutating issue routes rely on auth, project visibility and capability checks.
- Mutating-API rate-limit buckets remain deferred (Steps 8–11); auth buckets are the only rate limits implemented.
- Local Neon `test` branch full integration run remains slow (~1700 s for 62 tests); CI uses local PostgreSQL 18.
- List default ordering refinements are documented in `API_SPECIFICATION.md` §6: default `createdAt DESC`; default order `DESC` for `createdAt`/`updatedAt` and `ASC` for `priority`/`dueDate`/`number`; explicit `order` overrides; `id ASC` tiebreaker; `dueDate` nulls last.
- Issue creation validates references before taking the project counter row lock so 20 concurrent creates only queue on the short increment/insert path; failed validation rolls back the counter increment.

**Next:** Step 8 — server-validated Kanban transitions (M3).

### Step 8 — 2026-12-31

**Scope:** Server-validated Kanban transitions (M3): shared strict `transitionIssueSchema`, explicit PATCH `status` rejection message, `InvalidTransitionError` (`422 INVALID_TRANSITION`), `POST /api/issues/:id/transitions` route and OpenAPI metadata, row-locked transactional transition service (issue/project re-read, archived guard, same-state no-op, matrix validation, `completedAt`/`updatedAt` updates, `status_changed` activity), unit tests and real-Postgres integration tests. Step 9 comments/activity/notifications, active-sprint snapshot writes (Step 10), generated OpenAPI (Step 11), demo guard (Step 12) and mutating-API rate-limit buckets remain out of scope.

| Command / check | Outcome |
|---|---|
| `pnpm typecheck` | Passed exit 0 (shared build/typecheck, server typecheck/build, web typecheck, root `api/index.ts`). |
| `pnpm lint` / `pnpm format:check` | Passed: no lint findings, Prettier reports all matched files formatted. |
| `pnpm test` | **69/69 passed** (server **67/67** across 10 files in 4.18 s + web **2/2** in 0.975 s). New unit coverage: strict `transitionIssueSchema` (all five statuses accepted; missing/invalid/null/case/unknown/ownership fields rejected), PATCH `status` rejection message pointing to the transition endpoint, and `InvalidTransitionError` status/code/message/details mapping. |
| Targeted transitions integration | `pnpm --filter @devtrack/server exec vitest run --config vitest.integration.config.ts tests/integration/transitions.integration.test.ts` — **3/3 passed** in **219.56 s** (tests 216.91 s). |
| `pnpm test:integration` (full, Neon `test`) | **65/65 passed** across **8 files** in **1550.90 s** (62 existing + 3 new transition tests). |
| `pnpm build` | Passed: shared + server (`tsc`) + web (`tsc --noEmit && vite build`); web output unchanged at 226.54 kB JS (70.84 kB gzip) / 3.77 kB CSS, confirming shared Zod/issue schemas stay out of the web bundle. |
| Transition matrix coverage | All 8 allowed edges transition through the API with updated status, fresh `IssueDetail`, matrix-driven `allowedTransitions`, `updatedAt` advancement and one `status_changed` activity (`{ from, to }`, actor = caller, `isSeeded: false`). All 12 non-self disallowed edges return `422 INVALID_TRANSITION` with message `Cannot move an issue from <FROM> to <TO>.`, `details: { from, to, allowed }` from `getIssueAllowedTransitions`, envelope `requestId` = `X-Request-Id`, and zero DB/activity/`updatedAt` changes. All 5 same-state calls return `200` with fresh `IssueDetail`, no activity, no `updatedAt` change. |
| Done/completedAt and concurrency | Moving `IN_REVIEW → DONE` sets `completedAt` to the transition timestamp (response and DB); `DONE → IN_PROGRESS` clears it to `null`; every non-Done result stores `null`. Concurrent `TODO → IN_PROGRESS` and `TODO → BACKLOG` requests on one issue serialize via `SELECT ... FOR UPDATE`: exactly one `200`, one `422` computed from the winner’s committed status, final status matches winner, exactly one activity from `TODO` to winner. |
| Permissions, validation and archive | Owner/Admin/Manager/Developer transitions succeed with each caller recorded as activity actor; Viewer receives `403 FORBIDDEN`; missing UUID issue, soft-deleted issue, invisible-project org member and cross-tenant issue all receive `404 NOT_FOUND` with no leaks; no-session `401 UNAUTHENTICATED`; invalid UUID, missing body, missing `toStatus`, invalid enum/null, unknown fields and extra ownership fields return `400 VALIDATION_ERROR`; Archived project returns `409 PROJECT_ARCHIVED` and leaves issue/activity unchanged while detail stays readable with `canTransition: false`; `PATCH /api/issues/:id` with `{ status: 'DONE' }` returns `400 VALIDATION_ERROR` with `details.fieldErrors.status` referencing the transition endpoint and no mutation. |
| Board reflection | After `TODO → IN_PROGRESS → IN_REVIEW → DONE` and `BACKLOG → TODO`, board counts move from `{BACKLOG:1,TODO:1,DONE:0}` to `{BACKLOG:0,TODO:1,DONE:1}`; moved cards appear in the correct columns with updated status/title, and Done column contains the completed card. |
| OpenAPI metadata | Added metadata for `POST /api/issues/:id/transitions` (`issueIdParamsSchema`, `transitionIssueSchema`, `200 IssueDetailDto`, errors `[400, 401, 403, 404, 409, 422]`) in `apps/server/src/openapi/route-metadata.ts`; generated OpenAPI remains Step 11. |
| Push + GitHub Actions CI | Implementation commit `5ec62db` pushed to `main`; run `53003531911` **success** — both jobs completed 2026-12-31 16:56 UTC: `Lint, format, typecheck, unit tests and build` success (16:54:46–16:55:44 UTC) and `Integration tests (PostgreSQL)` (Postgres 18 service) success (16:54:41–16:55:59 UTC). |
| Live production checks (Vercel auto-deploy of `5ec62db`) | `/api/health` **200** (`status: ok`, `commit: 5ec62db`); `/api/ready` **200** (`status: ready`, `checks.database: up`). No production data mutated. |

**Files added/changed in Step 8:** `packages/shared/src/issues.ts`; `apps/server/src/lib/errors.ts`; `apps/server/src/services/issue.service.ts`; `apps/server/src/routes/issue.routes.ts`; `apps/server/src/openapi/route-metadata.ts`; `apps/server/tests/unit/issue.test.ts`; `apps/server/tests/unit/errors.test.ts`; `apps/server/tests/integration/transitions.integration.test.ts` (new); docs `API_SPECIFICATION.md`, `TASKS.md`. No change needed to `DECISIONS.md` or `ARCHITECTURE.md` beyond existing ADR-006/§8.2 contract.

**Known issues / carry-forward:**
- Active-sprint snapshot updates remain deferred to Step 10; the transition transaction writes only issue status/`completedAt`/`updatedAt` and `status_changed` activity.
- Step 9 comments, issue-activity endpoint and notification list/read routes remain unimplemented; Step 8 writes no transition notification.
- Demo-write guard (`403 DEMO_RESTRICTED`) remains deferred to Step 12; mutating-route rate-limit buckets remain deferred to Step 11; OpenAPI document generation remains Step 11.
- Full remote Neon integration suite is slow (**1550.90 s** for 65 tests); CI uses local PostgreSQL 18. Two non-failing `pg` deprecation warnings (`client.query()` while another query executes) appeared during the concurrent/parallel test paths; concurrency assertions passed.
- Transition locking uses `SELECT ... FOR UPDATE` on the issue row and re-reads the project inside the transaction; project archive itself is not row-locked, matching existing issue write patterns.

**Next:** Step 9 — comments, activity timeline and notifications (M3).

### Step 9 — 2027-01-01

**Scope:** Comments, issue activity timeline and notifications (M3): shared strict comment/notification schemas and DTO types, `GET/POST /api/issues/:id/comments`, row-locked transactional comment + `comment_added` activity + deduplicated notifications, `GET /api/issues/:id/activity`, recipient-scoped `GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id/read` and `POST /api/notifications/read-all`, OpenAPI route metadata, unit tests and real-Postgres integration tests. Active-sprint snapshot updates (Step 10), generated OpenAPI (Step 11), demo guard/restrictions (Step 12), mutating-route rate-limit buckets (Step 11) and any Prisma migration remain out of scope.

| Command / check | Outcome |
|---|---|
| `pnpm lint` / `pnpm format:check` | Passed: no lint findings, Prettier reports all matched files formatted. Shared comment plain-text validation uses an explicit character-code check so control characters are rejected without a control-character regex lint violation. |
| `pnpm typecheck` | Passed exit 0 (shared build/typecheck, server typecheck/build, web typecheck, root `api/index.ts`). |
| `pnpm test` | **77/77 passed** (server **75/75** across 11 files in **4.82 s** + web **2/2** in **1.14 s**). New `collaboration.test.ts` has 8 unit tests: comment trimming, tab/newline preservation, 1/5000 boundaries, HTML-like literal storage, empty/too-long/non-string/control-character rejection, strict body/query schemas, DTO shape; notification `unreadOnly` true/false parsing and strict rejection, UUID/org/pagination/max-100 validation, strict params/read-all bodies and DTO links/read-state shape. |
| Targeted collaboration integration | `pnpm --filter @devtrack/server exec vitest run --config vitest.integration.config.ts tests/integration/collaboration.integration.test.ts` — **4/4 passed** in **209.59 s** (tests 205.96 s) against remote Neon `test`. |
| `pnpm test:integration` (full, Neon `test`) | **69/69 passed** across **9 files** in **2303.64 s** (65 existing + 4 new collaboration tests); all existing auth, organization, project, label, issue, transition, DB/ready and collaboration suites remain green. |
| `pnpm build` | Passed: shared + server (`tsc`) + web (`tsc --noEmit && vite build`); web output unchanged at 226.54 kB JS (70.84 kB gzip) / 3.77 kB CSS, confirming shared comment/notification schemas stay out of the web bundle. |
| Comment behavior and atomicity | `GET /api/issues/:id/comments` returns oldest-first (`createdAt ASC, id ASC`) with seeded comments, author `{ id, name, isDemo }`, `isSeeded`, default/max pagination, `meta.total`/`totalPages` and empty pages past the end. `POST` requires `project:comment` (Viewer `403 FORBIDDEN`), trims and stores plain text literally, validates missing/empty/whitespace/over-5000/non-string/unknown/ownership fields with `400 VALIDATION_ERROR` and no writes, returns `201 Comment`, and writes comment (`isSeeded=false`), `comment_added` activity (`{ identifier, commentId, preview }`, whitespace-collapsed preview capped at 140 chars) and `comment_added` notifications to reporter/assignee/other commenters in one transaction. Notifications are deduplicated per recipient, exclude the actor and carry organization/issue/project links; manual recipient sequences for Admin, Developer and Manager matched the expected reporter/assignee/other-commenter sets, totaling 3 activities and 6 notifications for 3 comments. Invalid body, missing/soft-deleted/cross-tenant/invisible issue (`404`), missing session (`401`) and archived project (`409 PROJECT_ARCHIVED`) all left counts unchanged, while archived projects remained readable; a failure trigger on notification insert rolled back comment/activity/notification rows and returned a safe `500 INTERNAL_ERROR` envelope with matching `requestId`, then a retry succeeded. |
| Issue activity behavior | `GET /api/issues/:id/activity` requires project read and returns issue/organization-scoped events newest first (`createdAt DESC, id DESC`) with deterministic ID tie order, pagination including empty pages, actor `{ id, name }` or `null`, issue `{ id, identifier, title }`, metadata and preserved `isSeeded` flags. It excludes other issues and soft-deleted/missing/cross-tenant/invisible issues (`404`), validates UUID/pageSize (`400`) and auth (`401`), leaves `GET /api/projects/:id/activity` unchanged (project total still includes all project issues), and reflects a live comment at the top of the timeline with matching `commentId`/preview/actor/issue context. |
| Notification behavior | All notification routes are auth-only and strictly scoped to the caller. `GET /api/notifications` returns newest-first items with linked actor/issue/project or `null`, `unreadOnly=true`, `organizationId` filter, pagination and `meta.unreadCount` (caller total unread across organizations, independent of filters), excludes other users' notifications and rejects invalid query fields with `400`. `GET /api/notifications/unread-count` returns `{ data: { unreadCount } }`. `PATCH /api/notifications/:id/read` marks only the caller's notification read, is idempotent (second call and DB retain the original `readAt`), returns `404 NOT_FOUND` for other users' or missing IDs and `400` for invalid UUIDs, leaving the other user's row unread. `POST /api/notifications/read-all` validates strict optional `organizationId`, marks only the caller's unread rows (org-scoped then global counts `2` then `1`), reports `updatedCount`, preserves already-read timestamps and leaves other users untouched; repeated calls return `updatedCount: 0`. |
| OpenAPI metadata | Added route metadata for `GET /api/issues/:id/activity`, `GET/POST /api/issues/:id/comments`, `GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id/read` and `POST /api/notifications/read-all` in `apps/server/src/openapi/route-metadata.ts`; generated OpenAPI remains Step 11. |
| Push + GitHub Actions CI | Implementation commit `5e0f05f` pushed to `main`; run `53117178128` **success** — both jobs completed 2027-01-01 09:08 UTC: `Lint, format, typecheck, unit tests and build` success (09:07:39–09:08:31 UTC) and `Integration tests (PostgreSQL)` (Postgres 18 service) success (09:07:39–09:08:50 UTC). |
| Live production checks (Vercel auto-deploy of `5e0f05f`) | `/api/health` **200** (`status: ok`, `commit: 5e0f05f`); `/api/ready` **200** (`status: ready`, `checks.database: up`). No production data mutated. |

**Files added/changed in Step 9:** `packages/shared/src/comments.ts` (new), `packages/shared/src/notifications.ts` (new), `packages/shared/package.json`; `apps/server/src/services/comment.service.ts` (new), `apps/server/src/services/notification.service.ts` (new), `apps/server/src/services/issue.service.ts`; `apps/server/src/routes/comment.routes.ts` (new), `apps/server/src/routes/notification.routes.ts` (new), `apps/server/src/routes/issue.routes.ts`, `apps/server/src/app.ts`, `apps/server/src/openapi/route-metadata.ts`; `apps/server/tests/unit/collaboration.test.ts` (new), `apps/server/tests/integration/collaboration.integration.test.ts` (new); docs `API_SPECIFICATION.md`, `TASKS.md`. No Prisma migration needed; `ARCHITECTURE.md` §8.4 and `DECISIONS.md` already described the contracted behavior, so no changes were needed there.

**Known issues / carry-forward:**
- Active-sprint snapshot updates on issue/comment writes remain deferred to Step 10; comment creation writes no `SprintSnapshot`.
- Demo-write guard (`403 DEMO_RESTRICTED`) and demo read-only restrictions remain deferred to Step 12; mutating-route rate-limit buckets remain deferred to Step 11; generated OpenAPI remains Step 11.
- Comment creation locks the non-deleted issue row with `SELECT ... FOR UPDATE` and re-reads the project archived state inside the transaction; project archive itself is not row-locked, matching existing issue write patterns.
- `meta.unreadCount` on `GET /api/notifications` is the caller's total unread count across all organizations even when `organizationId`/`unreadOnly` filters narrow the list; documented in `API_SPECIFICATION.md` §7.
- Full remote Neon integration suite remains slow (**2303.64 s** for 69 tests); CI uses local PostgreSQL 18. Non-failing `pg` deprecation warnings appeared during integration runs.
- Activity/notification previews collapse whitespace and cap at 140 characters (`...` truncation); comment bodies are trimmed at the boundaries and stored literally.

**Next:** Step 10 — sprints, dated snapshots, burndown and velocity (M4).

### Step 10 — 2027-01-01

**Scope:** Sprints, dated snapshots, burndown and velocity (M4): shared strict sprint schemas/DTO types/date/point/velocity/burndown helpers at `@devtrack/shared/sprints`, sprint capability helper in `@devtrack/shared/rbac`, `GET /api/projects/:id/sprints`, `POST /api/sprints`, `GET /api/sprints/:id`, state-specific `PATCH /api/sprints/:id`, transactional `POST /api/sprints/:id/start` and `POST /api/sprints/:id/complete`, snapshot service integrated into active-sprint issue create/update/delete/transition transactions, carry-forward burndown with no future actual points, completed immutability, archived guards, OpenAPI route metadata, unit/integration tests and docs. Analytics endpoints, generated OpenAPI, mutating-route rate-limit buckets, security hardening (Step 11), demo seed/guard (Step 12), frontend and any Prisma migration remain out of scope.

| Command / check | Outcome |
|---|---|
| `pnpm lint` / `pnpm format:check` | Passed: no lint findings, Prettier reports all matched files formatted. |
| `pnpm typecheck` | Passed exit 0 (shared build/typecheck, server typecheck/build, web typecheck, root `api/index.ts`). |
| `pnpm test` | **88/88 passed** (server **86/86** across 12 files in **4.70 s** + web **2/2** in **1.00 s**). New `sprint.test.ts` has 11 unit tests: strict create/update/query/params schemas (trim, date validity/range, ownership fields, unknown fields, state-filter enum), state-specific PATCH allowed fields, UTC date helpers, point totals/completion percent, velocity latest-six/average/rounding, ideal line baseline→0, persisted-snapshot actual with carry-forward and no future points, completed burndown final/frozen values, and sprint capability matrix for roles/status/archived. |
| Targeted sprint integration | `pnpm --filter @devtrack/server exec vitest run --config vitest.integration.config.ts tests/integration/sprints.integration.test.ts` — **7/7 passed** in **604.69 s** against remote Neon `test`. |
| `pnpm test:integration` (full, Neon `test`) | **76/76 passed** across **10 files** in **2969.46 s** (69 existing + 7 new sprint tests); all existing auth, organization, project, label, issue, transition, collaboration and DB/ready suites remain green. |
| `pnpm build` | Passed: shared + server (`tsc`) + web (`tsc --noEmit && vite build`); web output unchanged at 226.54 kB JS (70.84 kB gzip) / 3.77 kB CSS, confirming shared sprint schemas stay out of the root web bundle. |
| Sprint CRUD, validation, roles and tenancy | `GET /api/projects/:id/sprints` requires Project read and validates optional `status` strictly; returns `meta.velocity` excluding planned/active sprints. `POST /api/sprints` requires Project manage (Owner/Admin/Manager explicit member; Developer/Viewer `403`), derives organization/creator server-side, defaults goal, creates `PLANNED` and returns `201 SprintDetail`. Invalid names/goals/dates/ranges/ownership/status/points/unknown fields return `400 VALIDATION_ERROR`; missing/invisible/cross-tenant projects and sprints return `404 NOT_FOUND`; invalid UUIDs/queries return `400`; unauthenticated calls `401`. `GET /api/sprints/:id` returns summary metrics, `createdBy`, non-deleted attached `issues` as `IssueSummary[]`, role-aware `capabilities` and `burndown`. Archived projects remain readable but every sprint mutation returns `409 PROJECT_ARCHIVED` with data/activity/snapshots unchanged. |
| PATCH and lifecycle state rules | Planned sprints accept `name`, `goal`, `startDate`, `endDate`; active sprints accept only `goal` and `endDate` with merged `endDate >= startDate` and `>= today` (UTC); forbidden state fields and merged date violations return `400 VALIDATION_ERROR` with field errors and no partial update; completed sprints return `409 SPRINT_STATE_INVALID`; empty PATCH is a `200` no-op. Starting a future-dated sprint returns `422 BUSINESS_RULE` with no writes; starting a non-Planned sprint, a second active sprint, completing a non-Active sprint, or repeating start/complete returns `409 SPRINT_STATE_INVALID`. Failed writes left sprint data, activity and snapshots unchanged. |
| Snapshots on issue writes and history immutability | Starting a sprint captures baseline `committedPoints` from current non-deleted scope points, sets `startedAt`, upserts today's UTC snapshot and writes `sprint_started` activity atomically. On active-sprint issue create, estimate/sprint update, soft delete and transition, today's snapshot updates atomically (create/add/move in/move out/estimate change/delete/reopen all verified); null estimates contribute zero; historical snapshot rows kept identical IDs, dates, points and `capturedAt` after all later writes and a later Done-issue estimate edit. Planned/completed sprints write no snapshots on issue writes. Same-state transition/no-op patch behavior from Steps 7–9 preserved. |
| Burndown, carry-forward and velocity | Detail burndown returns `baselinePoints`, `scopePoints`, `completedPoints`, `remainingPoints`, separate `ideal` line from baseline at start to zero at end, and `actual` points only from persisted snapshots ending today (active) or completion date (completed) with missing past days carried forward and no future points. Completed sprint uses final snapshot scope and persisted `completedPoints`; active completion uses current Done points / current scope; completed completion uses `completedPoints / committedPoints`. Velocity includes only persisted `completedPoints` of the latest six completed sprints ordered `completedAt DESC, id ASC`, excludes active/planned sprints, and status filters never change velocity. |
| Completion rollover, concurrency and immutability | Completing an active sprint upserts the final snapshot before rollover, sets `COMPLETED`/`completedAt`/`completedPoints`, writes `sprint_completed` activity, clears `sprintId` only on non-Done non-deleted issues while retaining their statuses, and keeps Done issues attached. Two concurrent starts produce exactly one `200` and one `409 SPRINT_STATE_INVALID` with one active sprint, one snapshot and one `sprint_started` activity; completing frees the active slot for a later planned sprint. Completed sprints reject PATCH/start/complete with `409 SPRINT_STATE_INVALID`, leave snapshots/activity unchanged, and retain stored completed metrics after later Done-issue edits. |
| OpenAPI metadata | Added `sprintRouteMetadata` for all six endpoints in `apps/server/src/openapi/route-metadata.ts`; generated OpenAPI remains Step 11. |
| Push + GitHub Actions CI | Implementation commit `395be41` pushed to `main`; run `53128391719` **success** — both jobs completed 2027-01-01 10:55 UTC: `Lint, format, typecheck, unit tests and build` success (10:54:42–10:55:29 UTC) and `Integration tests (PostgreSQL)` (Postgres 18 service) success (10:54:27–10:55:34 UTC). |
| Live production checks (Vercel auto-deploy of `395be41`) | `/api/health` **200** (`status: ok`, `commit: 395be41`); `/api/ready` **200** (`status: ready`, `checks.database: up`). No production data mutated. |

**Files added/changed in Step 10:** `packages/shared/src/sprints.ts` (new), `packages/shared/src/rbac.ts`, `packages/shared/package.json`; `apps/server/src/services/sprint-snapshot.service.ts` (new), `apps/server/src/services/sprint.service.ts` (new), `apps/server/src/services/issue.service.ts`, `apps/server/src/middleware/sprint.ts` (new), `apps/server/src/routes/sprint.routes.ts` (new), `apps/server/src/lib/errors.ts`, `apps/server/src/app.ts`, `apps/server/src/openapi/route-metadata.ts`; `apps/server/tests/unit/sprint.test.ts` (new), `apps/server/tests/integration/sprints.integration.test.ts` (new); docs `API_SPECIFICATION.md`, `TASKS.md`. No Prisma migration needed; existing `Sprint`/`SprintSnapshot` schema, check constraints and partial unique active-sprint index met the requirements. `ARCHITECTURE.md` §8.3 and `DECISIONS.md` ADR-007 already described the contracted behavior, so no changes were needed there.

**Known issues / carry-forward:**
- Full remote Neon integration suite remains slow (**2969.46 s** for 76 tests); CI uses local PostgreSQL 18. Non-failing `pg` deprecation warnings appeared during integration runs.
- Demo-write guard (`403 DEMO_RESTRICTED`) and demo read-only restrictions remain deferred to Step 12; mutating-route rate-limit buckets and generated OpenAPI remain deferred to Step 11.
- `PATCH /api/sprints/:id` merged date-pair/active-date violations return `400 VALIDATION_ERROR` (matching the §8 error column); starting before `startDate` returns `422 BUSINESS_RULE` and sprint state conflicts use `409 SPRINT_STATE_INVALID`.
- Completed sprint `issueCount`/`doneIssueCount` reflect currently attached non-deleted issues (Done issues remain, unfinished issues rolled off), while stored `scopePoints`/`donePoints`/`completedPoints` come from the final snapshot/persisted completion values and remain unchanged by later edits.

**Next:** Step 11 — analytics, OpenAPI and API hardening (M4).
