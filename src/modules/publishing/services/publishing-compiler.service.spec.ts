import {
  ApplicationAccessMode,
  ApplicationPanelMode,
  ApplicationRegistrationMode,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { ApplicationUiPolicyService } from '@/modules/application-access/policies/application-ui-policy.service';
import { ComponentGridService } from '@/modules/builder/services/component-grid.service';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';
import {
  PublishingCompilerService,
  type PublishingSnapshot,
} from '@/modules/publishing/services/publishing-compiler.service';

describe('PublishingCompilerService registration topology', () => {
  const uiPolicy = {
    validate: jest.fn().mockReturnValue([]),
  } as unknown as ApplicationUiPolicyService;
  const componentGrid = {
    validate: jest.fn(),
  } as unknown as ComponentGridService;
  const service = new PublishingCompilerService(
    {} as PrismaService,
    {} as ComponentRegistryService,
    componentGrid,
    uiPolicy,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    (uiPolicy.validate as jest.Mock).mockReturnValue([]);
  });

  it('accepts a PUBLIC multi-panel registration role bound to one panel', () => {
    const issues = service.validate(snapshot());

    expect(issues).toEqual([]);
  });

  it('rejects a default role used as a MULTIPLE panel audience', () => {
    const value = snapshot();
    value.panels[0].audienceRoles.push({ roleId: 'default-role' });

    expect(service.validate(value)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PANEL_AUDIENCE_DEFAULT_ROLE_NOT_ALLOWED',
        }),
      ]),
    );
  });

  it('rejects PUBLIC registration when its role exposes multiple panels', () => {
    const value = snapshot();
    value.panels[0].audienceRoles.push({ roleId: 'patient-role' });

    expect(service.validate(value)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'REGISTRATION_AUDIENCE_PANEL_COUNT_INVALID',
        }),
      ]),
    );
  });

  function snapshot(): PublishingSnapshot {
    return {
      id: 'application-id',
      accessMode: ApplicationAccessMode.RBAC,
      panelMode: ApplicationPanelMode.MULTIPLE,
      registrationMode: ApplicationRegistrationMode.PUBLIC,
      registrationRoleId: 'patient-role',
      accessPermissions: [],
      accessRoles: [
        {
          id: 'default-role',
          isActive: true,
          isDefault: true,
          isOwner: false,
        },
        {
          id: 'admin-role',
          isActive: true,
          isDefault: false,
          isOwner: false,
        },
        {
          id: 'patient-role',
          isActive: true,
          isDefault: false,
          isOwner: false,
        },
      ],
      panels: [
        {
          id: 'admin-panel',
          isActive: true,
          isDefault: true,
          audienceRoles: [{ roleId: 'admin-role' }],
          accessPolicy: null,
        },
        {
          id: 'patient-panel',
          isActive: true,
          isDefault: false,
          audienceRoles: [{ roleId: 'patient-role' }],
          accessPolicy: null,
        },
      ],
      pages: [
        {
          id: 'admin-home',
          panelId: 'admin-panel',
          isHome: true,
          layout: { version: 1, grid: { columns: 12 } },
          accessPolicy: null,
          components: [],
        },
        {
          id: 'patient-home',
          panelId: 'patient-panel',
          isHome: true,
          layout: { version: 1, grid: { columns: 12 } },
          accessPolicy: null,
          components: [],
        },
      ],
      models: [],
      relations: [],
    } as unknown as PublishingSnapshot;
  }
});
