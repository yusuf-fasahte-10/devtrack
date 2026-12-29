# DevTrack — Tasks and Evidence

> Live checklist for the 20-step plan in `plan.md`. A checkbox is ticked only when the substep and its step-level verification are actually complete. Commands and outcomes are recorded in the Evidence log — never inferred.

## Milestone status

| Milestone | Steps | Status | Notes |
|---|---|---|---|
| M0 — Foundation | 1–2 | 🟡 In progress | Step 1 complete; Step 2 pending |
| M1 — Auth + tenancy | 3–5, 13 | ⬜ Not started | |
| M2 — Projects + issues | 6–7, 14–15 | ⬜ Not started | |
| M3 — Workflow + collaboration | 8–9, 16 | ⬜ Not started | |
| M4 — Sprints + analytics | 10–11, 17 | ⬜ Not started | |
| M5 — Demo, QA, release | 12, 18–20 | ⬜ Not started | |

Legend: ⬜ not started · 🟡 in progress · ✅ complete · ⛔ blocked

## Current gate

**Next action:** Step 2 — walking skeleton + live deployment + CI. Needs GitHub/Vercel/Neon access (see `plan.md` Section 11 and `DEPLOYMENT.md`). Hard gate: public HTTPS SPA + API + real Neon readiness.

---

## Step 1 — Documentation baseline, decisions and repository setup ✅

- [x] 1.1 Confirm access and project facts (accounts pending; no tokens found in environment; $0 budget; plan approved)
- [x] 1.2 Initialise git and repo hygiene (`.gitignore`, `.gitattributes`, `.editorconfig`, `.env.example`, `.nvmrc`, `package.json`, `pnpm-workspace.yaml`, `README.md`)
- [x] 1.3 Write required living documents (ARCHITECTURE, DATABASE_DESIGN, API_SPECIFICATION, DEVELOPMENT_PLAN, TASKS, DEPLOYMENT, DECISIONS, README)
- [x] 1.4 Define quality scripts contract (documented in DEVELOPMENT_PLAN.md Section 5; scripts wired in Step 2)

**Step 1 verification:** all 8 documents exist; docs links/files present; tracked files contain no real secrets; git repository initialized on `main`; Node 22.19.0 + pnpm 10.34.10 pinned and binary versions verified. Commands and outcomes in Evidence log.

---

## Step 2 — Walking skeleton, live deployment and CI bootstrap ⬜

- [ ] 2.1 Scaffold pnpm workspaces (root configs, shared/server/web skeleton, root `api/index.ts`, `vercel.json`)
- [ ] 2.2 Implement `/api/health`, `/api/ready` (real DB query), error envelope, request ID, pino; minimal Vite page showing live readiness
- [ ] 2.3 Provision Neon (`main`/`dev`/`test`) + Vercel (co-located region), deploy production, verify URL; fallback decision if spike fails
- [ ] 2.4 Create GitHub Actions CI (install, lint, format check, typecheck, unit, build)
- [ ] 2.5 Record live URLs, region, runtime, cold/warm timings, free-tier limits in DEPLOYMENT.md/DECISIONS.md

**Step 2 verification (pending):** public HTTPS SPA displays live API/DB readiness; `/api/health` and `/api/ready` live; CI green; no secrets committed.

## Step 3 — Database schema, migrations and test database ⬜

- [ ] 3.1 Write full Prisma schema (models/enums/relations, package-local client output, pooled vs direct URLs)
- [ ] 3.2 Add raw-SQL migration objects (partial unique active sprint index, check constraints, verify indexes)
- [ ] 3.3 Apply migrations to dev/test/prod, verify fresh DB migrate, update DATABASE_DESIGN.md
- [ ] 3.4 Test database harness (`TEST_DATABASE_URL`, reset helper, CI Postgres service, DB smoke test)

**Step 3 verification (pending):** fresh DB migrations clean; constraint violations rejected; deployed `/api/ready` healthy.

## Step 4 — API foundation, auth and rotating sessions ⬜

- [ ] 4.1 Core middleware/error handling (request ID, pino redaction, Helmet, CORS, Origin check, Zod validation, AppError, envelopes, Prisma error mapping)
- [ ] 4.2 Password/token primitives (scrypt, SHA-256 tokens, session config, unit tests)
- [ ] 4.3 Auth service/routes (register, login, refresh rotation + reuse detection, logout, me GET/PATCH; demo 503 until Step 12)
- [ ] 4.4 Rate limiting (DB fixed-window buckets on auth, 429 details, trust-proxy)
- [ ] 4.5 Auth integration tests (validation, duplicates, wrong/right login, cookie flags, rotation, replay revokes family, logout, 401/200, rate limit)

**Step 4 verification (pending):** auth tests pass in CI against real Postgres; cookies verified via headers.

## Step 5 — Organizations, membership, RBAC and tenant isolation ⬜

- [ ] 5.1 Organization/membership services/routes (create/list/get/update, roster, add existing user, role change, remove with cleanup; last-Owner invariants; optional org on registration)
- [ ] 5.2 Shared RBAC + authorization middleware (capability matrix, org/project guards, 403 vs 404, accessible project resolver)
- [ ] 5.3 Wire routes + OpenAPI metadata + validation
- [ ] 5.4 Integration tests (two-org isolation, role allow/deny, Owner vs Admin, last-Owner, removed member cleanup, duplicate membership)

**Step 5 verification (pending):** all role/tenant tests pass; member management usable via API; docs updated.

## Step 6 — Projects, project membership and labels ⬜

- [ ] 6.1 Project service/routes (accessible list + progress/counts, create, detail, edit, archive/restore, member add/remove with unassign; creator protection)
- [ ] 6.2 Label service/routes (org list/create/rename/recolor/delete, uniqueness, color validation, Manager+)
- [ ] 6.3 Permissions/tenancy tests (visibility, creation roles, archive guard, duplicate key, progress math, label isolation, cross-org injection)

**Step 6 verification (pending):** project/label integration tests pass; OpenAPI metadata added.

## Step 7 — Issues, safe identifiers, filtering and pagination ⬜

- [ ] 7.1 Issue write service (atomic counter in transaction, validations, non-Done initial status, reference ownership checks, soft delete, DTO)
- [ ] 7.2 Read APIs (list filters/sort/pagination, detail, board grouped endpoint + sprint filter + Done cap, project activity)
- [ ] 7.3 Activity on issue writes (created/updated/deleted, assignment notification)
- [ ] 7.4 Integration tests (validation, cross-org refs, 20-way concurrent creation, filters/sort/pagination, soft delete, permissions)

**Step 7 verification (pending):** issue/board tests pass in CI; concurrent uniqueness proven; docs/OpenAPI updated.

## Step 8 — Server-validated Kanban transitions ⬜

- [ ] 8.1 Transition service/route (matrix, archived guard, same-state no-op, status/completedAt, activity atomic, rejection of status in PATCH)
- [ ] 8.2 Matrix/failure tests (all allowed/disallowed edges, no side effects on failure, Done reopen, archived, Viewer denied, out-of-tenant 404, board reflects)

**Step 8 verification (pending):** transition tests pass; single auditable write path for status.

## Step 9 — Comments, activity timeline and notifications ⬜

- [ ] 9.1 Comment service/routes (GET/POST, plain text 1–5000, Project write, atomic activity + dedup notifications excluding actor)
- [ ] 9.2 Timeline/notification services/routes (issue + project activity, list/unread count, mark one/all read, recipient-scoped)
- [ ] 9.3 Tests (comment perms/validation/cross-org, activity order/isSeeded, notification recipients/read isolation, archived guard)

**Step 9 verification (pending):** comment/activity/notification tests pass.

## Step 10 — Sprints, dated snapshots, burndown and velocity ⬜

- [ ] 10.1 Sprint CRUD/lifecycle (list/velocity, create, detail, PATCH rules, start with baseline + one-active check, complete with pre-rollover final snapshot + rollover)
- [ ] 10.2 Snapshot service integrated with active-sprint issue writes; historical dates immutable; carry-forward reads
- [ ] 10.3 Burndown/velocity queries (actual vs ideal, baseline/completed/remaining, active vs completed completion, velocity)
- [ ] 10.4 Tests (roles, dates, concurrent start, rollover, history immutability on later edits, reopen/move/delete snapshot effects, completed immutable, archived guard, velocity scope)

**Step 10 verification (pending):** sprint/snapshot tests pass; no future actual points; docs/OpenAPI updated.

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
- [ ] 20.3 Monitoring/upkeep (uptime monitor on `/api/ready` 5-min, optional Sentry, request-ID log check, downtime/rollback docs)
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
| Static verification script | All 15 required files checked at scan time exist (8 docs + `plan.md` + 6 config files; `.gitattributes` added immediately after and is the 7th config file); secret-pattern scan found only the 3 documented `USER:PASSWORD` placeholder URLs in `.env.example`; no `.env` present; `.gitignore` ignores `.env` and `.env.local` and tracks `.env.example`. `git add --renormalize .` + `git diff --cached --check` passed with LF line endings enforced by `.gitattributes`. |
| `git status` / commit | Initial Step 1 commit created on `main`; working tree clean after commit (verified). |
| Test suites | None exist yet; `pnpm test` not run because scripts are wired in Step 2. No test result claimed. |

**Files added in Step 1:** `.editorconfig`, `.env.example`, `.gitattributes`, `.gitignore`, `.nvmrc`, `package.json`, `pnpm-workspace.yaml`, `plan.md` (written before approval, committed in Step 1), `README.md`, `ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `API_SPECIFICATION.md`, `DEVELOPMENT_PLAN.md`, `DEPLOYMENT.md`, `DECISIONS.md`, `TASKS.md`, specification `.docx` (pre-existing, now tracked).

**Known issues / carry-forward:**
- Default local shell Node remains 20.19.5 until an elevated `nvm use 22.19.0` or explicit Node 22 path; `engines` requires Node 22. Resolve operationally in Step 2 (tooling uses Node 22).
- `TASKS.md` Step 1 evidence was validated before commit; commit hash reported in the Step 1 update.
- `API_SPECIFICATION.md` refines a few baseline details from the plan (project restore via PATCH sole status change, idempotent project-member add, comments oldest-first, workload rows only for assignees with open issues); these do not change scope and will be reflected in generated OpenAPI/Step 11 docs.

**Next:** Step 2 — needs GitHub/Vercel/Neon access (or interactive login) before live deployment can pass.
