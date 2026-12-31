/**
 * Lightweight route metadata for the organization and membership endpoints.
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
