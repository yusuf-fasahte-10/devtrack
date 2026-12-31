import { describe, expect, it } from 'vitest';
import {
  ORG_ROLES,
  getOrganizationCapabilities,
  getOrgCapabilities,
  getProjectCapabilities,
  getProjectCapabilitiesDto,
  hasOrgCapability,
  hasProjectAccess,
  hasProjectCapability,
  type OrgRoleValue,
} from '@devtrack/shared/rbac';

describe('organization RBAC matrix', () => {
  it('grants org capabilities per role', () => {
    expect(getOrgCapabilities('OWNER')).toEqual([
      'org:view',
      'org:update',
      'org:manageMembers',
      'org:manageOwners',
      'org:createProject',
      'org:manageLabels',
    ]);
    expect(getOrgCapabilities('ADMIN')).toEqual([
      'org:view',
      'org:update',
      'org:manageMembers',
      'org:createProject',
      'org:manageLabels',
    ]);
    expect(getOrgCapabilities('MANAGER')).toEqual([
      'org:view',
      'org:createProject',
      'org:manageLabels',
    ]);
    expect(getOrgCapabilities('DEVELOPER')).toEqual(['org:view']);
    expect(getOrgCapabilities('VIEWER')).toEqual(['org:view']);
  });

  it('limits Owner management to Owners', () => {
    for (const role of ORG_ROLES) {
      expect(hasOrgCapability(role, 'org:view')).toBe(true);
      expect(hasOrgCapability(role, 'org:manageOwners')).toBe(role === 'OWNER');
    }
    expect(hasOrgCapability('OWNER', 'org:update')).toBe(true);
    expect(hasOrgCapability('ADMIN', 'org:update')).toBe(true);
    expect(hasOrgCapability('MANAGER', 'org:update')).toBe(false);
    expect(hasOrgCapability('DEVELOPER', 'org:manageMembers')).toBe(false);
    expect(hasOrgCapability('VIEWER', 'org:manageMembers')).toBe(false);
  });

  it('maps org capability flags for DTOs', () => {
    expect(getOrganizationCapabilities('OWNER')).toEqual({
      canUpdate: true,
      canManageMembers: true,
      canManageOwners: true,
      canCreateProject: true,
      canManageLabels: true,
    });
    expect(getOrganizationCapabilities('ADMIN')).toEqual({
      canUpdate: true,
      canManageMembers: true,
      canManageOwners: false,
      canCreateProject: true,
      canManageLabels: true,
    });
    expect(getOrganizationCapabilities('MANAGER')).toEqual({
      canUpdate: false,
      canManageMembers: false,
      canManageOwners: false,
      canCreateProject: true,
      canManageLabels: true,
    });
    expect(getOrganizationCapabilities('DEVELOPER')).toEqual({
      canUpdate: false,
      canManageMembers: false,
      canManageOwners: false,
      canCreateProject: false,
      canManageLabels: false,
    });
    expect(getOrganizationCapabilities('VIEWER')).toEqual({
      canUpdate: false,
      canManageMembers: false,
      canManageOwners: false,
      canCreateProject: false,
      canManageLabels: false,
    });
  });
});

describe('project RBAC matrix', () => {
  it('lets Owner and Admin see all projects and requires explicit membership otherwise', () => {
    expect(hasProjectAccess('OWNER', false)).toBe(true);
    expect(hasProjectAccess('ADMIN', false)).toBe(true);
    expect(hasProjectAccess('MANAGER', false)).toBe(false);
    expect(hasProjectAccess('MANAGER', true)).toBe(true);
    expect(hasProjectAccess('DEVELOPER', false)).toBe(false);
    expect(hasProjectAccess('DEVELOPER', true)).toBe(true);
    expect(hasProjectAccess('VIEWER', false)).toBe(false);
    expect(hasProjectAccess('VIEWER', true)).toBe(true);
  });

  it('returns role-specific project capabilities', () => {
    const allCapabilities = getProjectCapabilities('OWNER', false);
    expect(allCapabilities).toContain('project:view');
    expect(allCapabilities).toContain('project:archive');
    expect(allCapabilities).toContain('project:deleteIssue');
    expect(getProjectCapabilities('ADMIN', false)).toEqual(allCapabilities);

    expect(getProjectCapabilities('MANAGER', true)).toEqual([
      'project:view',
      'project:edit',
      'project:manageMembers',
      'project:createIssue',
      'project:editIssue',
      'project:transitionIssue',
      'project:comment',
      'project:manageSprints',
    ]);
    expect(getProjectCapabilities('DEVELOPER', true)).toEqual([
      'project:view',
      'project:createIssue',
      'project:editIssue',
      'project:transitionIssue',
      'project:comment',
    ]);
    expect(getProjectCapabilities('VIEWER', true)).toEqual(['project:view']);
  });

  it('returns no capabilities when the project is not visible', () => {
    const nonMembers: OrgRoleValue[] = ['MANAGER', 'DEVELOPER', 'VIEWER'];
    for (const role of nonMembers) {
      expect(getProjectCapabilities(role, false)).toEqual([]);
      expect(getProjectCapabilitiesDto(role, false)).toEqual({
        canEdit: false,
        canManageMembers: false,
        canArchive: false,
        canRestore: false,
        canCreateIssue: false,
        canEditIssue: false,
        canTransitionIssue: false,
        canComment: false,
        canManageSprints: false,
        canDeleteIssue: false,
      });
    }
  });

  it('checks individual project capabilities by role and membership', () => {
    expect(hasProjectCapability('OWNER', false, 'project:archive')).toBe(true);
    expect(hasProjectCapability('ADMIN', false, 'project:deleteIssue')).toBe(true);
    expect(hasProjectCapability('MANAGER', true, 'project:manageSprints')).toBe(true);
    expect(hasProjectCapability('MANAGER', true, 'project:archive')).toBe(false);
    expect(hasProjectCapability('DEVELOPER', true, 'project:editIssue')).toBe(true);
    expect(hasProjectCapability('DEVELOPER', true, 'project:manageMembers')).toBe(false);
    expect(hasProjectCapability('VIEWER', true, 'project:createIssue')).toBe(false);
    expect(hasProjectCapability('MANAGER', false, 'project:view')).toBe(false);
  });

  it('maps project capability DTO flags', () => {
    expect(getProjectCapabilitiesDto('MANAGER', true)).toEqual({
      canEdit: true,
      canManageMembers: true,
      canArchive: false,
      canRestore: false,
      canCreateIssue: true,
      canEditIssue: true,
      canTransitionIssue: true,
      canComment: true,
      canManageSprints: true,
      canDeleteIssue: false,
    });
    expect(getProjectCapabilitiesDto('VIEWER', true)).toMatchObject({
      canEdit: false,
      canManageMembers: false,
      canArchive: false,
      canRestore: false,
      canCreateIssue: false,
      canEditIssue: false,
      canTransitionIssue: false,
      canComment: false,
      canManageSprints: false,
      canDeleteIssue: false,
    });
  });
});
