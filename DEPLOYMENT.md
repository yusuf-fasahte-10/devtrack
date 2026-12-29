# DevTrack — Deployment and Operations

> Status: runbook baseline approved 2026-12-30. **Nothing is deployed yet.** Step 2 provisions Vercel + Neon and fills the "Live deployment facts" section with real URLs, region, runtime, limits and timings. Steps 20 finalizes release evidence.

## 1. Topology

```text
Browser ──HTTPS──▶ Vercel project (single origin)
                     ├── /, /app/*  static Vite SPA (CDN)
                     └── /api/*     Express API as Vercel Node function
                                          │ pooled SQL (DATABASE_URL)
                                          ▼
                                     Neon PostgreSQL (main = production)
```

- Repo: GitHub monorepo (`apps/web`, `apps/server`, `packages/shared`, root `api/index.ts`).
- Local dev DB: Neon `dev` branch; local test/E2E DB: Neon `test` branch; production: Neon `main` branch.
- CI DB: ephemeral GitHub Actions PostgreSQL service container, migrations applied from committed migrations.
- Cost target: **$0** using Vercel Hobby + Neon Free + GitHub Actions. Paid fallback (Render Starter, ~$7/month) requires approval (ADR-002).

## 2. Live deployment facts (filled in Step 2)

| Fact | Value |
|---|---|
| Public frontend URL | _pending Step 2_ |
| Public API base URL | _pending Step 2_ (`https://<app>/api`) |
| Repository URL | _pending Step 2_ |
| Vercel project / function region | _pending Step 2_ |
| Neon project / region / branches | _pending Step 2_ |
| Vercel Node runtime | _pending Step 2_ |
| Health / readiness URL | _pending Step 2_ (`/api/health`, `/api/ready`) |
| Measured cold / warm latency and `/api/ready` | _pending Step 2_ |
| Observed free-tier limits / terms (checked date) | _pending Step 2_ |
| Monitoring (optional uptime/Sentry) | _pending Step 20_ |

## 3. Environments

| Environment | Frontend | API | Database | Notes |
|---|---|---|---|---|
| Local dev | Vite `http://localhost:5173` proxies `/api` | Express `http://localhost:4000` | Neon `dev` branch | Cookies same-origin via proxy. |
| Local test | Built app/preview served locally for E2E | Express test instance | Neon `test` branch (`TEST_DATABASE_URL`) | Wiped/reset by test harness. |
| Preview (Vercel) | Preview deployment | Same Vercel project `/api` | Neon `dev` branch | PR review only; non-destructive to production. |
| Production (Vercel) | Production deployment | Same Vercel project `/api` | Neon `main` branch | Public portfolio + demo. |

## 4. Environment variables

Full template is in `.env.example`. Rules: secrets live only in local `.env` (ignored) or host-managed environment settings (Vercel/GitHub); never in git, docs, chat or `VITE_*` variables.

| Variable | Required | Where | Secret | Notes |
|---|---|---|---|---|
| `DATABASE_URL` | Yes | API runtime, migration/seed CLI | Yes | Neon pooled connection string (runtime queries). |
| `DIRECT_URL` | Yes for migrations/seed | CLI, CI release step | Yes | Neon direct connection string. Not needed in function runtime once Prisma configured. |
| `TEST_DATABASE_URL` | Local tests/E2E | Local `.env`, never Vercel production | Yes | Dedicated test branch pooled/direct as needed; safety guard refuses production-like target. |
| `APP_ORIGIN` | Yes (production) | API | No | Exact browser origin(s), comma-separated. Local: `http://localhost:5173`. Used by CORS and Origin checks. |
| `NODE_ENV` | Auto/local | API | No | `production` on Vercel; secure cookie flags derive from it. |
| `PORT` | Local only | API | No | Local Express port (4000). |
| `LOG_LEVEL` | Optional | API | No | pino level, default `info` in production. |
| `SESSION_COOKIE_NAME` | Optional | API | No | Default `devtrack_session`. Cookie flags derived. |
| `DEMO_MODE_ENABLED` | Recommended | API | No | Default `true`; enables `/api/auth/demo`; set `false` to disable if desired. |
| `ALLOW_PRODUCTION_SEED` | Transient only | Seed CLI | No | Must equal `true` only for a deliberate production demo seed/reset; never store as normal runtime var. |
| `VITE_API_BASE_URL` | Optional | Web build | No | Default `/api`. Only change if using fallback proxy/domain. |
| `VITE_REPO_URL` | Yes for landing | Web build | No | Public GitHub repo URL for "View Source". |
| `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | CI deploy only | GitHub Actions secrets | Yes | Only if production deploy runs through Actions; otherwise local `vercel` CLI login. |
| `SENTRY_DSN`, `VITE_SENTRY_DSN` | Optional | API / web build | Yes / No | Leave unset to disable; document limitation if absent. |

## 5. Initial provisioning runbook (Step 2)

1. **Validate accounts/quotas:** confirm GitHub/Vercel/Neon access; check current free-tier quotas, terms, Vercel function limits and Node 22 runtime availability; record in the facts table above and `DECISIONS.md`.
2. **Neon:** create project in a region to be paired with the Vercel function region; create `main`, `dev`, `test` branches; copy pooled and direct connection strings into local `.env` (dev) and Vercel envs. Never point local dev at `main`.
3. **Install local toolchain:** Node 22.19.0 (via nvm), pnpm 10.34.10 (`packageManager` pin). Note: on this Windows machine `nvm use` may require an elevated shell; use the installed Node 22 path or switch in an elevated terminal. CI/Vercel use Node 22.
4. **Vercel project:** link repo, set build/output and function config in `vercel.json`, set region co-located with Neon, configure Production and Preview env vars; `/api/*` routes to root `api/index.ts`; SPA fallback for client routes.
5. **First deploy:** deploy skeleton, verify `/`, `/api/health`, `/api/ready` over public HTTPS. Measure cold/warm latency.
6. **Validate Express+Prisma bundling:** confirm Prisma Client generated to package-local output is traced into the function; run the real `SELECT 1`; inspect build logs for engine/binary issues.
7. **Fallback trigger:** if a focused spike cannot make Express+Prisma+Vercel routing reliable, stop, propose Render Starter (paid) + Vercel `/api` proxy, update ADR-002/DEPLOYMENT, get approval, then continue.
8. **GitHub:** create public repository, push `main`, add secrets if using Actions deploy, enable branch protection/required checks where available.
9. **CI:** add `.github/workflows/ci.yml`; ensure lint/typecheck/unit/build pass before Step 3.

## 6. Local development setup (target after Step 2)

```bash
# Prerequisites: Node 22.x, pnpm 10.x, git
corepack enable            # or: npm i -g pnpm@10.34.10
pnpm install
cp .env.example .env       # fill Neon dev + test URLs, APP_ORIGIN, VITE_REPO_URL
pnpm db:generate
pnpm db:migrate            # dev branch only
pnpm db:seed               # optional demo data
pnpm dev                   # API :4000 + web :5173
```

Exact scripts become available in Step 2; this section is verified and updated there.

## 7. Migrations and seeding

- **Migrations are code:** `apps/server/prisma/migrations` is committed. Use `prisma migrate dev --create-only`, review SQL (including raw-SQL partial unique index/checks), apply to dev, commit.
- **Deploy migrations** with `pnpm db:migrate:deploy` using `DIRECT_URL`: dev → test → production, **before** deploying code that depends on them. Use expand/contract patterns so rollout/rollback overlap safely. Never run `migrate dev`, `db push` or `migrate reset` against production.
- **Seed is separate:** `pnpm db:seed` creates/resets deterministic demo data. Production seed/reset requires `ALLOW_PRODUCTION_SEED=true` inline for that one command; no deploy hook/Action auto-seeds. The seed transaction only replaces demo organizations/users and refuses to touch non-demo rows.
- **Demo reset:** `pnpm db:seed -- --reset-demo` (CLI only, not a public endpoint). Run before interviews and after destructive live QA.
- **Prisma generate** runs during install/build so the serverless bundle always has a matching client.

## 8. Release runbook (production)

1. Confirm `main` is clean, CI (including E2E) is green, and docs/TASKS are current.
2. Verify production env vars in Vercel/GitHub; confirm Neon `main` is healthy and note its restore point / create a backup branch if a risky migration is included.
3. Apply pending migrations to Neon `main` with `DIRECT_URL` (`pnpm db:migrate:deploy`). Record migration names/output.
4. Deploy production:
   - With Vercel Git integration: merge/push to `main` only after migrations; confirm the production deployment commit SHA.
   - Or controlled CLI/Actions deploy: build and deploy the tagged commit with `VERCEL_TOKEN` after migrations. Previews use Vercel Git integration.
5. Run smoke checks: `GET /api/health` (200), `GET /api/ready` (200, database up), landing HTML 200, `POST /api/auth/demo` sets cookie, dashboard/board/issue/analytics load; record timings.
6. For a release that changes demo data shape, run the guarded production seed/reset; otherwise do not reseed.
7. If live QA mutated demo data, run reset again so the workspace is pristine.
8. Record deployment ID/commit, URLs, checks and any incidents in `TASKS.md`.

## 9. Rollback and recovery

| Failure | Action |
|---|---|
| Frontend/API regression after deploy | **Instant rollback** to the previous Vercel deployment (dashboard/CLI), verify `/api/health` + `/api/ready`, then fix forward on a branch. |
| Migration breaks compatibility | Stop writes if needed; restore previous deployment (expand/contract keeps old code compatible); repair with a forward migration; if data corruption, restore Neon to a point-in-time/branch and reconcile. Avoid destructive down-migrations. |
| Neon outage/degraded | `/api/ready` returns 503; frontend shows error states with retry; check Neon status; wait/restore; Vercel function returns sanitized 503. |
| Demo data vandalized/messy | Run guarded production demo reset from CLI; verify counts/demo login; no code deploy needed. |
| Vercel/Prisma severe outage | Fallback path ADR-002: Render Starter + Vercel `/api` proxy; redeploy API with same env vars, verify cookies/Origin, update DNS/config. |
| Secret leak | Rotate Neon password/connection strings, Vercel tokens, GitHub secrets; redeploy; review logs; revoke sessions via DB if session material affected. |

## 10. Operations and monitoring

- **Liveness:** `/api/health` — process/runtime up, no DB dependency.
- **Readiness:** `/api/ready` — real `SELECT 1`; 200/503; no internal error details.
- **Uptime + DB warmth:** UptimeRobot (or equivalent free monitor) checks `/api/ready` every 5 minutes; alerts on failure. This also keeps Neon's free compute from idling before interviews. Setup/evidence in Step 20 (optional account; document if unavailable).
- **Errors:** pino JSON logs with request IDs in Vercel logs; optional Sentry DSNs for API/web if accounts exist.
- **Routine:** before an interview, curl `/api/ready`, open the landing page/Explore Demo once to warm the function, and reset demo data if needed. After the interview, reset again.
- **Cost/quota watch:** Vercel Hobby and Neon Free limits can change; re-check before relying on them at release and record the date checked.

## 11. Production verification checklist (Step 20)

- [ ] Public frontend and API live over HTTPS; no certificate/CORS/mixed-content errors.
- [ ] `/api/health` and `/api/ready` return 200; DB check is real; readiness returns 503 when DB is unavailable (tested).
- [ ] Session cookie flags verified on `/api/auth/demo` and `/api/auth/login` (`HttpOnly`, `Secure`, `SameSite=Lax`, path `/api`, host-only).
- [ ] Landing → Explore Demo → project → issue → board move + reload → sprint/burndown → analytics verified in a fresh browser.
- [ ] Cross-organization access rejected for a second registered account; demo-restricted actions blocked.
- [ ] Cold and warm request timings measured; uptime monitor configured (or limitation recorded).
- [ ] Production demo data reset to pristine counts; screenshots refreshed from final build.
- [ ] Rollback runbook known; previous deployment available.

## 12. Open items

| Item | Step | Status |
|---|---|---|
| Accounts/access and free-tier validation | 2 | Pending user login/tokens |
| Live URLs, region, runtime, latency, bundling result | 2 | Pending |
| CI workflow and actual deploy method (Git integration vs Actions release) | 2 / 20 | Pending |
| Seed/reset commands final form and production evidence | 12 / 20 | Pending |
| Monitoring accounts and alerts | 20 | Optional/pending |
