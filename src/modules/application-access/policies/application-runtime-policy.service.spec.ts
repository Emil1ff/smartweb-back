import {
  ApplicationAccessMode,
  ApplicationMemberRole,
  ApplicationMembershipStatus,
  ApplicationPanelMode,
  ApplicationRegistrationMode,
  ApplicationStatus,
  ApplicationVisibility,
} from '@prisma/client';
import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';

describe('ApplicationRuntimePolicyService', () => {
  const findFirst = jest.fn();
  const setScope = jest.fn();
  const service = new ApplicationRuntimePolicyService(
    { application: { findFirst } } as never,
    { setScope } as never,
  );
  const actor = {
    id: 'user-id',
    isRoot: false,
  } as AuthenticatedUser;

  beforeEach(() => jest.clearAllMocks());

  it('keeps public reads available but requires membership for mutations', async () => {
    findFirst.mockResolvedValue(application([]));

    const scope = await service.resolve(actor, 'application-id');

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'application-id',
          deletedAt: null,
          workspace: { deletedAt: null },
        },
      }),
    );
    expect(scope.membership).toBeUndefined();
    expect(() => service.assertPermission(scope, 'Patient.View')).not.toThrow();
    expect(() => service.assertMutationAccess(scope)).toThrow(
      ForbiddenException,
    );
    try {
      service.assertMutationAccess(scope);
    } catch (error) {
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'APPLICATION_MEMBERSHIP_REQUIRED',
      });
    }
  });

  it('allows mutations for an active application member', async () => {
    findFirst.mockResolvedValue(
      application([
        {
          id: 'membership-id',
          userId: actor.id,
          role: ApplicationMemberRole.USER,
          status: ApplicationMembershipStatus.ACTIVE,
          version: 1,
          roles: [],
        },
      ]),
    );

    const scope = await service.resolve(actor, 'application-id');

    expect(scope.membership).toMatchObject({ id: 'membership-id' });
    expect(() => service.assertMutationAccess(scope)).not.toThrow();
  });

  it('keeps the root superadmin bypass explicit', async () => {
    findFirst.mockResolvedValue(application([]));

    const scope = await service.resolve(
      { ...actor, isRoot: true },
      'application-id',
    );

    expect(scope.membership).toBeUndefined();
    expect(scope.isOwner).toBe(true);
    expect(() => service.assertMutationAccess(scope)).not.toThrow();
  });
});

function application(memberships: Array<Record<string, unknown>>) {
  return {
    id: 'application-id',
    workspaceId: 'workspace-id',
    name: 'Public application',
    slug: 'public-application',
    status: ApplicationStatus.ACTIVE,
    publishedVersion: 1,
    visibility: ApplicationVisibility.PUBLIC,
    accessMode: ApplicationAccessMode.SIMPLE,
    panelMode: ApplicationPanelMode.SINGLE,
    registrationMode: ApplicationRegistrationMode.CLOSED,
    memberships,
  };
}
