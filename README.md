# DevTrack

**Collaborative project and issue management for software engineering teams.**

DevTrack is a multi-tenant project-management SaaS portfolio project: a focused issue tracker, persistent Kanban workflow, lightweight sprint planning, issue comments/activity/notifications, and engineering analytics — built with TypeScript, React, Express, Prisma and PostgreSQL, and designed to be publicly demoed in an interview.

> **Project status:** Step 1 of 20 complete — documentation baseline and repository setup. No application code or live deployment exists yet. Live URLs, screenshots, setup commands and demo instructions are added as the relevant steps complete. Follow progress in [`TASKS.md`](./TASKS.md).

## Live links

| Item | Status |
|---|---|
| Live demo | Added in Step 2 (walking skeleton) and finalized in Step 20 |
| API health/readiness | Added in Step 2 (`/api/health`, `/api/ready`) |
| Source repository | GitHub remote configured in Step 2 |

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
├── apps/web/                # added in Step 2 (Vite React SPA)
├── apps/server/             # added in Step 2 (Express API + Prisma)
├── packages/shared/         # added in Step 2 (shared Zod schemas, RBAC/transition matrices)
└── api/index.ts             # added in Step 2 (Vercel function entry)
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

The scaffold is created in Step 2. Target setup (verified/updated in Step 2 and Step 20):

```bash
pnpm install
cp .env.example .env       # fill Neon dev/test URLs and APP_ORIGIN
pnpm db:generate
pnpm db:migrate            # dev database only
pnpm db:seed               # optional demo data
pnpm dev                   # API on :4000, web on :5173 (proxying /api)
```

See [`DEPLOYMENT.md`](./DEPLOYMENT.md) for environment variables, migrations, seed/reset, release and rollback.

## Known limitations (current)

- Implementation has not started beyond repository/docs setup.
- Real-time updates, email invitations, mentions, advanced permissions and dark mode are intentionally deferred.
- Hosting provider/region and free-tier details are unvalidated until Step 2.
