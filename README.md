# DevTrack

[![CI](https://github.com/yusuf-fasahte-10/devtrack/actions/workflows/ci.yml/badge.svg)](https://github.com/yusuf-fasahte-10/devtrack/actions/workflows/ci.yml)

**Collaborative project and issue management for software engineering teams.**

DevTrack is a multi-tenant project-management SaaS portfolio project: a focused issue tracker, persistent Kanban workflow, lightweight sprint planning, issue comments/activity/notifications, and engineering analytics — built with TypeScript, React, Express, Prisma and PostgreSQL, and designed to be publicly demoed in an interview.

> **Project status:** **Step 2 of 20 complete** — walking skeleton deployed publicly on Vercel Hobby + Neon Free, with GitHub Actions CI green. The live page is currently a status page proving the browser → Vercel → Express → Neon path; product features (auth, organizations, projects, issues, board, sprints, analytics) begin in Step 3 and replace it in later steps. Follow progress in [`TASKS.md`](./TASKS.md).

## Live links

| Item | Link |
|---|---|
| Live demo (Step 2 walking skeleton) | <https://devtrack-xi-umber.vercel.app> |
| API health | <https://devtrack-xi-umber.vercel.app/api/health> |
| API readiness (real `SELECT 1` on Neon) | <https://devtrack-xi-umber.vercel.app/api/ready> |
| Source repository | <https://github.com/yusuf-fasahte-10/devtrack> |
| CI workflow | <https://github.com/yusuf-fasahte-10/devtrack/actions/workflows/ci.yml> |
| Live deployment facts (region, runtime, latency, limits) | [`DEPLOYMENT.md`](./DEPLOYMENT.md#2-live-deployment-facts-measured-in-step-2) |

## Planned features (MVP)

- **Public landing + instant demo:** Explore the seeded workspace without registering; View Source opens the repo. Seeded records are clearly labelled, and the demo workspace is safe for public writes.
- **Auth, organizations and roles:** register, login, logout, rotating sessions, profile, organizations, member management, five roles (`Owner`, `Admin`, `Manager`, `Developer`, `Viewer`) enforced on the backend, and strict organization/project isolation.
- **Projects:** create/edit/archive/restore, statuses, dates, members, and progress computed from real issue completion.
- **Issues:** Feature/Bug/Improvement/Task/Technical Debt, priorities, assignee, reporter, labels, due date, story points, comments, activity, search/filter/sort/pagination, and concurrency-safe readable IDs (e.g. `DEV-101`).
- **Kanban board:** Backlog, Todo, In Progress, In Review, Done with dnd-kit (pointer + keyboard); server-validated transitions, activity logging, optimistic UI with rollback and persistence.
- **Sprints:** create/start/complete, issue scope, immutable dated snapshots for burndown, velocity from completed points and retained history.
- **Collaboration:** comments, activity timelines, persisted notifications with polling/refetch (no realtime sockets in the MVP).
- **Analytics:** projects, active projects, open/completed issues, status/priority distributions, team workload, sprint completion, velocity, recent activity, date ranges and empty states — aggregated server-side from PostgreSQL.
- **Operations:** CI (lint, typecheck, tests, build, E2E), public HTTPS deployment, health/readiness checks, controlled migrations, safe demo seed/reset, screenshots and complete docs.

**Deferred (not in the MVP):** Socket.IO/real-time push, email invitations, mentions, advanced/custom permissions, file uploads, multiple assignees, password-reset emails, dark mode. See [`plan.md`](./plan.md) Section 2.2.

## Planned stack

| Layer | Technology |
|---|---|
| Monorepo | pnpm workspaces, Node 22 LTS, TypeScript |
| Web | React, Vite, React Router, TanStack Query, React Hook Form + Zod, Tailwind CSS + daisyUI, dnd-kit, Recharts |
| API | Express 5, Zod, Prisma, pino, Helmet; opaque rotating cookie sessions |
| Database | Neon PostgreSQL |
| Testing | Vitest, Supertest, Testing Library, Playwright |
| Delivery | GitHub Actions, Vercel (single-origin SPA + serverless Express API), Neon |

Key architectural decisions and alternatives are recorded in [`DECISIONS.md`](./DECISIONS.md); the full system design is in [`ARCHITECTURE.md`](./ARCHITECTURE.md).

## Repository layout

```text
DevTrack/
├── plan.md                  # approved master plan (20 steps with reasons)
├── README.md                # this file
├── ARCHITECTURE.md          # system design, flows, threat model
├── DATABASE_DESIGN.md       # ERD, tables, constraints, seed rules
├── API_SPECIFICATION.md     # REST contract, permissions, errors, analytics semantics
├── DEVELOPMENT_PLAN.md      # milestones, routing map, scripts contract, quality gates
├── TASKS.md                 # live checklist + evidence log
├── DEPLOYMENT.md            # environments, env vars, release/rollback runbooks
├── DECISIONS.md             # ADR log
├── .env.example             # environment variable template (no secrets)
├── docs/screenshots/        # added after the UI is built (real deployed screenshots)
├── apps/web/                # Vite + React SPA (Step 2 status page; product UI from Step 13)
├── apps/server/             # Express API factory + Prisma client/config + tests
├── packages/shared/         # shared constants (Zod schemas, DTOs, RBAC/transition matrices from later steps)
├── api/index.ts             # Vercel Node function entry (imports the compiled Express app)
├── .github/workflows/       # GitHub Actions CI
└── vercel.json              # build/output, region, function duration, /api + SPA routing
```

## Documentation

| Document | Purpose |
|---|---|
| [`plan.md`](./plan.md) | Approved implementation plan: scope, architecture, data model, API outline, frontend routes, test/deployment plans, risk register, 20 steps with reasons |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | Components, request lifecycle, auth/tenancy, domain workflows, frontend architecture, threat model |
| [`DATABASE_DESIGN.md`](./DATABASE_DESIGN.md) | ERD, tables, enums, constraints/indexes, deletion behavior, concurrency, seed dataset |
| [`API_SPECIFICATION.md`](./API_SPECIFICATION.md) | Base URL, envelopes, error codes, permissions, endpoint contracts, transitions, sprint/analytics semantics |
| [`DEVELOPMENT_PLAN.md`](./DEVELOPMENT_PLAN.md) | Milestones, schedule, branch/commit workflow, scripts contract, frontend route map, quality gates |
| [`TASKS.md`](./TASKS.md) | Checklist for every step/substep and commands/results evidence |
| [`DEPLOYMENT.md`](./DEPLOYMENT.md) | Topology, environments, env vars, provisioning/release/rollback/seed runbooks, monitoring |
| [`DECISIONS.md`](./DECISIONS.md) | Accepted ADRs and pending items |

## Demo plan (target experience)

Once deployed, a visitor will be able to:

1. Open the public landing page and choose **Explore Demo** (no registration).
2. Inspect organizations and projects, then open a project issue list.
3. Create or edit an issue and see it persist after refresh.
4. Drag an issue on the Kanban board, see valid moves persist after refresh, and see invalid moves rejected and rolled back.
5. Inspect sprint scope/completion, comments, and activity history.
6. Confirm analytics reflect the seeded and newly created data.
7. Register a separate account to verify that cross-organization access is rejected by the backend.

Demo credentials are never exposed in browser code: the demo button calls a rate-limited backend endpoint that creates a session for a seeded demo user with a restricted write allowlist. Exact instructions are added in Step 12/20.

## Local development

Verified in Step 2 with Node 22.19.0 and pnpm 10.34.10 (see [`DEPLOYMENT.md`](./DEPLOYMENT.md#6-local-development-setup-verified-in-step-2)):

```bash
pnpm install               # installs workspaces and generates the Prisma client
cp .env.example .env       # fill Neon dev + test URLs, APP_ORIGIN, VITE_REPO_URL
pnpm dev                   # API on :4000, Vite on :5173 (proxies /api)
```

On Windows with nvm-windows, if `node --version` is not `v22.19.0`, run `nvm use 22.19.0` once from an **Administrator** terminal (it needs elevation to update the Node symlink), then reopen a normal shell and verify `node --version`. Use `sslmode=verify-full` in Neon connection strings as shown in `.env.example`.

Checks: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` (unit), `pnpm test:integration` (needs `TEST_DATABASE_URL`), `pnpm build`. Migrations arrive in Step 3; demo seed arrives in Step 12; Playwright E2E arrives in Step 19 — until then `pnpm db:seed` and `pnpm test:e2e` are explicit placeholders.

Production deploys currently use `npx vercel deploy --prod --yes` (remote Vercel build) after CI is green. See [`DEPLOYMENT.md`](./DEPLOYMENT.md) for environment variables, routing, migrations, release and rollback.

## Known limitations (current)

- Only the Step 2 walking skeleton is implemented: `/api/health`, `/api/ready`, error/request-ID/logging plumbing and a status page. Product screens and domain APIs arrive in later steps.
- Vercel Git auto-deploy is not connected yet (requires a GitHub Login Connection in the Vercel account); production is deployed manually via the Vercel CLI remote build, while CI runs on every push to `main`.
- The Vercel function runs in the single `iad1` region co-located with Neon `aws-us-east-1`; cold starts and Neon's 5-minute scale-to-zero add latency (measured in `DEPLOYMENT.md`). Uptime monitoring is deferred to Step 20; the planned quota-safe setup monitors `/api/health` every 5 minutes and `/api/ready` hourly (never `/api/ready` every 5 minutes, which would exceed Neon Free's 100 CU-hours/project/month). Warm up with one `/api/ready` call before a demo.
- PR previews are not yet created automatically because Git integration is not connected; Vercel Preview environment variables already point at the Neon `dev` branch.
- Real-time updates, email invitations, mentions, advanced permissions and dark mode are intentionally deferred (see `plan.md` Section 2.2).
