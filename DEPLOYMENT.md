# DevTrack — Deployment and Operations

> Status: **Step 3 complete — database schema, migrations and test database are live** (Vercel Hobby + Neon Free, 2026-12-30). Section 2 records measured facts, Section 5 the provisioning record, Section 6 the verified local workflow, and Section 7 the applied migration. Step 20 finalizes release evidence; GitHub Actions CI (verify + integration jobs) is green on `main`.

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

## 2. Live deployment facts (measured in Step 2)

| Fact | Value |
|---|---|
| Public frontend URL | <https://devtrack-xi-umber.vercel.app> (HTTPS, Vercel CDN; deployed commit `6f0eee2` for the first measurement, docs commit re-deployed afterward) |
| Public API base URL | <https://devtrack-xi-umber.vercel.app/api> |
| Repository URL | <https://github.com/yusuf-fasahte-10/devtrack> (public, `main`) |
| Vercel project / function region | `devtrack` (Hobby, account `yusuffasahte-6186`); function `api/index` in **`iad1`** (Washington, D.C.), 2.4 MB bundle. From India, `X-Vercel-Id` is `bom1::iad1::…` (Mumbai edge → `iad1` function). |
| Neon project / region / branches | `devtrack` (`royal-lake-89327414`), Free plan, PostgreSQL 18, **`aws-us-east-1`**; branches `main` (production), `dev` (local + Vercel Preview/Development), `test` (local integration/E2E); database `neondb`, role `neondb_owner`. Co-located with Vercel `iad1` in US East. |
| Vercel Node runtime | `nodejs22.x`; build Node `22.x` (project setting + root `engines`), pnpm `10.34.10` via frozen lockfile; function `maxDuration` 15 s configured (Hobby maximum 300 s). |
| Health / readiness URL | <https://devtrack-xi-umber.vercel.app/api/health> (liveness, no DB) and <https://devtrack-xi-umber.vercel.app/api/ready> (`SELECT 1` via Prisma 7 + `@prisma/adapter-pg` on Neon `main`). |
| Measured cold / warm latency and `/api/ready` | 2026-12-30 02:22–02:23 IST, single `curl` samples from India over public HTTPS. First requests after deploy: `/api/health` **0.593 s** (200, `commit: 6f0eee2`), `/api/ready` **0.560 s** (200, `database: up`). Warm: `/api/health` 0.584 / 0.525 / 0.306 s; `/api/ready` 1.331 / 0.323 s; SPA `/` 0.341 / 0.299 s. After 5 min 18 s with no DB query: `/api/ready` **1.860 s** (200, `database: up`), immediate repeat **0.348 s** (Neon compute resume adds ~1.5 s). |
| Observed free-tier limits / terms (checked 2026-12-30) | **Vercel Hobby** (docs last updated 2026-11-12): $0; 1,000,000 function invocations, 4 CPU-hours, 360 GB-hrs provisioned memory, 100 GB fast data transfer, 1M CDN requests, 200 projects, 100 deployments/day, 300 s max function duration, 1 h runtime logs; single function region. Fair Use Guidelines (2026-12-15) explicitly list SPAs and "functions that query DBs or APIs" as fair use. **Neon Free** (pricing page last updated 2026-12-23): $0 permanent, no card; 100 projects, 10 branches/project, 100 CU-hours/project/month, 1 GB storage/project (20 GB account), 5 GB public egress/project/month, automatic scale-to-zero after 5 min (cannot disable), 6-hour restore window, 1 manual snapshot. Both fit a portfolio demo; revisit if usage grows or the project becomes commercial. |
| Deployment mechanism / auto-deploy | **Vercel Git integration connected** (Production Branch `main`): pushes to `main` deploy production automatically and previews use the Neon `dev` branch. `npx vercel deploy --prod --yes` (remote Vercel build) remains the fallback; local `vercel build` + `vercel deploy --prebuilt` is **not used on Windows** (see Section 5). GitHub Actions CI also runs on every push. |
| Monitoring (optional uptime/Sentry) | _Pending Step 20 — not configured yet. Planned quota-safe cadence: `/api/health` every 5 min + `/api/ready` hourly (Section 10)._ |

**Cold-resume note:** After leaving the database idle for 5 min 18 s (last query 20:54:50 UTC, next query 21:00:08 UTC), `/api/ready` returned 200 `{"status":"ready","checks":{"database":"up"}}` in **1.860 s** (`X-Vercel-Id: bom1::iad1::…`), and an immediate repeat took **0.348 s**. This matches Neon Free's mandatory 5-minute scale-to-zero: the function was still deployed, but waking Postgres added roughly 1.5 s. Do **not** keep compute awake with 5-minute `/api/ready` polling (Section 10); manually warm up with `curl /api/ready` before a demo.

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
| `TEST_DATABASE_URL` | Local tests/E2E | Local `.env`, never Vercel production | Yes | Dedicated `test` branch pooled connection; integration tests and (later) E2E; safety guard refuses production-like target. |
| `TEST_DIRECT_URL` | Test migrations (from Step 3) | Local `.env`, CI test job | Yes | Dedicated `test` branch direct (non-pooled) connection for migrations. |
| `APP_ORIGIN` | Yes (production) | API | No | Exact browser origin(s), comma-separated. Local: `http://localhost:5173`. Used by CORS and Origin checks. |
| `NODE_ENV` | Auto/local | API | No | `production` on Vercel; `Secure` cookie flag derives from `NODE_ENV=production` or `VERCEL_ENV=production`. |
| `RATE_LIMIT_WINDOW_MS` | Optional | API | No | Shared auth rate-limit window; default `900000` (15 min). |
| `LOGIN_RATE_LIMIT_MAX` | Optional | API | No | Login attempts per hashed IP/window; default `20`. |
| `REGISTER_RATE_LIMIT_MAX` | Optional | API | No | Register requests per hashed IP/window; default `30`. |
| `REFRESH_RATE_LIMIT_MAX` | Optional | API | No | Refresh requests per hashed IP/window; default `30`. |
| `DEMO_RATE_LIMIT_MAX` | Optional | API | No | Demo login requests per hashed IP/window; default `20`. |
| `JSON_BODY_LIMIT` | Optional | API | No | JSON body size limit; default `100kb`. |
| `PORT` | Local only | API | No | Local Express port (4000). |
| `LOG_LEVEL` | Optional | API | No | pino level, default `info` in production. |
| `SESSION_COOKIE_NAME` | Optional | API | No | Default `devtrack_session`. Cookie flags derived. |
| `DEMO_MODE_ENABLED` | Recommended | API | No | Default `true`; enables `/api/auth/demo`; set `false` to disable if desired. |
| `ALLOW_PRODUCTION_SEED` | Transient only | Seed CLI | No | Must equal `true` only for a deliberate production demo seed/reset; never store as normal runtime var. |
| `VITE_API_BASE_URL` | Optional | Web build | No | Default `/api`. Only change if using fallback proxy/domain. |
| `VITE_REPO_URL` | Yes for landing | Web build | No | Public GitHub repo URL for "View Source". |
| `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | CI deploy only | GitHub Actions secrets | Yes | Only if production deploy runs through Actions; otherwise local `vercel` CLI login. |
| `SENTRY_DSN`, `VITE_SENTRY_DSN` | Optional | API / web build | Yes / No | Leave unset to disable; document limitation if absent. |

**Auth and rate limiting (Step 4):** No new production variables are required; the optional tuning variables above keep documented defaults. The API sets Express `trust proxy` to **1** because Vercel terminates TLS at its single edge proxy and provides the client address via `X-Forwarded-For`; `req.ip` feeds the DB rate limiter. `RateLimitBucket` stores only `v1:<scope>:<sha256(identifier)>` keys (no raw IP/email), and its atomic upsert keeps counters consistent across serverless invocations. Cookies are `HttpOnly; SameSite=Lax; Path=/api`, host-only, with `Secure` added when `NODE_ENV=production` or `VERCEL_ENV=production`. `APP_ORIGIN` must list exact public origin(s) (comma-separated); unsafe requests (`POST`/`PATCH`/`PUT`/`DELETE`) from a present but unlisted `Origin` return `403 FORBIDDEN`.

## 5. Provisioning record (Step 2 completed)

1. **Accounts / quotas:** GitHub public repo `yusuf-fasahte-10/devtrack`; Vercel Hobby login `yusuffasahte-6186`; Neon project `devtrack` (Free, `aws-us-east-1`). Free-tier limits/terms checked 2026-12-30 and recorded in Section 2.
2. **Neon:** branches `main` (renamed primary), `dev` and `test` created and ready; database `neondb`, role `neondb_owner`. Local `.env` (ignored) uses pooled + direct URLs for `dev` and `test`; Vercel Production uses `main` pooled/direct URLs, Preview and Development use `dev`. Local dev never points at `main`.
3. **Local toolchain:** Node 22.19.0 and pnpm 10.34.10. On this Windows machine the default shell originally resolved Node 20.19.5; elevated `nvm use 22.19.0` was run on 2026-12-30 and pnpm was reinstalled under Node 22 (`npm install -g pnpm@10.34.10`), because the switch exposed an older global pnpm `8.15.6`. Default shell now reports Node `v22.19.0` and pnpm `10.34.10` (Section 6). `pnpm install` resolves 4 workspace projects and runs `prisma generate` via `postinstall`.
4. **Vercel project:** created/linked as `devtrack`; project settings framework `vite`, install `pnpm install --frozen-lockfile`, build `pnpm build`, output `apps/web/dist`, Node `22.x`. `vercel.json` sets `regions: ["iad1"]`, function `maxDuration: 15`, and rewrites. Production env vars: `DATABASE_URL`, `DIRECT_URL` (secrets), `LOG_LEVEL=info`, `DEMO_MODE_ENABLED=true`, `SESSION_COOKIE_NAME=devtrack_session`, `APP_ORIGIN=https://devtrack-xi-umber.vercel.app`, `VITE_API_BASE_URL=/api`, `VITE_REPO_URL`. Preview/Development use the `dev` branch; Development `APP_ORIGIN=http://localhost:5173`.
5. **Routing (validated live):** `vercel.json` rewrites `/api/(.*)` → `/api` (the root `api/index.ts` function, which mounts the Express app for `/api/*`) and all non-`/api` paths → `/index.html` (SPA history fallback). Vercel serves existing static assets first. Verified: `/projects/anything` returns SPA HTML 200; `/api/nope` returns the JSON 404 error envelope (not HTML); `/api/health` and `/api/ready` return JSON 200.
6. **Bundling (validated live):** remote Vercel build installs the pnpm workspace, builds shared/server/web, and traces `api/index.ts` + compiled `apps/server/dist` + generated Prisma client + dependencies into a 2.4 MB function running `nodejs22.x`. `/api/ready` performs a real `SELECT 1` through Prisma 7 and `@prisma/adapter-pg` against Neon and returned 200.
7. **Deployment pitfalls resolved:**
   - `runtime: "nodejs22.x"` inside a `functions` entry in `vercel.json` was rejected (`invalid_function_runtime`). Runtime is selected by the project Node `22.x` setting; the function config only sets `maxDuration`.
   - Local `vercel build --prod` + `vercel deploy --prebuilt --prod` on Windows produced a function missing the pnpm workspace symlinks (`apps/server/node_modules/*`), causing `ERR_MODULE_NOT_FOUND: Cannot find package 'express'` at runtime. **Use `npx vercel deploy --prod --yes` (remote build) or Git integration instead.** The prebuilt path may work on Linux/macOS but is unverified and not part of the runbook.
8. **Fallback decision:** ADR-002 spike **passed**; Render Starter fallback was not needed and no paid resource was created.
9. **GitHub / CI:** `.github/workflows/ci.yml` runs on pushes to `main`, pull requests and manual dispatch using `actions/checkout@v7`, `pnpm/action-setup@v6`, `actions/setup-node@v7` (Node from `.nvmrc`, pnpm cache), then frozen install, lint, format check, typecheck, unit tests and production build. Run `52611346903` on `6f0eee2` passed all steps in 52 s. Integration (Postgres service) and E2E jobs are added in Steps 3 and 19.
10. **Git auto-deploy (connected and verified 2026-12-30):** the account owner added the GitHub Login Connection and granted the Vercel GitHub App access to `yusuf-fasahte-10/devtrack`. `npx vercel project inspect devtrack` shows **Git Repository** `yusuf-fasahte-10/devtrack (GitHub)` and **Production Branch** `main`; `npx vercel git connect` reports the repo is already connected to the project. The docs commit recording this was pushed to `main` as the verification push and auto-deployed production; live `/api/health` reports that commit. Preview deployments use the Neon `dev` branch. `npx vercel deploy --prod --yes` remains the fallback deploy path.

## 6. Local development setup (verified in Step 2)

```bash
# Prerequisites: Node 22.x (`.nvmrc` = 22.19.0), pnpm 10.34.10, git
corepack enable            # or: npm i -g pnpm@10.34.10
pnpm install               # also runs `prisma generate` (package-local client)
cp .env.example .env       # fill Neon dev + test URLs, APP_ORIGIN, VITE_REPO_URL
pnpm dev                   # API :4000 + Vite web :5173 (proxies /api)
```

Verified in Step 2: `pnpm install`, `pnpm db:generate`, `pnpm dev` (API + Vite), `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` (9 unit tests) and `pnpm test:integration` (2 tests against Neon `test`). Vite at `http://localhost:5173/` returned the skeleton page, and proxied `/api/health` and `/api/ready` returned 200 with the real Neon `dev` branch.

**Windows / Node 22:** Verified on this machine 2026-12-30: default shell reports `node --version` → `v22.19.0` and `pnpm --version` → `10.34.10`. If another Windows machine resolves Node 20, open **Terminal/PowerShell as Administrator** once and run `nvm use 22.19.0`; nvm-windows needs elevation to update the `C:\Program Files\nodejs` symlink. After switching Node, reopen a normal shell and check `pnpm --version`: if an older global pnpm (e.g. `8.15.6`) is resolved, run `npm install -g pnpm@10.34.10`. CI (`.nvmrc`) and Vercel (project Node `22.x`) already use Node 22.

**Database TLS:** Use `sslmode=verify-full` in local and hosted connection strings (as in `.env.example` and Vercel). `sslmode=require` works today but emits `pg`'s SSL future-semantics warning. Local ignored `.env`/`.env.neon` URLs were updated to `sslmode=verify-full` and integration tests are warning-free.

Database workflow (verified in Step 3): the full schema is at `apps/server/prisma/schema.prisma` and the initial migration is `apps/server/prisma/migrations/20261230000000_init` (applied to Neon `dev`, `test` and `main`; `prisma migrate status` is up to date on all three). Local integration tests use `TEST_DATABASE_URL`/`TEST_DIRECT_URL` on the Neon `test` branch; `pnpm test:integration` runs 33 tests (readiness + schema/constraint/reset harness + 21 auth/session/rate-limit tests as of Step 4). Integration test files run serially (`fileParallelism: false`) because they share one real database and truncate tables between tests. Apply migrations with `pnpm db:migrate:deploy` (uses `DIRECT_URL`; dev/test/prod in order). Not yet functional (intentional placeholders, not defects): `pnpm db:seed` exits with a "Step 12" message; `pnpm test:e2e` is a stub until Step 19; the CI E2E job arrives in Step 19.

## 7. Migrations and seeding

- **Migrations are code:** `apps/server/prisma/migrations` is committed. Initial migration `20261230000000_init` (full schema + raw-SQL partial unique index and check constraints) was applied to Neon `dev`, `test` and `main` on 2026-12-30 from empty branches. Use `prisma migrate dev --create-only` for later changes, review SQL (including raw-SQL objects), apply to dev, commit. Raw-SQL objects are ignored by `prisma migrate diff` (verified empty diff on dev).
- **Deploy migrations** with `pnpm db:migrate:deploy` using `DIRECT_URL`: dev → test → production, **before** deploying code that depends on them. Use expand/contract patterns so rollout/rollback overlap safely. Never run `migrate dev`, `db push` or `migrate reset` against production.
- **Seed is separate:** `pnpm db:seed` creates/resets deterministic demo data. Production seed/reset requires `ALLOW_PRODUCTION_SEED=true` inline for that one command; no deploy hook/Action auto-seeds. The seed transaction only replaces demo organizations/users and refuses to touch non-demo rows.
- **Demo reset:** `pnpm db:seed -- --reset-demo` (CLI only, not a public endpoint). Run before interviews and after destructive live QA.
- **Prisma generate** runs during install/build so the serverless bundle always has a matching client.

## 8. Release runbook (production)

1. Confirm `main` is clean, CI (including E2E) is green, and docs/TASKS are current.
2. Verify production env vars in Vercel/GitHub; confirm Neon `main` is healthy and note its restore point / create a backup branch if a risky migration is included.
3. Apply pending migrations to Neon `main` with `DIRECT_URL` (`pnpm db:migrate:deploy`). Record migration names/output.
4. Deploy production:
   - **Default (Git integration connected):** merge/push to `main` only after migrations; Vercel deploys production automatically (Production Branch `main`). Confirm the production deployment commit SHA via `GET /api/health`.
   - **Fallback (CLI remote build):** with a clean committed `main` and the Vercel CLI logged in, run `npx vercel deploy --prod --yes` from the repo root. This uses Vercel's **remote builder** (the local `vercel build` / `--prebuilt` path is unreliable on Windows with pnpm symlinks — see Section 5). Confirm the production deployment commit SHA via `GET /api/health`.
   - Preview deployments from branches/PRs use the `dev` Neon branch; a controlled GitHub Actions deploy with `VERCEL_TOKEN` is not configured.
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
- **Uptime + DB monitoring (Step 20, quota-safe):** run two HTTP checks (UptimeRobot or equivalent): `/api/health` every 5 minutes for app/function liveness (no DB query; ~8,640 Vercel invocations/month), and `/api/ready` **hourly** for DB readiness with failure alerts. Setup/evidence in Step 20 (optional account; document if unavailable).
- **Do not poll `/api/ready` every 5 minutes on Neon Free:** every readiness query keeps Neon compute active for 5 minutes before scale-to-zero. Five-minute polling holds it awake essentially 24/7 (~730 h × at least 0.25 CU ≈ at least 182.5 CU-hours/month, higher if it autoscales), exceeding Neon Free's 100 CU-hours/project/month allowance and suspending the project's compute until the next billing period. Hourly polling wakes compute for about 5 minutes per check (~60 active h/month ≈ ~15 CU-hours/month at 0.25 CU; 30-minute polling ≈ ~30 CU-hours/month), leaving headroom for dev/test branches and demo traffic.
- **Errors:** pino JSON logs with request IDs in Vercel logs; optional Sentry DSNs for API/web if accounts exist.
- **Routine:** before an interview, curl `/api/ready` once to wake Neon (the first request takes ~1.5–2 s), open the landing page/Explore Demo once to warm the function, and reset demo data if needed. After the interview, reset again.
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
| Accounts/access and free-tier validation | 2 | ✅ Done — GitHub, Vercel Hobby, Neon Free validated; limits/terms checked 2026-12-30 (Section 2) |
| Live URLs, region, runtime, latency, bundling result | 2 | ✅ Done — see Section 2 |
| CI workflow | 2 / 3 | ✅ `verify` job green on `6f0eee2`; Step 3 added `integration` job (`postgres:18` service, fresh `migrate deploy`, `pnpm test:integration`); Step 4 run `52730318258` on `b7066a2` green (both jobs, 33 integration tests); E2E job remains Step 19 |
| Production deploy mechanism | 2 / 20 | ✅ Vercel Git integration connected (repo `yusuf-fasahte-10/devtrack`, Production Branch `main`); push-to-deploy verified; CLI remote build remains fallback (Section 5 item 10) |
| Local Windows default-shell Node version | 2 follow-up | ✅ Fixed — elevated `nvm use 22.19.0` done; default shell reports Node 22.19.0 + pnpm 10.34.10 (Section 6) |
| Local `pg` `sslmode=require` warning | 2 follow-up | ✅ Fixed — `.env.example` and local ignored env URLs use `sslmode=verify-full`; integration tests warning-free |
| Seed/reset commands final form and production evidence | 12 / 20 | Planned — Step 2 placeholder exits 1 intentionally (Section 6) |
| Prisma schema, migrations, test database harness | 3 | ✅ Done — full schema + `20261230000000_init` applied to dev/test/main; 12 integration tests pass locally; CI integration job added (Section 6/§7) |
| API foundation, auth/session flows, auth rate limits | 4 | ✅ Done — scrypt (N=32768, r=8, p=1; ~284 ms), rotating sessions with reuse detection, DB fixed-window rate limits, 32 server unit + 21 auth integration tests; no new required env vars (Section 4) |
| CI E2E job | 19 | Planned — added in Step 19 (Section 6) |
| Monitoring accounts and alerts | 20 | Optional/pending — use quota-safe cadence in Section 10 (health 5 min, ready hourly), never 5-min ready polling |
