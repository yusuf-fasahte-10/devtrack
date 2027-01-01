/**
 * Shared role and capability matrix. This module is dependency-free so the web
 * bundle can import permission helpers without pulling in Zod.
 */

export const ORG_ROLES = ['OWNER', 'ADMIN', 'MANAGER', 'DEVELOPER', 'VIEWER'] as const;
export type OrgRoleValue = (typeof ORG_ROLES)[number];

export const ORG_CAPABILITIES = [
  'org:view',
  'org:update',
  'org:manageMembers',
  'org:manageOwners',
  'org:createProject',
  'org:manageLabels',
] as const;
export type OrgCapability = (typeof ORG_CAPABILITIES)[number];

const ORG_ROLE_CAPABILITIES: Record<OrgRoleValue, readonly OrgCapability[]> = {
  OWNER: [
    'org:view',
    'org:update',
    'org:manageMembers',
    'org:manageOwners',
    'org:createProject',
    'org:manageLabels',
  ],
  ADMIN: ['org:view', 'org:update', 'org:manageMembers', 'org:createProject', 'org:manageLabels'],
  MANAGER: ['org:view', 'org:createProject', 'org:manageLabels'],
  DEVELOPER: ['org:view'],
  VIEWER: ['org:view'],
};

export function getOrgCapabilities(role: OrgRoleValue): readonly OrgCapability[] {
  return ORG_ROLE_CAPABILITIES[role];
}

export function hasOrgCapability(role: OrgRoleValue, capability: OrgCapability): boolean {
  return ORG_ROLE_CAPABILITIES[role].includes(capability);
}

export interface OrganizationCapabilitiesDto {
  canUpdate: boolean;
  canManageMembers: boolean;
  canManageOwners: boolean;
  canCreateProject: boolean;
  canManageLabels: boolean;
}

export function getOrganizationCapabilities(role: OrgRoleValue): OrganizationCapabilitiesDto {
  return {
    canUpdate: hasOrgCapability(role, 'org:update'),
    canManageMembers: hasOrgCapability(role, 'org:manageMembers'),
    canManageOwners: hasOrgCapability(role, 'org:manageOwners'),
    canCreateProject: hasOrgCapability(role, 'org:createProject'),
    canManageLabels: hasOrgCapability(role, 'org:manageLabels'),
  };
}

export const PROJECT_CAPABILITIES = [
  'project:view',
  'project:edit',
  'project:manageMembers',
  'project:archive',
  'project:restore',
  'project:createIssue',
  'project:editIssue',
  'project:transitionIssue',
  'project:comment',
  'project:manageSprints',
  'project:deleteIssue',
] as const;
export type ProjectCapability = (typeof PROJECT_CAPABILITIES)[number];

const ALL_PROJECT_CAPABILITIES = PROJECT_CAPABILITIES;

const PROJECT_ROLE_CAPABILITIES: Record<OrgRoleValue, readonly ProjectCapability[]> = {
  OWNER: ALL_PROJECT_CAPABILITIES,
  ADMIN: ALL_PROJECT_CAPABILITIES,
  MANAGER: [
    'project:view',
    'project:edit',
    'project:manageMembers',
    'project:createIssue',
    'project:editIssue',
    'project:transitionIssue',
    'project:comment',
    'project:manageSprints',
  ],
  DEVELOPER: [
    'project:view',
    'project:createIssue',
    'project:editIssue',
    'project:transitionIssue',
    'project:comment',
  ],
  VIEWER: ['project:view'],
};

/**
 * Owner/Admin can read every project in their organization; Manager, Developer
 * and Viewer only projects where they hold an explicit ProjectMember row.
 */
export function hasProjectAccess(role: OrgRoleValue, isExplicitMember: boolean): boolean {
  return role === 'OWNER' || role === 'ADMIN' || isExplicitMember;
}

export function getProjectCapabilities(
  role: OrgRoleValue,
  isExplicitMember: boolean,
): readonly ProjectCapability[] {
  if (!hasProjectAccess(role, isExplicitMember)) {
    return [];
  }
  return PROJECT_ROLE_CAPABILITIES[role];
}

export function hasProjectCapability(
  role: OrgRoleValue,
  isExplicitMember: boolean,
  capability: ProjectCapability,
): boolean {
  return getProjectCapabilities(role, isExplicitMember).includes(capability);
}

export interface ProjectDetailCapabilitiesDto {
  canEdit: boolean;
  canManageMembers: boolean;
  canArchive: boolean;
  canRestore: boolean;
  canCreateIssue: boolean;
  canManageSprints: boolean;
  canManageLabels: boolean;
}

/**
 * Capability flags for a ProjectDetail response. `canManageLabels` is an
 * organization-level capability because labels are organization-scoped.
 */
export function getProjectDetailCapabilities(
  role: OrgRoleValue,
  isExplicitMember: boolean,
  isArchived = false,
): ProjectDetailCapabilitiesDto {
  if (!hasProjectAccess(role, isExplicitMember)) {
    return {
      canEdit: false,
      canManageMembers: false,
      canArchive: false,
      canRestore: false,
      canCreateIssue: false,
      canManageSprints: false,
      canManageLabels: false,
    };
  }
  if (isArchived) {
    return {
      canEdit: false,
      canManageMembers: false,
      canArchive: false,
      canRestore: hasProjectCapability(role, isExplicitMember, 'project:restore'),
      canCreateIssue: false,
      canManageSprints: false,
      canManageLabels: hasOrgCapability(role, 'org:manageLabels'),
    };
  }
  return {
    canEdit: hasProjectCapability(role, isExplicitMember, 'project:edit'),
    canManageMembers: hasProjectCapability(role, isExplicitMember, 'project:manageMembers'),
    canArchive: hasProjectCapability(role, isExplicitMember, 'project:archive'),
    canRestore: hasProjectCapability(role, isExplicitMember, 'project:restore'),
    canCreateIssue: hasProjectCapability(role, isExplicitMember, 'project:createIssue'),
    canManageSprints: hasProjectCapability(role, isExplicitMember, 'project:manageSprints'),
    canManageLabels: hasOrgCapability(role, 'org:manageLabels'),
  };
}

export interface ProjectCapabilitiesDto {
  canEdit: boolean;
  canManageMembers: boolean;
  canArchive: boolean;
  canRestore: boolean;
  canCreateIssue: boolean;
  canEditIssue: boolean;
  canTransitionIssue: boolean;
  canComment: boolean;
  canManageSprints: boolean;
  canDeleteIssue: boolean;
}

export function getProjectCapabilitiesDto(
  role: OrgRoleValue,
  isExplicitMember: boolean,
): ProjectCapabilitiesDto {
  return {
    canEdit: hasProjectCapability(role, isExplicitMember, 'project:edit'),
    canManageMembers: hasProjectCapability(role, isExplicitMember, 'project:manageMembers'),
    canArchive: hasProjectCapability(role, isExplicitMember, 'project:archive'),
    canRestore: hasProjectCapability(role, isExplicitMember, 'project:restore'),
    canCreateIssue: hasProjectCapability(role, isExplicitMember, 'project:createIssue'),
    canEditIssue: hasProjectCapability(role, isExplicitMember, 'project:editIssue'),
    canTransitionIssue: hasProjectCapability(role, isExplicitMember, 'project:transitionIssue'),
    canComment: hasProjectCapability(role, isExplicitMember, 'project:comment'),
    canManageSprints: hasProjectCapability(role, isExplicitMember, 'project:manageSprints'),
    canDeleteIssue: hasProjectCapability(role, isExplicitMember, 'project:deleteIssue'),
  };
}

export interface IssueCapabilitiesDto {
  canEdit: boolean;
  canTransition: boolean;
  canDelete: boolean;
  canComment: boolean;
}

export interface SprintCapabilitiesDto {
  canEdit: boolean;
  canStart: boolean;
  canComplete: boolean;
}

export function getSprintCapabilities(
  role: OrgRoleValue,
  isExplicitMember: boolean,
  status: 'PLANNED' | 'ACTIVE' | 'COMPLETED',
  isArchived = false,
): SprintCapabilitiesDto {
  if (!hasProjectAccess(role, isExplicitMember) || isArchived || status === 'COMPLETED') {
    return { canEdit: false, canStart: false, canComplete: false };
  }
  const canManage = hasProjectCapability(role, isExplicitMember, 'project:manageSprints');
  return {
    canEdit: canManage,
    canStart: canManage && status === 'PLANNED',
    canComplete: canManage && status === 'ACTIVE',
  };
}

export function getIssueCapabilities(
  role: OrgRoleValue,
  isExplicitMember: boolean,
  isArchived = false,
): IssueCapabilitiesDto {
  if (!hasProjectAccess(role, isExplicitMember) || isArchived) {
    return {
      canEdit: false,
      canTransition: false,
      canDelete: false,
      canComment: false,
    };
  }
  return {
    canEdit: hasProjectCapability(role, isExplicitMember, 'project:editIssue'),
    canTransition: hasProjectCapability(role, isExplicitMember, 'project:transitionIssue'),
    canDelete: hasProjectCapability(role, isExplicitMember, 'project:deleteIssue'),
    canComment: hasProjectCapability(role, isExplicitMember, 'project:comment'),
  };
}
