import {
  ApplicationAccessMode,
  ApplicationPanelMode,
  ApplicationPanelSurfaceType,
  ApplicationRegistrationMode,
  BuilderComponentType,
  BuilderPageStatus,
  DataModelStatus,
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
    actionPolicies: jest.fn().mockReturnValue([]),
  } as unknown as ApplicationUiPolicyService;
  const componentGrid = {
    validate: jest.fn(),
  } as unknown as ComponentGridService;
  const service = new PublishingCompilerService(
    {} as PrismaService,
    new ComponentRegistryService(),
    componentGrid,
    uiPolicy,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    (uiPolicy.validate as jest.Mock).mockReturnValue([]);
    (uiPolicy.actionPolicies as jest.Mock).mockReturnValue([]);
  });

  it('loads snapshots only for non-deleted previewable applications', async () => {
    const findFirstOrThrow = jest.fn().mockResolvedValue({ id: 'app-id' });
    const guardedService = new PublishingCompilerService(
      {
        application: { findFirstOrThrow },
      } as unknown as PrismaService,
      new ComponentRegistryService(),
      componentGrid,
      uiPolicy,
    );

    await guardedService.snapshot('app-id');

    expect(findFirstOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'app-id',
          deletedAt: null,
          status: {
            in: ['DRAFT_ONLY', 'ACTIVE', 'MAINTENANCE'],
          },
        },
      }),
    );
  });

  it('materializes only DRAFT resources as ACTIVE and preserves hidden or deprecated state', () => {
    const value = snapshot();
    value.pages[0].status = BuilderPageStatus.DRAFT;
    value.pages[1].status = BuilderPageStatus.HIDDEN;
    value.models = [
      { id: 'draft-model', status: DataModelStatus.DRAFT },
      { id: 'deprecated-model', status: DataModelStatus.DEPRECATED },
    ] as never;

    const materialized = service.materializeForPublish(value);

    expect(materialized.pages.map(({ status }) => status)).toEqual([
      BuilderPageStatus.ACTIVE,
      BuilderPageStatus.HIDDEN,
    ]);
    expect(materialized.models.map(({ status }) => status)).toEqual([
      DataModelStatus.ACTIVE,
      DataModelStatus.DEPRECATED,
    ]);
  });

  it('rejects a hidden landing home as a publishable home page', () => {
    const value = snapshot();
    addLanding(value, {});
    const landingHome = value.pages.find(({ id }) => id === 'landing-home');
    if (!landingHome) throw new Error('Landing fixture is incomplete.');
    landingHome.status = BuilderPageStatus.HIDDEN;

    expect(service.validate(value)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'LANDING_HOME_INVALID' }),
      ]),
    );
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

  it('publishes a presentational component without requiring a model', () => {
    const value = snapshot();
    addLanding(value, {});

    expect(service.validate(value)).toEqual([]);
  });

  it('rejects a model binding on a presentational component', () => {
    const value = snapshot();
    addLanding(value, { modelId: 'model-id' });

    expect(service.validate(value)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'COMPONENT_BINDING_INVALID' }),
      ]),
    );
  });

  it('rejects an orphan landing panel', () => {
    const value = snapshot();
    value.panels.push({
      id: 'landing-panel',
      surfaceType: ApplicationPanelSurfaceType.LANDING,
      isActive: true,
      isDefault: false,
      audienceRoles: [],
      accessPolicy: null,
    } as never);

    expect(service.validate(value)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'LANDING_PANEL_ORPHANED' }),
      ]),
    );
  });

  function addLanding(
    value: PublishingSnapshot,
    binding: Record<string, unknown>,
  ) {
    value.landingSite = {
      id: 'landing-site',
      panelId: 'landing-panel',
      enabled: true,
    } as never;
    value.panels.push({
      id: 'landing-panel',
      surfaceType: ApplicationPanelSurfaceType.LANDING,
      isActive: true,
      isDefault: false,
      audienceRoles: [],
      accessPolicy: null,
    } as never);
    value.pages.push({
      id: 'landing-home',
      panelId: 'landing-panel',
      isHome: true,
      status: BuilderPageStatus.DRAFT,
      layout: { version: 1, grid: { columns: 12 } },
      accessPolicy: null,
      components: [
        {
          id: 'hero-id',
          type: BuilderComponentType.HERO,
          componentVersion: 1,
          grid: {
            desktop: { x: 0, y: 0, width: 12, height: 4, hidden: false },
            tablet: { x: 0, y: 0, width: 12, height: 4, hidden: false },
            mobile: { x: 0, y: 0, width: 12, height: 4, hidden: false },
          },
          config: {},
          binding,
          accessPolicy: null,
        },
      ],
    } as never);
  }

  function snapshot(): PublishingSnapshot {
    return {
      id: 'application-id',
      accessMode: ApplicationAccessMode.RBAC,
      panelMode: ApplicationPanelMode.MULTIPLE,
      registrationMode: ApplicationRegistrationMode.PUBLIC,
      registrationRoleId: 'patient-role',
      landingSite: null,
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
          surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
          isActive: true,
          isDefault: true,
          audienceRoles: [{ roleId: 'admin-role' }],
          accessPolicy: null,
        },
        {
          id: 'patient-panel',
          surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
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
          status: BuilderPageStatus.DRAFT,
          layout: { version: 1, grid: { columns: 12 } },
          accessPolicy: null,
          components: [],
        },
        {
          id: 'patient-home',
          panelId: 'patient-panel',
          isHome: true,
          status: BuilderPageStatus.DRAFT,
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
