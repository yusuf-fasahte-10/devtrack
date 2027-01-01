/**
 * Lightweight route metadata for organization, label and project endpoints.
 * Step 11 generates the OpenAPI 3.1 document from shared Zod schemas and these
 * declarations; keeping them next to the routes prevents contract drift.
 */
export interface RouteMetadata {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  summary: string;
  access: string;
  request?: {
    params?: string;
    query?: string;
    body?: string;
  };
  success: { status: number; description: string };
  errors: number[];
}

export const organizationRouteMetadata: readonly RouteMetadata[] = [
  {
    method: 'GET',
    path: '/api/organizations',
    summary: "List the caller's organizations",
    access: 'Auth',
    success: { status: 200, description: 'MembershipDto[] ordered by organization name' },
    errors: [401],
  },
  {
    method: 'POST',
    path: '/api/organizations',
    summary: 'Create an organization with the caller as Owner',
    access: 'Auth',
    request: { body: 'createOrganizationSchema' },
    success: { status: 201, description: 'OrganizationDetailDto' },
    errors: [400, 401],
  },
  {
    method: 'GET',
    path: '/api/organizations/:id',
    summary: 'Get organization detail, caller capabilities and counts',
    access: 'Org member',
    request: { params: 'organizationIdParamsSchema' },
    success: { status: 200, description: 'OrganizationDetailDto' },
    errors: [400, 401, 404],
  },
  {
    method: 'PATCH',
    path: '/api/organizations/:id',
    summary: 'Update organization name',
    access: 'Owner or Admin',
    request: { params: 'organizationIdParamsSchema', body: 'updateOrganizationSchema' },
    success: { status: 200, description: 'OrganizationDetailDto' },
    errors: [400, 401, 403, 404],
  },
  {
    method: 'GET',
    path: '/api/organizations/:id/members',
    summary: 'List organization members ordered by name',
    access: 'Org member',
    request: { params: 'organizationIdParamsSchema' },
    success: { status: 200, description: 'MemberDto[] with meta.total' },
    errors: [400, 401, 404],
  },
  {
    method: 'POST',
    path: '/api/organizations/:id/members',
    summary: 'Add an existing registered user to the organization',
    access: 'Owner or Admin; Owner role changes require Owner',
    request: { params: 'organizationIdParamsSchema', body: 'addOrganizationMemberSchema' },
    success: { status: 201, description: 'MemberDto' },
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'PATCH',
    path: '/api/organizations/:id/members/:userId',
    summary: 'Change an organization member role',
    access: 'Owner or Admin; Owner role changes require Owner',
    request: {
      params: 'organizationMemberParamsSchema',
      body: 'updateOrganizationMemberSchema',
    },
    success: { status: 200, description: 'MemberDto' },
    errors: [400, 401, 403, 404, 422],
  },
  {
    method: 'DELETE',
    path: '/api/organizations/:id/members/:userId',
    summary: 'Remove a member and clean up project memberships and assignments',
    access: 'Owner or Admin; removing an Owner requires Owner',
    request: { params: 'organizationMemberParamsSchema' },
    success: { status: 204, description: 'No content' },
    errors: [400, 401, 403, 404, 422],
  },
];

export const labelRouteMetadata: readonly RouteMetadata[] = [
  {
    method: 'GET',
    path: '/api/organizations/:id/labels',
    summary: 'List organization labels ordered by name',
    access: 'Org member',
    request: { params: 'organizationIdParamsSchema' },
    success: { status: 200, description: 'LabelDto[]' },
    errors: [400, 401, 404],
  },
  {
    method: 'POST',
    path: '/api/organizations/:id/labels',
    summary: 'Create an organization label',
    access: 'Manager+ (org:manageLabels)',
    request: { params: 'organizationIdParamsSchema', body: 'createLabelSchema' },
    success: { status: 201, description: 'LabelDto' },
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'PATCH',
    path: '/api/labels/:id',
    summary: 'Rename or recolor a label in the caller organization',
    access: 'Manager+ in the label organization',
    request: { params: 'labelIdParamsSchema', body: 'updateLabelSchema' },
    success: { status: 200, description: 'LabelDto' },
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'DELETE',
    path: '/api/labels/:id',
    summary: 'Delete a label and detach it from issues',
    access: 'Manager+ in the label organization',
    request: { params: 'labelIdParamsSchema' },
    success: { status: 204, description: 'No content' },
    errors: [400, 401, 403, 404],
  },
];

export const projectRouteMetadata: readonly RouteMetadata[] = [
  {
    method: 'GET',
    path: '/api/projects',
    summary: 'List accessible projects in an organization with filters and progress',
    access: 'Auth; organization member (Owner/Admin all projects, others explicit members)',
    request: { query: 'projectListQuerySchema' },
    success: { status: 200, description: 'ProjectSummaryDto[] with pagination meta' },
    errors: [400, 401, 404],
  },
  {
    method: 'POST',
    path: '/api/projects',
    summary: 'Create a project with optional initial project members',
    access: 'Manager+ in the target organization (org:createProject)',
    request: { body: 'createProjectSchema' },
    success: { status: 201, description: 'ProjectDetailDto' },
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'GET',
    path: '/api/projects/:id',
    summary: 'Get project detail with members, progress, counts, active sprint and capabilities',
    access: 'Project read',
    request: { params: 'projectIdParamsSchema' },
    success: { status: 200, description: 'ProjectDetailDto' },
    errors: [400, 401, 404],
  },
  {
    method: 'PATCH',
    path: '/api/projects/:id',
    summary: 'Edit a project; archived projects require an Owner/Admin status-only restore',
    access: 'Project manage; restore requires Owner or Admin',
    request: { params: 'projectIdParamsSchema', body: 'updateProjectSchema' },
    success: { status: 200, description: 'ProjectDetailDto' },
    errors: [400, 401, 403, 404, 409, 422],
  },
  {
    method: 'DELETE',
    path: '/api/projects/:id',
    summary: 'Soft-archive a project idempotently',
    access: 'Owner or Admin (project:archive)',
    request: { params: 'projectIdParamsSchema' },
    success: { status: 204, description: 'No content' },
    errors: [400, 401, 403, 404],
  },
  {
    method: 'GET',
    path: '/api/projects/:id/members',
    summary: 'List explicit project members',
    access: 'Project read',
    request: { params: 'projectIdParamsSchema' },
    success: { status: 200, description: 'ProjectMemberDto[]' },
    errors: [400, 401, 404],
  },
  {
    method: 'POST',
    path: '/api/projects/:id/members',
    summary: 'Add organization members to a project idempotently',
    access: 'Project manage (project:manageMembers)',
    request: { params: 'projectIdParamsSchema', body: 'addProjectMembersSchema' },
    success: { status: 201, description: 'ProjectMemberDto[]' },
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'DELETE',
    path: '/api/projects/:id/members/:userId',
    summary: 'Remove a project member and unassign their issues in this project',
    access: 'Project manage (project:manageMembers)',
    request: { params: 'projectMemberParamsSchema' },
    success: { status: 204, description: 'No content' },
    errors: [400, 401, 403, 404, 409, 422],
  },
];

export const issueRouteMetadata: readonly RouteMetadata[] = [
  {
    method: 'GET',
    path: '/api/issues',
    summary: 'List issues in a visible project or accessible organization projects',
    access: 'Auth + project/org scope',
    request: { query: 'issueListQuerySchema' },
    success: { status: 200, description: 'IssueSummaryDto[] with pagination meta' },
    errors: [400, 401, 404],
  },
  {
    method: 'POST',
    path: '/api/issues',
    summary: 'Create an issue with an atomic project-scoped identifier',
    access: 'Project write (project:createIssue)',
    request: { body: 'createIssueSchema' },
    success: { status: 201, description: 'IssueDetailDto' },
    errors: [400, 401, 403, 404, 409, 422],
  },
  {
    method: 'GET',
    path: '/api/issues/:id',
    summary: 'Get issue detail with capabilities and allowed transitions',
    access: 'Project read',
    request: { params: 'issueIdParamsSchema' },
    success: { status: 200, description: 'IssueDetailDto' },
    errors: [400, 401, 404],
  },
  {
    method: 'PATCH',
    path: '/api/issues/:id',
    summary: 'Edit issue fields, assignee, sprint, labels, due date and estimate',
    access: 'Project write (project:editIssue)',
    request: { params: 'issueIdParamsSchema', body: 'updateIssueSchema' },
    success: { status: 200, description: 'IssueDetailDto' },
    errors: [400, 401, 403, 404, 409, 422],
  },
  {
    method: 'POST',
    path: '/api/issues/:id/transitions',
    summary: 'Transition an issue status through the Kanban transition matrix',
    access: 'Project write (project:transitionIssue)',
    request: { params: 'issueIdParamsSchema', body: 'transitionIssueSchema' },
    success: { status: 200, description: 'IssueDetailDto' },
    errors: [400, 401, 403, 404, 409, 422],
  },
  {
    method: 'DELETE',
    path: '/api/issues/:id',
    summary: 'Soft-delete an issue and record issue_deleted activity',
    access: 'Owner or Admin (project:deleteIssue)',
    request: { params: 'issueIdParamsSchema' },
    success: { status: 204, description: 'No content' },
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'GET',
    path: '/api/projects/:id/board',
    summary: 'Get board columns, capped Done column and status counts',
    access: 'Project read',
    request: { params: 'projectIdParamsSchema', query: 'boardQuerySchema' },
    success: { status: 200, description: 'BoardDto' },
    errors: [400, 401, 404],
  },
  {
    method: 'GET',
    path: '/api/projects/:id/activity',
    summary: 'List project-scoped activity newest first',
    access: 'Project read',
    request: { params: 'projectIdParamsSchema', query: 'projectActivityQuerySchema' },
    success: { status: 200, description: 'ActivityItemDto[] with pagination meta' },
    errors: [400, 401, 404],
  },
  {
    method: 'GET',
    path: '/api/issues/:id/activity',
    summary: 'List issue-scoped activity newest first with actor and issue context',
    access: 'Project read',
    request: { params: 'issueIdParamsSchema', query: 'projectActivityQuerySchema' },
    success: { status: 200, description: 'ActivityItemDto[] with pagination meta' },
    errors: [400, 401, 404],
  },
];

export const commentRouteMetadata: readonly RouteMetadata[] = [
  {
    method: 'GET',
    path: '/api/issues/:id/comments',
    summary: 'List issue comments oldest first with pagination',
    access: 'Project read',
    request: { params: 'issueIdParamsSchema', query: 'commentListQuerySchema' },
    success: { status: 200, description: 'CommentDto[] with pagination meta' },
    errors: [400, 401, 404],
  },
  {
    method: 'POST',
    path: '/api/issues/:id/comments',
    summary: 'Add a plain-text comment and atomically create activity and notifications',
    access: 'Project write (project:comment)',
    request: { params: 'issueIdParamsSchema', body: 'createCommentSchema' },
    success: { status: 201, description: 'CommentDto' },
    errors: [400, 401, 403, 404, 409],
  },
];

export const sprintRouteMetadata: readonly RouteMetadata[] = [
  {
    method: 'GET',
    path: '/api/projects/:id/sprints',
    summary: 'List project sprints with metrics and recent completed velocity',
    access: 'Project read',
    request: { params: 'projectIdParamsSchema', query: 'sprintListQuerySchema' },
    success: { status: 200, description: 'SprintSummaryDto[] with meta.velocity' },
    errors: [400, 401, 404],
  },
  {
    method: 'POST',
    path: '/api/sprints',
    summary: 'Create a planned sprint in a project',
    access: 'Project manage (project:manageSprints)',
    request: { body: 'createSprintSchema' },
    success: { status: 201, description: 'SprintDetailDto' },
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'GET',
    path: '/api/sprints/:id',
    summary: 'Get sprint detail with issues, metrics, burndown and capabilities',
    access: 'Project read',
    request: { params: 'sprintIdParamsSchema' },
    success: { status: 200, description: 'SprintDetailDto' },
    errors: [400, 401, 404],
  },
  {
    method: 'PATCH',
    path: '/api/sprints/:id',
    summary: 'Edit a planned sprint or the goal and end date of an active sprint',
    access: 'Project manage (project:manageSprints)',
    request: { params: 'sprintIdParamsSchema', body: 'updateSprintSchema' },
    success: { status: 200, description: 'SprintDetailDto' },
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'POST',
    path: '/api/sprints/:id/start',
    summary: 'Start a planned sprint with a baseline, snapshot and activity event',
    access: 'Project manage (project:manageSprints)',
    request: { params: 'sprintIdParamsSchema' },
    success: { status: 200, description: 'SprintDetailDto' },
    errors: [400, 401, 403, 404, 409, 422],
  },
  {
    method: 'POST',
    path: '/api/sprints/:id/complete',
    summary: 'Complete the active sprint before rolling incomplete issues to backlog',
    access: 'Project manage (project:manageSprints)',
    request: { params: 'sprintIdParamsSchema' },
    success: { status: 200, description: 'SprintDetailDto' },
    errors: [400, 401, 403, 404, 409],
  },
];

export const notificationRouteMetadata: readonly RouteMetadata[] = [
  {
    method: 'GET',
    path: '/api/notifications',
    summary: "List the caller's notifications newest first with unread count",
    access: 'Auth',
    request: { query: 'notificationListQuerySchema' },
    success: { status: 200, description: 'NotificationDto[] with pagination and unreadCount meta' },
    errors: [400, 401],
  },
  {
    method: 'GET',
    path: '/api/notifications/unread-count',
    summary: "Get the caller's unread notification count",
    access: 'Auth',
    success: { status: 200, description: '{ unreadCount }' },
    errors: [401],
  },
  {
    method: 'PATCH',
    path: '/api/notifications/:id/read',
    summary: 'Mark one of the caller notifications read idempotently',
    access: 'Recipient only',
    request: { params: 'notificationIdParamsSchema' },
    success: { status: 200, description: 'NotificationDto' },
    errors: [400, 401, 404],
  },
  {
    method: 'POST',
    path: '/api/notifications/read-all',
    summary: "Mark the caller's unread notifications read, optionally within one organization",
    access: 'Auth',
    request: { body: 'markAllNotificationsReadSchema' },
    success: { status: 200, description: '{ updatedCount }' },
    errors: [400, 401],
  },
];
