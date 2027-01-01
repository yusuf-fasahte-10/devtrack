# DevTrack — API Specification

> Status: baseline contract approved 2026-12-30. Implemented route by route in Steps 4–11. In Step 11 this document is finalized alongside the generated OpenAPI 3.1 document served at `/api/openapi.json` and Swagger UI at `/api/docs`; the generated document is authoritative for field-level schemas, while this file documents conventions, authorization, semantics, status codes and examples.

## 1. Base URL and media types

- Production: same origin as the web app, base path `/api` (e.g. `https://<app>.vercel.app/api`).
- Local: `http://localhost:4000/api`; the Vite dev server proxies `/api` so browser calls are same-origin.
- Requests and responses are JSON (`Content-Type: application/json`) except empty `204` responses and Swagger UI. Request bodies are limited in size (configurable, default 100 kb).
- API versioning is not required for the MVP; breaking changes would be recorded in `DECISIONS.md`.

## 2. Conventions

### 2.1 Request IDs and logging

Every response carries `X-Request-Id` (client-supplied value accepted only if valid, otherwise generated). Error bodies repeat it. Logs are structured JSON and redact cookies, authorization headers, passwords, tokens and database URLs.

### 2.2 Response envelopes

```jsonc
// Single resource / command result
{ "data": { /* resource or DTO */ } }

// List
{
  "data": [ /* items */ ],
  "meta": { "page": 1, "pageSize": 20, "total": 42, "totalPages": 3 }
}

// Error
{
  "error": {
    "code": "INVALID_TRANSITION",
    "message": "Cannot move an issue from TODO to DONE.",
    "details": { "from": "TODO", "to": "DONE", "allowed": ["BACKLOG", "IN_PROGRESS"] },
    "requestId": "req_..."
  }
}
```

- `204 No Content` has no body (logout, deletes where specified).
- Lists use `page` (default 1, min 1) and `pageSize` (default 20, max 100). Sorting/filtering parameters are whitelisted; invalid values return `400 VALIDATION_ERROR`. Stable ordering adds `id` as a final tiebreaker.
- All timestamps are ISO-8601 UTC strings; calendar dates are `YYYY-MM-DD`. Date ranges in analytics are inclusive UTC dates.
- IDs are UUIDs. Issue DTOs include both `id` and the immutable display `identifier` (e.g. `DEV-101`), plus `projectKey`/`number` where useful.

### 2.3 Status and error codes

| HTTP | `error.code` | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Zod validation failed (body/query/params), unknown field, invalid enum/date/pagination. `details` lists field issues. |
| 401 | `UNAUTHENTICATED` | Missing/invalid/expired/revoked session; invalid credentials return 401 with a generic message. |
| 403 | `FORBIDDEN` | Caller can see the resource/scope but their organization role or project role lacks the capability. |
| 403 | `DEMO_RESTRICTED` | Demo user attempted a blocked action; `message` explains the demo is read-only for that action. |
| 404 | `NOT_FOUND` | Missing record **or** record outside caller's organizations/visible projects; resources are never confirmed across tenants. |
| 409 | `CONFLICT` | Duplicate email/project key/label name, duplicate membership, or another uniqueness conflict. |
| 413 | `PAYLOAD_TOO_LARGE` | Request body exceeds the JSON size limit (default 100 kb). `details.fieldErrors.body` explains the limit. |
| 409 | `PROJECT_ARCHIVED` | Mutation attempted on an archived project. |
| 409 | `SPRINT_STATE_INVALID` | Sprint action is illegal for its current state (e.g., second active sprint, editing completed sprint, starting non-Planned). |
| 422 | `INVALID_TRANSITION` | Kanban transition edge not allowed; `details.allowed` lists valid targets. |
| 422 | `BUSINESS_RULE` | Other rule violation (e.g., removing the last Owner, adding a non-member as assignee, invalid date logic not expressible in schema). |
| 429 | `RATE_LIMITED` | Rate limit exceeded; `Retry-After` and `details.retryAfterSeconds` provided. |
| 503 | `SERVICE_UNAVAILABLE` | Database/dependency unavailable, or demo requested while seed is missing (`DEMO_UNAVAILABLE` details). |
| 500 | `INTERNAL_ERROR` | Unexpected failure; generic message, logged with request ID. |

Validation failures never partially mutate data. Failed writes do not create activity events or notifications.

### 2.4 Validation and ownership fields

All inputs are validated with shared Zod schemas. Server-derived fields are never accepted from clients: `reporterId`, issue `number`/`identifier`, `organizationId` on create where derived from a parent, actor IDs, `isDemo`, `isSeeded`, `completedAt`, counters, and role/owner fields outside dedicated endpoints. Unknown fields are rejected with `400 VALIDATION_ERROR`.

### 2.5 Permissions notation

- **Public** — no session required.
- **Auth** — valid session required.
- **Org member** — caller is a member of the organization in the path.
- **Owner/Admin**, **Manager+** — organization role requirements.
- **Project read** — Owner/Admin in the project's organization, or an explicit `ProjectMember`.
- **Project write** — Project read plus project-member role Manager or Developer, or org Owner/Admin.
- **Project manage** — Project read plus project-member role Manager, or org Owner/Admin.
- Owner/Admin do not need explicit `ProjectMember` rows to access projects, but assignees must be explicit project members.

## 3. Authentication and session endpoints

Cookie: `devtrack_session` (configurable name), `HttpOnly`, `Secure` in production, `SameSite=Lax`, host-only, `Path=/api`. Session lifetime: 7 days sliding, 30-day family cap.

| Method | Path | Access | Request | Success | Errors / notes |
|---|---|---|---|---|---|
| POST | `/api/auth/register` | Public | `{ name, email, password, organizationName? }` — name 1–100, valid email normalized lowercase, password 8–72 chars (compromise-resistant rules), org name 1–100 optional | `201 { data: { user, memberships, unreadCount } }` + session cookie | `400` validation; `409 CONFLICT` email exists. If `organizationName` supplied, user + org + Owner membership are created in one transaction. Does not auto-login demo users. |
| POST | `/api/auth/login` | Public | `{ email, password }` | `200 { data: { user, memberships, unreadCount } }` + cookie | `401 UNAUTHENTICATED` generic bad credentials; rate-limited by IP+email hash; demo user password login rejected. |
| POST | `/api/auth/demo` | Public | none | `200 { data: { user, memberships, unreadCount } }` + cookie for seeded demo user | Rate-limited; `503 SERVICE_UNAVAILABLE` code `DEMO_UNAVAILABLE` if demo seed missing/disabled. |
| POST | `/api/auth/refresh` | Valid session cookie | none | `200 { data: { user, memberships, unreadCount } }` + rotated cookie | `401` if missing/invalid/expired/revoked; reuse of a rotated token revokes the family. |
| POST | `/api/auth/logout` | Session cookie (optional) | none | `204`, clears cookie, revokes family | Idempotent success even if already signed out. |
| GET | `/api/auth/me` | Auth | none | `200 { data: { user, memberships, unreadCount } }` | `401` if session invalid. `user` has id/name/email/isDemo; memberships include org id/name/slug/isDemoWorkspace/role. No password/token hashes. |
| PATCH | `/api/auth/me` | Auth | `{ name }` | `200 { data: { user, memberships, unreadCount } }` | `400` validation. Profile name only in MVP. |

`User` DTO: `{ id, name, email, isDemo, createdAt }`. `Membership` DTO: `{ organizationId, organizationName, organizationSlug, isDemoWorkspace, role }`.

**Implementation notes (Steps 4–5):**
- Registration with optional `organizationName` creates the user, organization and initial `OWNER` membership in one transaction (Step 5). The auth payload returns the created membership immediately; duplicate email rolls the whole transaction back.
- `POST /api/auth/demo` returns `503 DEMO_UNAVAILABLE` when no seeded demo user exists or `DEMO_MODE_ENABLED=false`; it returns `200` with a session when the demo user is seeded (Step 12).
- Password hashing uses Node `crypto.scrypt` (`scrypt$v1$32768$8$1$<salt>$<hash>`, 32 MiB, ~284 ms per hash/verify on the development machine). Login performs a dummy verify for missing/demo accounts so timing does not reveal account existence.
- Unsafe requests (`POST`/`PUT`/`PATCH`/`DELETE`) with a present `Origin` outside `APP_ORIGIN` return `403 FORBIDDEN`; requests without `Origin` (curl/tests) and allowlisted origins proceed. Rate limits use atomic PostgreSQL `RateLimitBucket` upserts keyed by `v1:<scope>:<sha256(identifier)>`; raw IPs/emails are never stored.
- Auth rate limits (defaults, tunable via `RATE_LIMIT_WINDOW_MS` and `LOGIN/REGISTER/REFRESH/DEMO_RATE_LIMIT_MAX`): register 30 / 15 min per IP; refresh 30 / 15 min per IP; login 20 / 15 min per IP; demo 20 / 15 min per IP. `429` responses include `Retry-After` and `details.retryAfterSeconds`.

## 4. Organizations, members and labels

| Method | Path | Access | Request / rules | Success | Errors |
|---|---|---|---|---|---|
| GET | `/api/organizations` | Auth | Caller's memberships, ordered by name | `200 { data: Membership[] }` | `401` |
| POST | `/api/organizations` | Auth | `{ name }` → slug generated; creator becomes `OWNER` in transaction; user must not already have an org with same slug (append suffix) | `201 { data: OrganizationDetail }` | `400` |
| GET | `/api/organizations/:id` | Org member | Detail with caller role/capabilities and summary counts | `200 { data: { id, name, slug, isDemoWorkspace, createdAt, role, capabilities, counts } }` | `404` non-member |
| PATCH | `/api/organizations/:id` | Owner/Admin | `{ name? }`; demo guard blocks | `200 { data: OrganizationDetail }` | `403`, `403 DEMO_RESTRICTED`, `404` |
| GET | `/api/organizations/:id/members` | Org member | Roster with user summary, role, joinedAt; ordered by name | `200 { data: Member[] , meta }` | `404` non-member |
| POST | `/api/organizations/:id/members` | Owner/Admin | `{ email, role }` where role is ADMIN/MANAGER/DEVELOPER/VIEWER, or OWNER only when the caller is an Owner; target must be an existing registered user; demo guard blocks | `201 { data: Member }` | `404` no user with email; `409` already member; `403` Admin trying OWNER; `403 DEMO_RESTRICTED` |
| PATCH | `/api/organizations/:id/members/:userId` | Owner/Admin | `{ role }`; only Owner can grant/revoke OWNER; cannot demote last Owner; demo guard blocks | `200 { data: Member }` | `403 FORBIDDEN`; `422 BUSINESS_RULE` last Owner; `404` |
| DELETE | `/api/organizations/:id/members/:userId` | Owner/Admin | Transaction: remove project memberships in org, unassign issues, delete membership; cannot remove last Owner; removing an Owner requires caller Owner; demo guard blocks | `204` | `403`, `422 BUSINESS_RULE`, `404` |
| GET | `/api/organizations/:id/labels` | Org member | All labels for org, ordered by name | `200 { data: Label[] }` | `404` |
| POST | `/api/organizations/:id/labels` | Manager+ | `{ name, color }` (`#RRGGBB`); unique name per org; demo guard blocks | `201 { data: Label }` | `409` duplicate; `403` |
| PATCH | `/api/labels/:id` | Manager+ in label org | `{ name?, color? }`; demo guard blocks | `200 { data: Label }` | `409`, `403`, `404` |
| DELETE | `/api/labels/:id` | Manager+ in label org | Detaches from issues (cascade join rows); demo guard blocks | `204` | `403`, `404` |

`Member` DTO: `{ userId, name, email, role, joinedAt }`. `Label` DTO: `{ id, name, color, createdAt, updatedAt }`. Organization-level management actions are not written to issue Activity in the MVP (Activity is issue/project work history); this is recorded as a known scope choice.

**Implementation notes (Step 5):**
- Shared RBAC lives in `@devtrack/shared/rbac` (dependency-free subpath so the web bundle does not pull in Zod): organization capabilities, project capabilities, visibility rules and DTO flag helpers. Organization/member Zod schemas and DTOs live in `@devtrack/shared/organizations`.
- Organization names are trimmed and validated 1–100 chars. Slugs are generated from the name (lowercase, accents stripped, non-alphanumeric runs collapsed to `-`, max 60 chars, empty fallback `organization`), with `-2`, `-3`, … appended on collision. `PATCH /api/organizations/:id` changes the display name only and keeps the slug stable.
- Organization routes resolve membership from `:id` first: non-members and unknown organizations both receive `404 NOT_FOUND`. A member lacking the required capability receives `403 FORBIDDEN`.
- `GET /api/organizations/:id` counts all organization members and all organization projects (including archived) and returns `capabilities: { canUpdate, canManageMembers, canManageOwners, canCreateProject, canManageLabels }`.
- Member email lookup is normalized lowercase. Adding an unknown email returns `404 NOT_FOUND`; an existing member returns `409 CONFLICT`. Only an Owner may add an `OWNER` or change/remove an Owner; an Admin attempting those receives `403 FORBIDDEN`. Role changes and removals lock the organization row inside the transaction so concurrent requests cannot leave zero Owners; demoting or removing the last Owner returns `422 BUSINESS_RULE`.
- Member removal deletes that user's `ProjectMember` rows for projects in this organization, sets `Issue.assigneeId = null` for their issues in this organization, then deletes the membership; comments and other history are retained. Other organizations' memberships/assignments are untouched.
- Project authorization primitives (`requireProjectAccess`, `resolveProjectAccess`, `resolveAccessibleProjectIds`) enforce Owner/Admin all-project visibility and explicit `ProjectMember` visibility for Manager/Developer/Viewer; project routes wire these guards in Step 6.
- Demo-write restrictions (`403 DEMO_RESTRICTED`) are deferred to Step 12 when the shared demo workspace seed exists; Step 5 routes have no demo guard yet because no demo organizations are seeded before then.
- Route metadata for OpenAPI generation is declared in `apps/server/src/openapi/route-metadata.ts`; full OpenAPI 3.1 document generation is Step 11.

**Implementation notes (Step 6 labels):**
- Shared label Zod schemas and `LabelDto` live at `@devtrack/shared/labels`: `name` is trimmed and 1–40 chars; `color` must be an exact `#RRGGBB` value (hex digits case-insensitive); create/update bodies are strict and reject unknown fields such as a client-supplied `organizationId`.
- `GET /api/organizations/:id/labels` requires organization membership and returns labels ordered by `name ASC, id ASC`; non-members and unknown organizations return `404 NOT_FOUND`. `POST` additionally requires Manager+ (`org:manageLabels`), and duplicate names within an organization return `409 CONFLICT` (the same name is allowed in another organization).
- `PATCH /api/labels/:id` and `DELETE /api/labels/:id` load the label first, derive its `organizationId` from the row, then verify the caller's membership and Manager+ capability in that organization. Missing labels, non-members, and cross-tenant label IDs all return `404 NOT_FOUND`; members lacking the capability receive `403 FORBIDDEN`. An empty label update is a no-op returning the current label. Delete hard-deletes the label and cascades only `IssueLabel` join rows; issues remain.
- Demo-write restrictions on label mutations are deferred to Step 12.

## 5. Projects

| Method | Path | Access | Request / rules | Success | Errors |
|---|---|---|---|---|---|
| GET | `/api/projects` | Auth | Query: `organizationId` (required), `status?`, `q?`, `includeArchived?` (default false), `page?`, `pageSize?`, `sort?` (`name|createdAt|targetDate|updatedAt`), `order?`. Returns only projects caller can read (Owner/Admin all; others explicit memberships). | `200 { data: ProjectSummary[], meta }` | `400`; `404` org non-member |
| POST | `/api/projects` | Manager+ (org) | `{ organizationId, key, name, description?, status? (PLANNED|ACTIVE|ON_HOLD|COMPLETED; not ARCHIVED), startDate?, targetDate?, memberIds? }`; key uppercase 2–6 chars, immutable, unique per org; targetDate ≥ startDate; creator auto-added as project member; memberIds must be org members; demo guard blocks | `201 { data: ProjectDetail }` | `400`, `409` key exists, `404` org/member missing, `403` |
| GET | `/api/projects/:id` | Project read | Detail: fields, creator, members, progress + status counts, active sprint summary, capabilities | `200 { data: ProjectDetail }` | `404` not visible |
| PATCH | `/api/projects/:id` | Project manage (restore: Owner/Admin) | `{ name?, description?, status? (non-ARCHIVED), startDate?, targetDate? }`. For a non-archived project: Project manage may edit. For an archived project: only Owner/Admin may send a sole `{ status: <non-archived> }` change to restore it (clears `archivedAt`); any other edit returns `409 PROJECT_ARCHIVED`; demo guard blocks. | `200 { data: ProjectDetail }` | `409 PROJECT_ARCHIVED`, `403`, `404` |
| DELETE | `/api/projects/:id` | Owner/Admin | Soft archive (`status=ARCHIVED`, `archivedAt=now`); idempotent, including when already archived; demo guard blocks | `204` | `403`, `404` |
| GET | `/api/projects/:id/members` | Project read | Project members (explicit `ProjectMember` rows) with user summary and addedAt | `200 { data: ProjectMember[] }` | `404` |
| POST | `/api/projects/:id/members` | Project manage | `{ userIds: string[] }` (1–50 UUIDs); each must be an org member; transaction; users already in the project are ignored idempotently and all requested rows are returned; demo guard blocks | `201 { data: ProjectMember[] }` | `404` user not in org, `403`, `404` |
| DELETE | `/api/projects/:id/members/:userId` | Project manage | Transaction: unassign their issues in this project; remove membership; project creator cannot be removed; demo guard blocks | `204` | `422 BUSINESS_RULE` creator, `403`, `404` |

`ProjectSummary`: `{ id, key, name, description, status, startDate, targetDate, archivedAt, createdAt, updatedAt, progress: { totalIssues, doneIssues, percent }, activeSprint: { id, name, endDate } | null, memberCount }`.
`ProjectDetail` extends summary with `createdBy`, `members`, `statusCounts: Record<IssueStatus, number>`, `capabilities: { canEdit, canManageMembers, canArchive, canRestore, canCreateIssue, canManageSprints, canManageLabels }`.

**Progress calculation:** `doneIssues / totalIssues` over non-deleted issues in the project; `percent` rounded to nearest integer; zero issues → `{ totalIssues: 0, doneIssues: 0, percent: 0 }`.

**Implementation notes (Step 6 projects):**
- Shared project schemas, progress helpers and DTO types live at `@devtrack/shared/projects` (root `@devtrack/shared` remains dependency-free). Project keys are not trimmed or transformed: they must match `^[A-Z][A-Z0-9]{1,5}$` exactly, are immutable after creation, and are unique per organization; duplicate keys in the same organization return `409 CONFLICT`, while the same key in another organization is allowed. Names are trimmed 1–120 chars; descriptions are trimmed and limited to 2000 chars; dates use valid calendar `YYYY-MM-DD` values. Create/update bodies are strict and reject unknown or immutable fields (`key`, `organizationId`, `createdById`, `archivedAt`, `memberIds` on PATCH).
- `GET /api/projects` defaults to `page=1`, `pageSize=20` (max 100), default sort `updatedAt DESC` (explicit `sort=name` defaults to `ASC`, other sorts to `DESC`), with `id ASC` as the deterministic tiebreaker. `includeArchived` defaults to false and excludes archived projects; `q` matches name or key case-insensitively. Organization non-members receive `404 NOT_FOUND`. `meta` is `{ page, pageSize, total, totalPages }` (`totalPages` is 0 for an empty result).
- `POST /api/projects` requires Manager+ in the target organization. Creator and `memberIds` are validated against organization membership inside the transaction; any non-member returns `404 NOT_FOUND` and rolls back creation. The creator is automatically added as an explicit `ProjectMember`; initial status defaults to `PLANNED`.
- `PATCH /api/projects/:id` edits an active project with Project manage capability. The final merged date pair is checked and a `targetDate < startDate` result returns `422 BUSINESS_RULE`; schema-level invalid date pairs return `400 VALIDATION_ERROR`. Null `startDate`/`targetDate` clears the date. Archived projects reject every mutation with `409 PROJECT_ARCHIVED` except a sole `{ "status": "<non-ARCHIVED>" }` body from an Owner/Admin, which restores the project and clears `archivedAt`; a Manager attempting that restore receives `403 FORBIDDEN`. `DELETE /api/projects/:id` requires Owner/Admin, sets `status=ARCHIVED` and `archivedAt`, and is idempotent for already archived projects.
- Project detail aggregates real non-deleted issues (`deletedAt IS NULL`): `statusCounts` always has all five `IssueStatus` keys, `progress` derives from those counts, and `activeSprint` is the project's `ACTIVE` sprint summary `{ id, name, endDate }` or `null`. `memberCount` counts explicit `ProjectMember` rows only. Creator summary shape is `{ id, name, email }`; project member shape is `{ userId, name, email, addedAt }`, ordered by user name then userId.
- `GET /api/projects/:id/members` requires Project read. `POST /api/projects/:id/members` requires Project manage, validates 1–50 UUIDs all belonging to the project organization in a transaction, ignores existing memberships idempotently, and returns the rows for all requested user IDs in request order (`201`). `DELETE /api/projects/:id/members/:userId` checks the creator guard (`422 BUSINESS_RULE`), then transactionally unassigns that user's issues in this project only (`assigneeId=null`) and deletes the membership; missing membership/project returns `404 NOT_FOUND`. Archived projects reject member mutations with `409 PROJECT_ARCHIVED`.
- Project detail `capabilities` uses exactly the seven keys listed above. Archived projects report read-only flags (`canEdit`, `canManageMembers`, `canArchive`, `canCreateIssue`, `canManageSprints` false) with `canRestore` true only for Owner/Admin; `canManageLabels` reflects the organization-level Manager+ capability.
- Demo-write restrictions (`403 DEMO_RESTRICTED`) on project and member mutations are deferred to Step 12; mutating-route rate-limit buckets are deferred until the full mutating route set exists (Steps 7–11).

## 6. Issues, board and transitions

### 6.1 Endpoints

| Method | Path | Access | Request / rules | Success | Errors |
|---|---|---|---|---|---|
| GET | `/api/issues` | Auth + project/org scope | Query: `projectId?` or `organizationId?` (at least one; both must agree), `q?`, `status?` (comma-separated or repeated), `priority?`, `type?`, `assigneeId?` (UUID or `unassigned`), `sprintId?` (UUID, `none`, or `active`), `labelIds?` (comma-separated; AND semantics), `sort?` (`createdAt|updatedAt|priority|dueDate|number`), `order?` (`asc|desc`), `page?`, `pageSize?`. Scope limited to accessible projects; soft-deleted excluded. | `200 { data: IssueSummary[], meta }` | `400`; `404` if project not visible/org non-member |
| POST | `/api/issues` | Project write | `{ projectId, title, description?, type, priority, status? (non-Done, default BACKLOG), assigneeId?, sprintId?, labelIds?, dueDate?, estimate? }`; reporter = actor; assignee project member; sprint same project; labels same org; project not archived; demo guard allows | `201 { data: IssueDetail }` | `400`, `404` reference not visible, `409 PROJECT_ARCHIVED`, `422 BUSINESS_RULE` assignee not project member, `403` |
| GET | `/api/issues/:id` | Project read | Detail with project, reporter, assignee, labels, sprint, `capabilities`, `allowedTransitions` | `200 { data: IssueDetail }` | `404` (including soft-deleted) |
| PATCH | `/api/issues/:id` | Project write | Editable: `title?, description?, type?, priority?, assigneeId? (null allowed), sprintId? (null allowed), labelIds?, dueDate? (null allowed), estimate? (null allowed)`. `status`, `reporterId`, `number`, `projectId` rejected. Records field-diff activity, assignment notification, snapshot update when estimate/sprint changes. Demo guard allows. | `200 { data: IssueDetail }` | `400`; `409 PROJECT_ARCHIVED`; `422 BUSINESS_RULE`; `403`; `404` |
| DELETE | `/api/issues/:id` | Owner/Admin | Soft delete (`deletedAt=now`), activity `issue_deleted`, active-sprint snapshot update; demo guard blocks | `204` | `403`, `404`, `409 PROJECT_ARCHIVED` |
| POST | `/api/issues/:id/transitions` | Project write | `{ toStatus }`; matrix validation; same-state no-op; updates `status`/`completedAt`; writes `status_changed` activity and upserts today's active-sprint snapshot atomically; demo guard allows | `200 { data: IssueDetail }` | `400 VALIDATION_ERROR`; `422 INVALID_TRANSITION` with `details.allowed`; `409 PROJECT_ARCHIVED`; `403`; `404` |
| GET | `/api/projects/:id/board` | Project read | Query: `sprint?` (`active|backlog|<sprintId>`), default all issues in project. Returns `{ columns: { BACKLOG: IssueCard[], TODO: ..., IN_PROGRESS: ..., IN_REVIEW: ..., DONE: ... }, meta: { counts, doneTruncated, sprintFilter } }`. Done column capped to 50 most recently completed; other columns ordered priority (Urgent→Low), then updatedAt desc, id. | `200 { data: Board }` | `400`; `404` |
| GET | `/api/projects/:id/activity` | Project read | `page?`, `pageSize?`; project-scoped activity newest first, includes actor, issue summary and `isSeeded` | `200 { data: ActivityItem[], meta }` | `404` |

`IssueCard`: `{ id, identifier, projectKey, number, title, type, status, priority, assignee: { id, name } | null, labels: Label[], dueDate, estimate, isOverdue }`.
`IssueSummary` adds `createdAt, updatedAt, completedAt`, `reporter` and `sprint: { id, name, status } | null`.
`IssueDetail` adds `description, project: { id, key, name, status }, reporter, sprint, deletedAt: null, capabilities: { canEdit, canTransition, canDelete, canComment }, allowedTransitions: IssueStatus[]`.

### 6.2 Transition matrix

| From | Allowed targets |
|---|---|
| `BACKLOG` | `TODO` |
| `TODO` | `BACKLOG`, `IN_PROGRESS` |
| `IN_PROGRESS` | `TODO`, `IN_REVIEW` |
| `IN_REVIEW` | `IN_PROGRESS`, `DONE` |
| `DONE` | `IN_PROGRESS` (reopen; clears `completedAt`) |

Same state → `200` with unchanged issue and no activity. Any other target → `422 INVALID_TRANSITION`, including `details: { from, to, allowed }`. Reaching `DONE` always happens through this endpoint; new issues cannot start as Done.

### 6.3 Examples

```jsonc
// POST /api/issues/:id/transitions  (invalid)
// → 422
{
  "error": {
    "code": "INVALID_TRANSITION",
    "message": "Cannot move an issue from TODO to DONE.",
    "details": { "from": "TODO", "to": "DONE", "allowed": ["BACKLOG", "IN_PROGRESS"] },
    "requestId": "req_01..."
  }
}
```

```jsonc
// GET /api/projects/:id/board  (abridged)
{
  "data": {
    "columns": {
      "BACKLOG": [/* IssueCard[] */],
      "TODO": [],
      "IN_PROGRESS": [],
      "IN_REVIEW": [],
      "DONE": []
    },
    "meta": { "counts": { "BACKLOG": 12, "TODO": 5, "IN_PROGRESS": 4, "IN_REVIEW": 2, "DONE": 18 }, "doneTruncated": false, "sprintFilter": "all" }
  }
}
```

**Implementation notes (Step 7):**
- Shared issue constants, strict Zod schemas, transition matrix/helper, priority rank/compare helper, DTO types and overdue/board helpers live at `@devtrack/shared/issues`; the root `@devtrack/shared` entry remains dependency-free. Create/update/list/board/activity bodies and queries are strict and reject unknown fields; `IssueCapabilitiesDto` and `getIssueCapabilities` live in `@devtrack/shared/rbac`.
- **Identifiers:** `POST /api/issues` allocates the per-project number inside the creation transaction with `UPDATE "Project" SET "issueCounter" = "issueCounter" + 1 WHERE "id" = ... RETURNING "issueCounter"`. Concurrent creates serialize on that row lock and never produce duplicate numbers; `identifier` is `${project.key}-${issue.number}`. Soft deletion never decrements the counter or reuses a number, including after project archive/restore. Reference validation runs before the short increment/insert path; any failure rolls back the transaction, including the counter increment.
- **Create rules:** `organizationId` is derived from the project and `reporterId` from the authenticated actor; the strict body rejects client-supplied `organizationId`, `reporterId`, `number`, and unknown fields. `title` is trimmed 1–200 chars; `description` is trimmed up to 20,000 chars and defaults to `""`; `type` and `priority` are required enums; `status` defaults to `BACKLOG` and accepts only `BACKLOG|TODO|IN_PROGRESS|IN_REVIEW` (never `DONE`); `dueDate` is a valid calendar `YYYY-MM-DD`; `estimate` is an integer 0–100 or `null`. Archived projects return `409 PROJECT_ARCHIVED`. Assignee must have an explicit `ProjectMember` row: an organization member without project membership returns `422 BUSINESS_RULE`, while a missing or cross-organization user returns `404 NOT_FOUND`. Sprint must belong to the same project and organization; every label must belong to the project organization. Invalid or cross-tenant project/sprint/label IDs return `404 NOT_FOUND` without leaking existence. On create, `issue_created` activity is inserted with metadata `{ identifier, title, status, priority, type }` and `isSeeded: false`; if the initial assignee is another non-actor user, an `issue_assigned` notification is inserted in the same transaction.
- **Update rules:** `PATCH /api/issues/:id` requires `project:editIssue` and rejects archived projects with `409 PROJECT_ARCHIVED`. The strict body accepts only `title`, `description`, `type`, `priority`, `assigneeId` (`null` clears), `sprintId` (`null` clears), `labelIds`, `dueDate` (`null` clears), and `estimate` (`null` clears); `status`, `reporterId`, `number`, `projectId`, `organizationId`, and unknown fields return `400 VALIDATION_ERROR`. An empty body or a patch with no effective field changes returns `200` with the current detail and writes no activity. A changed update writes one `issue_updated` activity with metadata `{ identifier, changes: { <field>: { from, to } } }`, using sorted label ID arrays for `labelIds`; label joins are replaced transactionally only when the label set changes. Assignment notifications are created only when `assigneeId` changes to a different non-actor user; clearing or self-assigning does not notify. Reference validation errors are the same as create, and failed updates leave the issue, labels, activity and notifications unchanged.
- **Delete and detail:** `DELETE /api/issues/:id` requires `project:deleteIssue` (Owner/Admin), rejects archived projects with `409 PROJECT_ARCHIVED`, sets `deletedAt` and writes `issue_deleted` activity with metadata `{ identifier, title }` in one transaction, and returns `204`. Hard delete is not exposed; repeated, missing or soft-deleted deletes/details return `404 NOT_FOUND`. `GET /api/issues/:id` requires project read, returns `404` for soft-deleted issues, and includes `capabilities` reflecting role, explicit project membership and archived state, plus `allowedTransitions` from the matrix above. Archived projects remain readable (`GET` detail/board/activity) while all issue mutations return `409 PROJECT_ARCHIVED`; `allowedTransitions` is informational until the Step 8 transition endpoint exists.
- **List query:** `projectId` or `organizationId` is required; when both are supplied they must refer to the same organization or the response is `400 VALIDATION_ERROR`. Unknown or non-member project/organization scopes return `404 NOT_FOUND`; organization scope only includes projects visible to the caller (`Owner`/`Admin` all projects, others explicit memberships). Soft-deleted issues are always excluded. Defaults are `page=1`, `pageSize=20` (max 100), `sort=createdAt`, and `order=desc` for `createdAt`/`updatedAt` or `asc` for `priority`/`dueDate`/`number`; an explicit `order` overrides the default. `id ASC` is the deterministic tiebreaker for every sort. `sort=priority` uses semantic rank `URGENT → HIGH → MEDIUM → LOW` (matching the database enum declaration order), not alphabetical order; `dueDate` sorts nulls last for both orders. `status` accepts comma-separated and/or repeated values with deduplication; `labelIds` uses AND semantics and accepts comma-separated UUIDs; `q` matches title/description case-insensitively and exact `KEY-number` identifiers; `assigneeId` accepts a UUID or `unassigned`; `sprintId` accepts a UUID, `none`, or `active`. `meta` is `{ page, pageSize, total, totalPages }` with `totalPages: 0` when `total` is 0; pages beyond the last return `200` with an empty `data` array and unchanged totals.
- **Board:** `GET /api/projects/:id/board` requires project read. `sprint=active` resolves the project's `ACTIVE` sprint; when none exists the board returns all five empty columns, zero counts and `sprintFilter: 'active'`. `sprint=backlog` filters to `sprintId IS NULL`; an explicit sprint UUID must belong to the same project/organization or returns `400 VALIDATION_ERROR`; default returns all non-deleted project issues with `sprintFilter: 'all'`. Non-Done columns are ordered by semantic priority (`URGENT` first), then `updatedAt DESC`, then `id ASC`. `DONE` is ordered by `completedAt DESC` (nulls last), `updatedAt DESC`, `id ASC` and capped at 50 cards; `doneTruncated` is true when more than 50 matching Done issues exist. `meta.counts` always reports totals for all matching non-deleted issues (not the capped column length). `IssueCard` contains exactly `{ id, identifier, projectKey, number, title, type, status, priority, assignee, labels, dueDate, estimate, isOverdue }`; `isOverdue` is true only for non-Done issues with a `dueDate` before the current UTC date.
- **Project activity:** `GET /api/projects/:id/activity` requires project read, is scoped to the project organization and project, and returns newest-first `createdAt DESC, id DESC` with `page`/`pageSize` defaults and meta matching list pagination. Each item is `{ id, type, metadata, isSeeded, createdAt, actor: { id, name } | null }` plus `issue: { id, identifier, title }` when linked to an issue (including issues later soft-deleted). Archived projects remain readable. Issue comments and notification list/read routes are implemented in Step 9.
- **Deferred from Step 7:** status transitions (`POST /api/issues/:id/transitions`) are Step 8, so `PATCH /api/issues/:id` rejects `status` and the detail DTO exposes `allowedTransitions` only; active-sprint snapshot updates on issue writes are implemented in Step 10 (see §8 implementation notes); demo-write restrictions (`403 DEMO_RESTRICTED`) and mutating-route rate-limit buckets remain deferred (Steps 12 and 11 respectively).

**Implementation notes (Step 8):**
- **Schema and single write path:** `transitionIssueSchema` is a strict `{ toStatus }` body accepting any of the five `IssueStatus` values and rejecting missing/invalid enum values and unknown fields with `400 VALIDATION_ERROR`. It is exported from `@devtrack/shared/issues`; the root `@devtrack/shared` entry remains dependency-free. `updateIssueSchema` explicitly rejects `status` and returns the field message `Issue status cannot be changed with PATCH; use POST /api/issues/:id/transitions.`, so status mutation exists only through the transition endpoint. Transition validation reuses the shared `ISSUE_TRANSITION_MATRIX`, `getIssueAllowedTransitions` and `isAllowedIssueTransition` helpers.
- **Access and errors:** `POST /api/issues/:id/transitions` requires authentication, a valid UUID `:id` and `project:transitionIssue` (Project write). Owner/Admin/Manager/Developer with project visibility are allowed; Viewer receives `403 FORBIDDEN`. Missing, soft-deleted, cross-tenant or invisible-project issues return `404 NOT_FOUND` without confirming existence. Archived projects return `409 PROJECT_ARCHIVED` both before and inside the transaction. Errors use the standard envelope with `requestId` matching `X-Request-Id`; `InvalidTransitionError` maps to `422 INVALID_TRANSITION` with message `Cannot move an issue from <FROM> to <TO>.` and `details: { from, to, allowed }`, where `allowed` comes from the shared matrix.
- **Atomic transition behavior:** Inside one Prisma interactive transaction the service re-reads the non-deleted issue with a row lock (`SELECT ... FROM "Issue" WHERE "id" = ... AND "deletedAt" IS NULL FOR UPDATE`) and re-reads its project. Concurrent transitions serialize on the issue row, so a later request reads the committed status/activity instead of writing stale state. Same-state requests return `200` with a fresh `IssueDetail` and perform no mutation, no activity insert and no `updatedAt` change. Disallowed transitions write nothing and roll back. Allowed transitions update `status`, set `updatedAt`, set `completedAt` to the transition timestamp when moving to `DONE` (reopening `DONE → IN_PROGRESS` and every other non-Done state store `null`), insert a `status_changed` activity with metadata `{ from, to }`, `isSeeded: false` and actor = caller, then return the fresh `IssueDetail` with matrix-driven `allowedTransitions`.
- **Board and deferred work:** `GET /api/projects/:id/board` reflects transitions immediately through persisted status and `completedAt` ordering in the Done column. The transition transaction also upserts today's snapshot for the issue's active sprint (Step 10). Demo-write restrictions (`403 DEMO_RESTRICTED`) remain deferred to Step 12, mutating-route rate-limit buckets remain deferred to Step 11, and route metadata for the transition endpoint was added to `apps/server/src/openapi/route-metadata.ts` ahead of Step 11 OpenAPI generation.

**Implementation notes (Step 9):**
- **Shared contracts:** `@devtrack/shared/comments` exports `createCommentSchema`, `commentListQuerySchema`, `commentBodySchema`, `COMMENT_BODY_MAX_LENGTH` and `CommentDto`; `@devtrack/shared/notifications` exports `notificationListQuerySchema`, `notificationIdParamsSchema`, `markAllNotificationsReadSchema`, `NotificationDto` and response types. All bodies, params and queries are strict and reject unknown fields; the root `@devtrack/shared` entry remains dependency-free. Comment bodies are trimmed plain text, 1–5000 characters, with control characters other than tab/newline/carriage return rejected; HTML-looking text is stored literally, never interpreted. Notification list queries accept `unreadOnly=true|false`, UUID `organizationId`, `page`/`pageSize` (default 1/20, max 100); read-all accepts only optional UUID `organizationId`.
- **Comments:** `GET /api/issues/:id/comments` requires project read via the shared issue guard: missing, soft-deleted, cross-tenant and invisible-project issues return `404 NOT_FOUND`; archived projects remain readable. Results are scoped to the issue and organization, ordered `createdAt ASC, id ASC`, and paginated with `meta: { page, pageSize, total, totalPages }` (`totalPages: 0` when empty; pages past the end return `200` with an empty array and unchanged totals). `POST /api/issues/:id/comments` requires `project:comment` (Viewer `403 FORBIDDEN`), validates the body before the service, and returns `400 VALIDATION_ERROR` for missing/empty/whitespace/too-long/non-string/control-character bodies and unknown fields. Archived projects return `409 PROJECT_ARCHIVED`. The write is one Prisma interactive transaction that locks the non-deleted issue row (`SELECT ... FOR UPDATE`), re-checks the project archived state, inserts the comment with `isSeeded: false`, writes `comment_added` activity with actor = caller and metadata `{ identifier, commentId, preview }` (`preview` is whitespace-collapsed text capped at 140 characters), and inserts `comment_added` notifications to the reporter, assignee and distinct other commenters, excluding the actor and deduplicating recipients. Any failure rolls back comment, activity and notifications together.
- **Issue activity:** `GET /api/issues/:id/activity` requires project read and uses the same issue visibility/tenant rules (`404` for missing, soft-deleted, cross-tenant or invisible issues) and pagination as project activity. It is scoped to the issue and organization, ordered `createdAt DESC, id DESC`, reuses the `ActivityItemDto` shape `{ id, type, metadata, isSeeded, createdAt, actor: { id, name } | null, issue?: { id, identifier, title } }`, and does not change `GET /api/projects/:id/activity`. Seeded events preserve `isSeeded: true`.
- **Notifications:** All notification endpoints require authentication and are strictly scoped to the caller's `userId`. `GET /api/notifications` supports `unreadOnly`, `organizationId` and pagination, returns newest-first `NotificationDto` items with linked actor/issue/project context (`null` when absent), and includes `meta.unreadCount` as the caller's total unread count across all organizations (independent of list filters). `GET /api/notifications/unread-count` returns `{ data: { unreadCount } }`. `PATCH /api/notifications/:id/read` updates only a notification owned by the caller; missing or other users' IDs return `404 NOT_FOUND`, and repeated calls are idempotent, preserving the original `readAt`. `POST /api/notifications/read-all` marks only the caller's unread notifications read (optionally within one `organizationId`) and returns `{ data: { updatedCount } }`.
- **Deferred from Step 9:** Demo-write restrictions (`403 DEMO_RESTRICTED`) and demo read-only rules remain Step 12; mutating-route rate-limit buckets remain Step 11; generated OpenAPI remains Step 11 (route metadata was added for all Step 9 endpoints). No Prisma migration was needed; the existing `Comment`, `Activity` and `Notification` schema met the requirements.

## 7. Comments, activity and notifications

| Method | Path | Access | Request / rules | Success | Errors |
|---|---|---|---|---|---|
| GET | `/api/issues/:id/comments` | Project read | `page?`, `pageSize?` (max 100); ordered oldest→newest (`createdAt ASC, id ASC`); meta includes total. | `200 { data: Comment[], meta }` | `404` |
| POST | `/api/issues/:id/comments` | Project write | `{ body }` 1–5000 chars trimmed non-empty; plain text; project not archived; demo guard allows. Transaction inserts comment, `comment_added` activity, notifications to reporter/assignee/other commenters excluding actor, deduplicated by user. | `201 { data: Comment }` | `400`, `409 PROJECT_ARCHIVED`, `403`, `404` |
| GET | `/api/issues/:id/activity` | Project read | `page?`, `pageSize?`; newest first (`createdAt DESC, id DESC`); DTO: `{ id, type, metadata, isSeeded, createdAt, actor: { id, name } | null, issue?: { id, identifier, title } }` | `200 { data: ActivityItem[], meta }` | `404` |
| GET | `/api/notifications` | Auth | `unreadOnly?`, `organizationId?`, `page?`, `pageSize?`; caller's notifications only, newest first; meta includes `unreadCount` | `200 { data: Notification[], meta }` | `400` |
| GET | `/api/notifications/unread-count` | Auth | none | `200 { data: { unreadCount } }` | `401` |
| PATCH | `/api/notifications/:id/read` | Recipient | Marks one read (idempotent); other users' IDs → 404 | `200 { data: Notification }` | `404` |
| POST | `/api/notifications/read-all` | Auth | Optional `{ organizationId? }`; marks only caller's unread notifications read | `200 { data: { updatedCount } }` | `400` |

`Comment`: `{ id, body, isSeeded, createdAt, author: { id, name, isDemo }, issueId }`. `Notification`: `{ id, type, title, body, readAt, isSeeded, createdAt, organizationId, actor: { id, name } | null, issue: { id, identifier, title } | null, project: { id, key, name } | null }`. Demo user may mark only their own notifications read.

## 8. Sprints

| Method | Path | Access | Request / rules | Success | Errors |
|---|---|---|---|---|---|
| GET | `/api/projects/:id/sprints` | Project read | Query `status?`; returns list and `meta.velocity: { averageCompletedPoints, completedSprintCount, sprints: [{ id, name, completedAt, completedPoints }] }` (last up to 6 completed) | `200 { data: SprintSummary[], meta }` | `400`, `401`, `404` |
| POST | `/api/sprints` | Project manage | `{ projectId, name, goal?, startDate, endDate }`; end ≥ start; created as PLANNED; project not archived; demo guard blocks | `201 { data: SprintDetail }` | `400`; `401`; `409 PROJECT_ARCHIVED`; `403`; `404` |
| GET | `/api/sprints/:id` | Project read | Detail + issues + metrics + `burndown` + capabilities | `200 { data: SprintDetail }` | `400`, `401`, `404` |
| PATCH | `/api/sprints/:id` | Project manage | PLANNED: `{ name?, goal?, startDate?, endDate? }` (validated). ACTIVE: `{ goal?, endDate? }` with endDate ≥ startDate and ≥ today. COMPLETED: `409 SPRINT_STATE_INVALID`. Demo guard blocks. | `200 { data: SprintDetail }` | `400`, `401`, `403`, `404`, `409 PROJECT_ARCHIVED`, `409 SPRINT_STATE_INVALID` |
| POST | `/api/sprints/:id/start` | Project manage | PLANNED only; no other ACTIVE sprint in project; startDate ≤ today; sets ACTIVE, `startedAt=now`, baseline `committedPoints`, initial snapshot, `sprint_started` activity. Demo guard blocks. | `200 { data: SprintDetail }` | `400`, `401`, `403`, `404`, `409 PROJECT_ARCHIVED`, `409 SPRINT_STATE_INVALID`, `422 BUSINESS_RULE` |
| POST | `/api/sprints/:id/complete` | Project manage | ACTIVE only; captures final snapshot before rollover, sets COMPLETED/`completedAt`/`completedPoints`, writes `sprint_completed`, clears `sprintId` on incomplete issues (status retained) in one transaction. Demo guard blocks. | `200 { data: SprintDetail }` | `409 SPRINT_STATE_INVALID`; `403`; `404` |

`SprintSummary`: `{ id, projectId, name, goal, status, startDate, endDate, startedAt, completedAt, committedPoints, completedPoints, issueCount, doneIssueCount, scopePoints, donePoints, completionPercent }`.
`SprintDetail` adds `createdBy`, `issues: IssueSummary[]`, `capabilities: { canEdit, canStart, canComplete }`, and `burndown`:

```jsonc
{
  "baselinePoints": 34,            // committedPoints at start for ACTIVE/COMPLETED sprints
  "scopePoints": 34,               // current ACTIVE scope; final snapshot scope for COMPLETED
  "completedPoints": 21,           // current Done points (ACTIVE) or stored completedPoints (COMPLETED)
  "remainingPoints": 13,
  "ideal": [{ "date": "2026-12-01", "remainingPoints": 34 }, /* ... to end date, 0 */],
  "actual": [{ "date": "2026-12-01", "scopePoints": 34, "completedPoints": 0, "remainingPoints": 34 }, /* up to today or completion; never future */]
}
```

**Burndown rules:** actual points come only from persisted `SprintSnapshot` rows (carry-forward for missing past days, no invention); ideal line is straight from baseline at start to zero at end and labelled separately. Completed sprints end at `completedAt` date. Active completion % = current Done points / current scope; completed completion % = `completedPoints / committedPoints` (both in points; counts displayed alongside). Velocity uses persisted `completedPoints`.

**Implementation notes (Step 10):**
- **Shared contracts:** `@devtrack/shared/sprints` exports strict `createSprintSchema`, `updateSprintSchema`, `sprintListQuerySchema` and `sprintIdParamsSchema`, nested `sprintNameSchema`/`sprintGoalSchema`, DTO types (`SprintSummaryDto`, `SprintDetailDto`, `SprintVelocityDto`, `SprintBurndownDto`, etc.), UTC calendar-date helpers, point-total/completion/velocity/burndown helpers and `getSprintAllowedUpdateFields`. `SprintCapabilitiesDto` and `getSprintCapabilities` live in `@devtrack/shared/rbac`; the root `@devtrack/shared` entry remains dependency-free. Bodies, params and queries are strict; ownership/server-derived fields (`organizationId`, `status`, `createdById`, `committedPoints`, `completedPoints`, timestamps) and unknown fields return `400 VALIDATION_ERROR`. Dates accept valid `YYYY-MM-DD` calendar dates; `createSprintSchema`/`updateSprintSchema` reject a schema-level `endDate < startDate` pair, and name is trimmed 1–100 chars (goal trimmed up to 500).
- **Access, errors and archived projects:** All sprint routes require authentication. List/detail require Project read (Owner/Admin in the organization or explicit Manage/Developer/Viewer project member); create/PATCH/start/complete require Project manage (Owner/Admin or explicit Manager member). Missing, invisible, out-of-tenant and cross-organization sprint/project IDs return `404 NOT_FOUND`; visible projects lacking the capability return `403 FORBIDDEN` (Developer/Viewer receive `403` on sprint mutations, and detail capabilities show `canEdit`/`canStart`/`canComplete` false for them). Archived projects remain readable by Project read callers, but create/PATCH/start/complete return `409 PROJECT_ARCHIVED` and detail capabilities report all false for everyone, including Owner/Admin. State conflicts (`PATCH` or actions on a `COMPLETED` sprint, second active sprint, starting a non-Planned sprint, completing a non-Active sprint, repeated start/complete) return `409 SPRINT_STATE_INVALID`; starting before `startDate` returns `422 BUSINESS_RULE`; merged date-pair and active-end-date violations from PATCH return `400 VALIDATION_ERROR` with `details.fieldErrors`; state-forbidden PATCH fields (for example `name`/`startDate` on an Active sprint) return `400 VALIDATION_ERROR`. Failed writes roll back and leave sprint data, snapshots and activity unchanged.
- **List and detail queries:** `GET /api/projects/:id/sprints` accepts only optional `status` (`PLANNED|ACTIVE|COMPLETED`); a status filter changes `data` only, never velocity. Sprints are ordered deterministically `startDate DESC, createdAt DESC, id ASC`. Summary metrics count non-deleted issues; `scopePoints`/`donePoints` sum non-null estimates (null counts as 0), `issueCount`/`doneIssueCount` count issues, and completion percent is `round(donePoints / scopePoints * 100)` for Planned/Active and `round(completedPoints / committedPoints * 100)` for Completed (0 when the denominator is 0). Completed `scopePoints` comes from the final stored snapshot (falling back to `committedPoints`), and `completedPoints` from the persisted sprint field. `meta.velocity` reads only `COMPLETED` sprints with `completedAt`, ordered `completedAt DESC, id ASC`, limited to the latest 6; `averageCompletedPoints` is the average of their persisted `completedPoints` (zero when none). `GET /api/sprints/:id` returns the sprint summary plus `createdBy: { id, name, email }`, non-deleted attached `issues` ordered `number ASC, id ASC` as `IssueSummary[]`, `capabilities` from role + explicit membership + status + archived state, and `burndown`.
- **Lifecycle:** `POST /api/sprints` derives `organizationId` from the project and `createdById` from the caller, creates a `PLANNED` sprint with `goal` defaulting to `""`, writes no snapshot/activity, and returns `201 SprintDetail`. `PATCH /api/sprints/:id` row-locks the sprint inside the transaction and re-checks the project archived state: a `PLANNED` sprint accepts any subset of `name`, `goal`, `startDate`, `endDate`; an `ACTIVE` sprint accepts only `goal` and `endDate`, with the final merged `endDate >= startDate` and `endDate >= today` (UTC); a `COMPLETED` sprint always returns `409 SPRINT_STATE_INVALID`; empty effective PATCH is a `200` no-op. `POST /api/sprints/:id/start` row-locks the sprint, re-checks archived/status/start date and that the project has no other `ACTIVE` sprint, computes baseline `committedPoints` as the current non-deleted scope points, sets `ACTIVE`/`startedAt=now`, upserts today's snapshot, and inserts a `sprint_started` activity (`actorId` = caller, `issueId = null`, metadata `{ sprintId, name }`, `isSeeded: false`) atomically. Concurrent starts race on the partial unique active-sprint index; the loser's unique-constraint error is mapped to `409 SPRINT_STATE_INVALID` and rolls back its snapshot/activity. `POST /api/sprints/:id/complete` row-locks and requires `ACTIVE`, captures/upserts the final snapshot before rollover, sets `COMPLETED`/`completedAt`/`completedPoints` (Done points at completion), writes `sprint_completed` activity (metadata includes `{ sprintId, name, committedPoints, completedPoints }`), and clears `sprintId` on non-Done non-deleted issues while retaining their status in the same transaction; Done issues remain attached for history. Completed sprints are immutable.
- **Snapshot service:** `syncActiveSprintSnapshots` runs inside the existing issue create, update (only when estimate/sprint actually changes), delete and transition transactions, only for referenced sprints currently `ACTIVE`, aggregating non-deleted issues (`scopePoints` = sum of non-null estimates, `completedPoints` = sum of estimates of `DONE` issues, `remainingPoints = scopePoints - completedPoints`). It upserts only the row for today's UTC `snapshotDate` (`capturedAt` = write time) via `(sprintId, snapshotDate)`; past snapshot rows are never updated, and no future rows are created. Same-state transitions and no-op issue patches do not touch snapshots. Snapshots for moves recalculate both the old and new sprint when applicable.
- **Burndown, carry-forward and velocity:** Actual points are built only from persisted snapshots filtered to `[startDate, today]` for Active sprints and ending at the `completedAt` UTC date for Completed sprints (never future); missing days between the first available snapshot and the end date carry the last snapshot forward. Planned sprints return an empty `actual` series. The separate ideal line runs from `baselinePoints` (`committedPoints ?? 0`) at `startDate` to `0` at `endDate` inclusive, with linear interpolation rounded to 2 decimals. For Active sprints, `scopePoints`/`completedPoints`/`remainingPoints` use current non-deleted issue totals (`remainingPoints = max(0, scope - completed)`); for Completed sprints they use the final snapshot/final `completedPoints` and `baselinePoints = committedPoints`. Velocity averages only persisted `completedPoints` of the latest up to six completed sprints and excludes Planned/Active sprints.
- **Deferred from Step 10:** Demo-write restrictions (`403 DEMO_RESTRICTED`) remain Step 12; generated OpenAPI and mutating-route rate-limit buckets remain Step 11 (route metadata was added for all six sprint endpoints in `apps/server/src/openapi/route-metadata.ts`). No Prisma migration was needed; the existing `Sprint`/`SprintSnapshot` schema, constraints and partial unique active-sprint index met the requirements.

## 9. Analytics

`GET /api/analytics/overview?organizationId=<uuid>&from=YYYY-MM-DD&to=YYYY-MM-DD`

- Access: caller must be an org member. `from`/`to` optional; defaults last 30 days ending today (UTC); both inclusive; `from <= to`; maximum span 366 days (400 otherwise). If only `to` given, `from = to − 29 days`.
- Project scope: Owner/Admin = all non-archived org projects; others = non-archived projects where explicit `ProjectMember`. All data is restricted to that scope.
- Response shape:

```jsonc
{
  "data": {
    "scope": { "organizationId": "...", "from": "2026-12-01", "to": "2026-12-30", "projectIds": ["..."], "projectCount": 5 },
    "projects": { "total": 5, "active": 4, "byStatus": { "PLANNED": 0, "ACTIVE": 4, "ON_HOLD": 1, "COMPLETED": 0 } },
    "issues": {
      "open": 61, "completed": 39, "total": 100,
      "createdInRange": 28, "completedInRange": 11
    },
    "distributions": {
      "byStatus": { "BACKLOG": 30, "TODO": 14, "IN_PROGRESS": 11, "IN_REVIEW": 6, "DONE": 39 },
      "byPriority": { "URGENT": 8, "HIGH": 24, "MEDIUM": 44, "LOW": 24 }
    },
    "workload": [
      { "assignee": { "id": "...", "name": "..." }, "openIssues": 5, "openPoints": 14 },
      { "assignee": null, "openIssues": 4, "openPoints": 9 }
    ],
    "sprint": {
      "active": { "id": "...", "projectId": "...", "projectName": "...", "name": "...", "endDate": "2027-01-08", "scopePoints": 34, "completedPoints": 21, "remainingPoints": 13, "completionPercent": 62 },
      "latestCompleted": { "id": "...", "name": "...", "completedAt": "...", "committedPoints": 32, "completedPoints": 28 },
      "velocity": { "averageCompletedPoints": 26.5, "completedSprintCount": 4, "sprints": [/* ... */] }
    },
    "recentActivity": [/* ActivityItem[] with issue refs, max 10, within range */]
  }
}
```

- **Current snapshot (not date-filtered):** projects, issues.open/completed/total, distributions, workload, sprint/velocity. Archived projects and soft-deleted issues are excluded.
- **Date range:** `createdInRange` counts non-deleted issues created within `[from, to]` in scope; `completedInRange` counts `status_changed` activity rows whose metadata `to = DONE` within range (transitions to Done); `recentActivity` is filtered to the range. Headline cards and UI labels make the distinction explicit.
- Workload groups current open (non-Done, non-deleted) issues in scope by assignee. Rows are returned for assignees with at least one open issue in accessible projects, plus an unassigned bucket (`assignee: null`) only when at least one open issue is unassigned. Users with zero open issues are omitted. `openPoints` sums `estimate` (null estimates count as 0).
- Empty accessible project scope returns zeros/empty arrays with `scope.projectCount = 0` (never leaks data); UI shows an explicit empty state.

## 10. System endpoints

| Method | Path | Access | Response |
|---|---|---|---|
| GET | `/api/health` | Public | `200 { data: { status: "ok", version, commit, uptimeSeconds, timestamp } }`; no DB dependency; no secrets. |
| GET | `/api/ready` | Public | `200 { data: { status: "ready", checks: { database: "up" } } }` or `503 { error: { code: "SERVICE_UNAVAILABLE", message: "Service is not ready.", details: { checks: { database: "down" } } } }`. Runs a real DB query. |
| GET | `/api/openapi.json` | Public | OpenAPI 3.1 document generated from shared Zod schemas and route metadata. |
| GET | `/api/docs` | Public | Swagger UI rendering the OpenAPI document (self-contained assets or CDN-free if practical). |

## 11. Rate limits (initial)

| Route group | Window | Limit (per key) | Key |
|---|---|---|---|
| Login/demo | 15 min | 20 attempts (tunable via env) | hashed IP |
| Register/refresh | 15 min | 30 requests | hashed IP |
| Demo login | 15 min | 20 requests | hashed IP |
| Mutating API (non-GET) | 1 min | 120 requests (demo/authenticated user) | user id + route group |
| Comment creation | 1 min | 20 comments | user id |

Exact values are configurable in Step 11 and documented in OpenAPI; limits return `429 RATE_LIMITED` with `Retry-After`.

## 12. OpenAPI and documentation completion (Step 11)

- Every route declares method, path, summary, access/permission, request/response schemas, success status and error responses. `/api/openapi.json` is generated from the same schemas used at runtime; a test asserts every registered route is present.
- This document is updated with final examples, headers and pagination defaults where implementation details differ; differences are recorded in `DECISIONS.md`.
- Frontend route map and UX states live in `DEVELOPMENT_PLAN.md` and `plan.md`.
