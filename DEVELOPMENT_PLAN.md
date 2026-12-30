# DevTrack — Development Plan

> Short operational companion to `plan.md`. `plan.md` holds the full reasoning for all 20 steps; `TASKS.md` is the live checklist and evidence log. This file records milestones, sequencing, delivery conventions, the frontend route map and quality gates.

## 1. Delivery approach

- **One step at a time, in order.** A step starts only after the previous step's exit criteria pass. After each completed step I report: files changed, functionality completed, commands actually run, test results, known issues and the next step.
- **Deploy early.** Step 2 puts a real skeleton (SPA + API health/readiness + Neon) on public HTTPS before feature work. Deployment is not left to the end.
- **Backend before UI, feature-complete before polish.** Auth/tenancy and domain rules are verified via API integration tests before the UI consumes them. Landing/polish uses real screenshots of the finished app.
- **Tests ship with behavior.** Every step that adds business logic adds or extends unit/integration tests; E2E converges in Step 19.
- **Living docs.** Each step updates `TASKS.md` and any affected document in the same commit. Material changes to architecture, scope or public API are recorded in `DECISIONS.md`; scope/architecture changes require approval.

## 2. Milestone and step mapping

| Milestone | Steps | Main outcome | Exit gate |
|---|---|---|---|
| **M0** Foundation | 1–2 | Docs baseline, git repo, monorepo skeleton, public Vercel+Neon deployment, CI bootstrap | Public SPA loads live API/DB readiness; CI green; deployment spike resolved or fallback approved |
| **M1** Auth + tenancy | 3–5 (+13 UI) | Schema/migrations, auth/session flows, orgs/members/roles/isolation, design system + auth shell | Auth/session, role and cross-org tests green; demo/login UI works |
| **M2** Projects + issues | 6–7 (+14–15 UI) | Projects/members/labels, issue CRUD/identifiers/search/filter, management + issue UI | Concurrency test passes; roles/tenant boundaries covered; browser issue flows work |
| **M3** Workflow + collaboration | 8–9 (+16 UI) | Server-validated Kanban transitions, comments/activity/notifications, board with rollback | Invalid transitions rejected/no writes; board persistence + rollback tested; collaboration APIs tested |
| **M4** Sprints + analytics | 10–11 (+17 UI) | Sprint lifecycle, snapshots/burndown/velocity, analytics, OpenAPI, hardening, sprint/analytics UI | Snapshot history immutable; exact analytics fixtures pass; docs at `/api/docs` |
| **M5** Demo, QA, release | 12, 18–20 (UI 13–17 interleaved as listed) | Seed/demo guard/reset, landing + polish, E2E/QA, production release, monitoring, docs, final report | All definition-of-done items verified on the public production URL |

Exact step numbers, substeps and per-step reasons are in `plan.md` Section 10.

## 3. Indicative two-week schedule

| Days | Steps | Focus |
|---|---|---|
| 1–2 | 1–2 | Docs, repo/toolchain, walking skeleton, Neon/Vercel live, CI |
| 3–4 | 3–5 | DB schema/migrations/test DB, auth/session, orgs/RBAC/isolation |
| 5–7 | 6–9 | Projects/labels, issues/keys, transitions, comments/activity/notifications |
| 8–9 | 10–12 | Sprints/snapshots, analytics/OpenAPI/hardening, seed + demo mode |
| 10–13 | 13–18 | UI foundation/auth/shell, projects/settings, issues, board, sprints/analytics, landing/polish |
| 14 | 19–20 | E2E/QA convergence, production release, live verification, docs, final report |

Estimates are targets to prioritize, not permission to skip verification. If a step overruns, the response is to cut optional scope (already deferred P2), not mandatory acceptance criteria.

## 4. Workflow, branches and commits

- Default branch: `main`. Work is committed directly on short-lived branches (`feat/...`, `docs/...`, `fix/...`) or step branches (`step-01-docs`) and merged after its gate passes. For the solo MVP, small step commits on `main` are acceptable once CI is live, provided every step has a clear commit and the CI run is green.
- Conventional commit prefixes: `docs:`, `chore:`, `feat:`, `fix:`, `test:`, `refactor:`, `ci:`, `deploy:`.
- Never commit `.env*` (except `.env.example`), tokens, database URLs or generated clients/artifacts.
- Before each step report: ensure working tree is clean (or explain uncommitted state) and `TASKS.md` reflects reality.
- Services hold business logic; route handlers stay thin; shared Zod schemas/types live in `packages/shared`; client-supplied ownership IDs are never trusted.

## 5. Root scripts contract (wired and verified in Step 2)

| Command | Purpose |
|---|---|
| `pnpm dev` | Run API (`tsx watch`, port 4000) and Vite web dev server (port 5173, proxying `/api`) together |
| `pnpm build` | Build shared/server/web for production |
| `pnpm lint` | ESLint across the repo |
| `pnpm format:check` / `pnpm format` | Prettier check / write |
| `pnpm typecheck` | TypeScript strict checks across workspaces |
| `pnpm test` | Unit tests (server + web) |
| `pnpm test:integration` | API integration tests against `TEST_DATABASE_URL` (CI: Postgres service) |
| `pnpm test:e2e` | Playwright specs against built web + local API + seeded test DB |
| `pnpm db:generate` | Generate Prisma Client into the package-local output path |
| `pnpm db:migrate` | Create/apply dev migrations (never production) |
| `pnpm db:migrate:deploy` | Apply committed migrations using `DIRECT_URL` (controlled release step) |
| `pnpm db:seed` | Seed/reset demo data (guarded; `-- --reset-demo` for explicit refresh) |

All scripts above are wired in root `package.json` as of Step 2. `postinstall` runs `prisma generate` (package-local client). Status at Step 3: `dev`, `build`, `lint`, `format:check`, `typecheck` and `test` are verified locally and in CI; `db:generate` produces the full schema client; `db:migrate:deploy` applied `20261230000000_init` to Neon dev/test/main; `db:migrate` now has a committed migration to work from; `test:integration` builds `@devtrack/shared` then runs 12 tests locally against the Neon `test` branch and in CI against a fresh PostgreSQL 18 service (run `52724584995` green); `db:seed` exits 1 with a Step 12 placeholder message; `test:e2e` is a stub until Step 19. Exact behavior is also recorded in `DEPLOYMENT.md` and `README.md`.

## 6. Frontend route map (implemented Steps 13–18)

| Route | Access | Screen |
|---|---|---|
| `/` | Public | Landing: value prop, real product previews, features, seeded-demo explanation, "Explore Demo", "View Source" |
| `/login`, `/register` | Public (redirect to `/app` when signed in) | Auth forms, demo entry, optional workspace name on register |
| `/app` | Auth | Dashboard: summary cards, my open items, active sprint highlight, recent activity, no-org onboarding |
| `/app/projects` | Auth | Projects list with status/search filters, progress, role-aware create |
| `/app/projects/:projectId` | Project read | Project overview + tabs to Issues/Board/Sprints |
| `/app/projects/:projectId/issues` | Project read | URL-synced filtered/paginated issue list |
| `/app/projects/:projectId/board` | Project read | Five-column Kanban with optimistic dnd-kit moves |
| `/app/projects/:projectId/sprints` | Project read | Sprint groups, velocity, lifecycle actions |
| `/app/projects/:projectId/sprints/:sprintId` | Project read | Sprint detail, burndown, scope table, assign/remove |
| `/app/issues/:issueId` | Project read | Issue detail, status actions, edit/delete, comments, activity |
| `/app/analytics` | Auth (org-scoped) | KPI cards, date range, charts, workload, sprint/velocity, recent activity |
| `/app/notifications` | Auth | Notification center with read actions |
| `/app/settings` | Auth | Profile, organization, members, labels (role-aware) |
| `*` | Public | Not-found page |

Cross-cutting UX rules are in `plan.md` Section 6 and `ARCHITECTURE.md` Section 9: every page has loading/empty/filtered-empty/error/success states; no visible dead controls; permission-denied actions hidden/disabled with explanation; no tokens in storage; board rollback on failure; no fake realtime or fake metrics.

## 7. Quality gates and evidence

**Per step:** lint, format check, typecheck, relevant unit/integration tests, production build for code-touching steps (once the toolchain exists), docs updated, `TASKS.md` evidence recorded.

**CI:** `.github/workflows/ci.yml` runs on pushes to `main`, pull requests and manual dispatch on Node 22 + pnpm 10.34.10 with pnpm-store caching. Jobs: `verify` (frozen-lockfile install, lint, format check, typecheck, unit tests, production build) and `integration` (added Step 3: `postgres:18` service container, fresh `pnpm db:migrate:deploy` with `DIRECT_URL` set to the test service, then `pnpm test:integration`).

**CI target (expanded Steps 3 and 19):**

1. `quality` + `build`: install, lint, format check, typecheck, unit tests, production builds. *(live since Step 2 as one `verify` job)*
2. `integration`: Postgres 18 service, `prisma migrate deploy`, integration tests. *(live since Step 3; seed tests join in Step 12)*
3. `e2e`: Postgres service, migrations, seed, start API + web preview, Playwright Chromium; upload traces/screenshots on failure. *(Step 19)*

**Release (Steps 2, 20):** controlled migration → deploy → smoke checks (`/api/health`, `/api/ready`, demo auth, primary pages) → reset demo data to pristine → record results.

**Reporting rule:** commands/tests are reported as passing only when actually run; `TASKS.md` is the source of truth for evidence and known issues.

## 8. External prerequisites and gates

| Gate | Needed | If missing |
|---|---|---|
| Step 2 live skeleton | GitHub repo access, Vercel Hobby login/token, Neon project/API access; free-tier quotas/terms validated | Stop at hard gate and report exact credential/action needed; do not defer deployment |
| Step 2 fallback | Approval for Render Starter (~$7/month) only if Vercel/Express/Prisma spike fails | Ask before incurring cost |
| Step 20 monitoring | Optional UptimeRobot/Sentry accounts | Record as known limitation; rely on `/api/health` (5-min uptime) + hourly `/api/ready` check + manual pre-demo warm-up/smoke checks; never poll `/api/ready` every 5 minutes (exceeds Neon Free CU-hours) |
| Real-time / invitations | Separate scope decision | Deferred; not blockers |

## 9. Change control

Any of the following requires an explicit note in `DECISIONS.md` and, if it changes scope/architecture/budget, user approval before proceeding: changing hosting or database providers, adding a paid service, adding WebSockets/realtime, changing auth/session model, changing issue-key scope or role semantics, dropping a mandatory feature, or exposing destructive demo writes/reset publicly.

## 10. Definition of delivered

The project is complete when `plan.md` Section 2.3 and the spec's final acceptance criteria are verified on production, all required docs/screenshots are current, `TASKS.md` contains commands/results, and the final report covers the 10 required items (implemented features, architecture/decisions, live URLs, repo URL, demo instructions, seed/migration commands, tests run/results, deployment verification, known limitations, unfinished work).
