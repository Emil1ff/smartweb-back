import {
  ApplicationMemberRole,
  ApplicationMembershipStatus,
} from '@prisma/client';
import { RecordPrincipalService } from '@/modules/records/services/record-principal.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';

describe('RecordPrincipalService', () => {
  const applicationMembership = {
    count: jest.fn(),
    findFirst: jest.fn(),
  };
  const service = new RecordPrincipalService({
    applicationMembership,
  } as never);
  const actor = (isRoot = false): AuthenticatedUser =>
    ({
      id: isRoot
        ? '00000000-0000-4000-8000-000000000001'
        : '00000000-0000-4000-8000-000000000002',
      isRoot,
    }) as AuthenticatedUser;

  beforeEach(() => {
    jest.clearAllMocks();
    applicationMembership.count.mockResolvedValue(1);
  });

  it('uses the active application member as the default principal', async () => {
    const member = actor();

    await expect(
      service.resolveCreate({
        actor: member,
        applicationId: '00000000-0000-4000-8000-000000000010',
        membershipUserId: member.id,
        manager: false,
      }),
    ).resolves.toEqual({ ownerId: member.id, assignedTo: member.id });
    expect(applicationMembership.findFirst).not.toHaveBeenCalled();
  });

  it('uses the deterministic tenant owner for a virtual platform root', async () => {
    const root = actor(true);
    const ownerId = '00000000-0000-4000-8000-000000000003';
    applicationMembership.findFirst.mockResolvedValue({ userId: ownerId });

    await expect(
      service.resolveCreate({
        actor: root,
        applicationId: '00000000-0000-4000-8000-000000000010',
        manager: true,
      }),
    ).resolves.toEqual({ ownerId, assignedTo: ownerId });
    expect(applicationMembership.findFirst).toHaveBeenCalledWith({
      where: {
        applicationId: '00000000-0000-4000-8000-000000000010',
        role: ApplicationMemberRole.OWNER,
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
      },
      select: { userId: true },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    });
  });

  it('does not grant a tenant owner fallback to a public nonmember', async () => {
    await expect(
      service.resolveCreate({
        actor: actor(),
        applicationId: '00000000-0000-4000-8000-000000000010',
        manager: false,
      }),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_MEMBERSHIP_REQUIRED' },
    });
    expect(applicationMembership.findFirst).not.toHaveBeenCalled();
    expect(applicationMembership.count).not.toHaveBeenCalled();
  });

  it('fails safely when a virtual root application has no active owner', async () => {
    applicationMembership.findFirst.mockResolvedValue(null);

    await expect(
      service.resolveCreate({
        actor: actor(true),
        applicationId: '00000000-0000-4000-8000-000000000010',
        manager: true,
      }),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_ACTIVE_OWNER_REQUIRED' },
    });
  });

  it('rejects principals that are not backed by active users and memberships', async () => {
    applicationMembership.count.mockResolvedValue(0);

    await expect(
      service.assertActive('00000000-0000-4000-8000-000000000010', [
        '00000000-0000-4000-8000-000000000099',
      ]),
    ).rejects.toMatchObject({
      response: { code: 'RECORD_PRINCIPAL_SCOPE_INVALID' },
    });
    expect(applicationMembership.count).toHaveBeenCalledWith({
      where: {
        applicationId: '00000000-0000-4000-8000-000000000010',
        userId: { in: ['00000000-0000-4000-8000-000000000099'] },
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
      },
    });
  });
});
