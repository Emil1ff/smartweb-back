import {
  ApplicationAccessMode,
  ApplicationPanelMode,
  ApplicationRegistrationMode,
} from '@prisma/client';
import {
  ApplicationRegistrationRoleService,
  type RegistrationRoleApplication,
} from '@/modules/application-access/services/application-registration-role.service';

describe('ApplicationRegistrationRoleService', () => {
  const applicationRole = {
    findFirst: jest.fn(),
  };
  const applicationRoleAssignment = {
    createMany: jest.fn(),
  };
  const publishedVersion = {
    findUnique: jest.fn(),
  };
  const tx = {
    applicationRole,
    applicationRoleAssignment,
    publishedVersion,
  } as never;
  const service = new ApplicationRegistrationRoleService();
  const multiApplication: RegistrationRoleApplication = {
    id: 'application-id',
    accessMode: ApplicationAccessMode.RBAC,
    panelMode: ApplicationPanelMode.MULTIPLE,
    publishedVersion: 7,
    registrationRoleId: 'patient-role',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('accepts an explicit role that exposes exactly one current and published panel', async () => {
    applicationRole.findFirst.mockResolvedValue({
      id: 'patient-role',
      panels: [{ panelId: 'patient-panel' }],
    });
    publishedVersion.findUnique.mockResolvedValue({
      snapshot: {
        panels: [
          {
            id: 'admin-panel',
            isActive: true,
            audienceRoles: [{ roleId: 'admin-role' }],
          },
          {
            id: 'patient-panel',
            isActive: true,
            audienceRoles: [{ roleId: 'patient-role' }],
          },
        ],
      },
    });

    await expect(
      service.resolveConfiguration(
        tx,
        multiApplication,
        ApplicationRegistrationMode.PUBLIC,
        'patient-role',
      ),
    ).resolves.toBe('patient-role');
    expect(applicationRole.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'patient-role',
        applicationId: 'application-id',
        isOwner: false,
        isDefault: false,
        isActive: true,
        deletedAt: null,
      },
      select: {
        id: true,
        panels: {
          where: {
            panel: {
              applicationId: 'application-id',
              isActive: true,
            },
          },
          select: { panelId: true },
          take: 2,
        },
      },
    });
  });

  it('rejects a role when its current and published audience panels differ', async () => {
    applicationRole.findFirst.mockResolvedValue({
      id: 'patient-role',
      panels: [{ panelId: 'patient-panel' }],
    });
    publishedVersion.findUnique.mockResolvedValue({
      snapshot: {
        panels: [
          {
            id: 'admin-panel',
            isActive: true,
            audienceRoles: [{ roleId: 'patient-role' }],
          },
        ],
      },
    });

    await expect(
      service.resolveConfiguration(
        tx,
        multiApplication,
        ApplicationRegistrationMode.PUBLIC,
        'patient-role',
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'APPLICATION_REGISTRATION_AUDIENCE_PANEL_MISMATCH',
      },
    });
  });

  it('fails closed when PUBLIC is enabled without an explicit multi-panel role', async () => {
    await expect(
      service.resolveConfiguration(
        tx,
        { ...multiApplication, registrationRoleId: null },
        ApplicationRegistrationMode.PUBLIC,
        undefined,
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'APPLICATION_REGISTRATION_AUDIENCE_ROLE_REQUIRED',
      },
    });
    expect(applicationRole.findFirst).not.toHaveBeenCalled();
    expect(publishedVersion.findUnique).not.toHaveBeenCalled();
  });

  it('can close registration even when the previous audience mapping became stale', async () => {
    await expect(
      service.resolveConfiguration(
        tx,
        multiApplication,
        ApplicationRegistrationMode.CLOSED,
        undefined,
      ),
    ).resolves.toBe('patient-role');
    expect(applicationRole.findFirst).not.toHaveBeenCalled();
    expect(publishedVersion.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a role that currently exposes more than one active panel', async () => {
    applicationRole.findFirst.mockResolvedValue({
      id: 'shared-role',
      panels: [{ panelId: 'admin-panel' }, { panelId: 'patient-panel' }],
    });

    await expect(
      service.resolveConfiguration(
        tx,
        multiApplication,
        ApplicationRegistrationMode.CLOSED,
        'shared-role',
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'APPLICATION_REGISTRATION_AUDIENCE_ROLE_INVALID',
      },
    });
    expect(publishedVersion.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a role that exposes multiple panels in the published runtime', async () => {
    applicationRole.findFirst.mockResolvedValue({
      id: 'shared-role',
      panels: [{ panelId: 'patient-panel' }],
    });
    publishedVersion.findUnique.mockResolvedValue({
      snapshot: {
        panels: [
          {
            id: 'panel-one',
            isActive: true,
            audienceRoles: [{ roleId: 'shared-role' }],
          },
          {
            id: 'panel-two',
            isActive: true,
            audienceRoles: [{ roleId: 'shared-role' }],
          },
        ],
      },
    });

    await expect(
      service.resolveConfiguration(
        tx,
        multiApplication,
        ApplicationRegistrationMode.PUBLIC,
        'shared-role',
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'APPLICATION_REGISTRATION_AUDIENCE_ROLE_NOT_PUBLISHED',
      },
    });
  });

  it('assigns only the default membership role and configured panel audience role', async () => {
    applicationRole.findFirst
      .mockResolvedValueOnce({ id: 'application-user-role' })
      .mockResolvedValueOnce({ id: 'patient-role' });
    publishedVersion.findUnique.mockResolvedValue({
      snapshot: {
        panels: [
          {
            id: 'admin-panel',
            isActive: true,
            audienceRoles: [{ roleId: 'admin-role' }],
          },
          {
            id: 'patient-panel',
            isActive: true,
            audienceRoles: [{ roleId: 'patient-role' }],
          },
        ],
      },
    });

    await service.assign(tx, multiApplication, 'membership-id', 'actor-id');

    expect(applicationRoleAssignment.createMany).toHaveBeenCalledWith({
      data: [
        {
          membershipId: 'membership-id',
          roleId: 'application-user-role',
          assignedBy: 'actor-id',
        },
        {
          membershipId: 'membership-id',
          roleId: 'patient-role',
          assignedBy: 'actor-id',
        },
      ],
      skipDuplicates: true,
    });
  });

  it('fails closed when auto-assigned roles expose more than the configured panel', async () => {
    applicationRole.findFirst
      .mockResolvedValueOnce({ id: 'application-user-role' })
      .mockResolvedValueOnce({ id: 'patient-role' });
    publishedVersion.findUnique.mockResolvedValue({
      snapshot: {
        panels: [
          {
            id: 'admin-panel',
            isActive: true,
            audienceRoles: [{ roleId: 'application-user-role' }],
          },
          {
            id: 'patient-panel',
            isActive: true,
            audienceRoles: [{ roleId: 'patient-role' }],
          },
        ],
      },
    });

    await expect(
      service.assign(tx, multiApplication, 'membership-id', 'actor-id'),
    ).rejects.toMatchObject({
      response: {
        code: 'APPLICATION_REGISTRATION_ASSIGNED_ROLE_AUDIENCE_INVALID',
      },
    });
    expect(applicationRoleAssignment.createMany).not.toHaveBeenCalled();
  });

  it('preserves the single-panel default-role behavior', async () => {
    applicationRole.findFirst.mockResolvedValue({
      id: 'application-user-role',
    });
    const application: RegistrationRoleApplication = {
      ...multiApplication,
      panelMode: ApplicationPanelMode.SINGLE,
      registrationRoleId: null,
    };

    await service.assign(tx, application, 'membership-id', 'actor-id');

    expect(applicationRoleAssignment.createMany).toHaveBeenCalledWith({
      data: [
        {
          membershipId: 'membership-id',
          roleId: 'application-user-role',
          assignedBy: 'actor-id',
        },
      ],
      skipDuplicates: true,
    });
    expect(publishedVersion.findUnique).not.toHaveBeenCalled();
  });

  it('does not create role assignments for SIMPLE applications', async () => {
    await service.assign(
      tx,
      {
        ...multiApplication,
        accessMode: ApplicationAccessMode.SIMPLE,
        panelMode: ApplicationPanelMode.SINGLE,
        registrationRoleId: null,
      },
      'membership-id',
      'actor-id',
    );

    expect(applicationRole.findFirst).not.toHaveBeenCalled();
    expect(applicationRoleAssignment.createMany).not.toHaveBeenCalled();
    expect(publishedVersion.findUnique).not.toHaveBeenCalled();
  });
});
