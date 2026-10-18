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
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';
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
  const capabilityRegistry = {
    definition: jest.fn(),
  } as unknown as CapabilityRegistryService;
  const service = new PublishingCompilerService(
    {} as PrismaService,
    new ComponentRegistryService(),
    componentGrid,
    uiPolicy,
    capabilityRegistry,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    (uiPolicy.validate as jest.Mock).mockReturnValue([]);
    (uiPolicy.actionPolicies as jest.Mock).mockReturnValue([]);
    (capabilityRegistry.definition as jest.Mock).mockReturnValue({
      installable: true,
      providerRegistered: true,
    });
  });

  it('loads snapshots only for non-deleted previewable applications', async () => {
    let capturedQuery: unknown;
    const findFirstOrThrow = jest.fn((query: unknown) => {
      capturedQuery = query;
      return Promise.resolve({ id: 'app-id' });
    });
    const guardedService = new PublishingCompilerService(
      {
        application: { findFirstOrThrow },
      } as unknown as PrismaService,
      new ComponentRegistryService(),
      componentGrid,
      uiPolicy,
      capabilityRegistry,
    );

    await guardedService.snapshot('app-id');

    expect(findFirstOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'app-id',
          deletedAt: null,
          workspace: { deletedAt: null },
          status: {
            in: ['DRAFT_ONLY', 'ACTIVE', 'MAINTENANCE'],
          },
        },
      }),
    );
    const query = capturedQuery as {
      include: {
        capabilities: {
          where: { status: string };
          select: Record<string, unknown>;
        };
      };
    };
    expect(query.include.capabilities.where).toEqual({ status: 'ACTIVE' });
    expect(query.include.capabilities.select).toHaveProperty('config', true);
    expect(query.include.capabilities.select).not.toHaveProperty('installedBy');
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

  it('materializes active capabilities as safe runtime descriptors', () => {
    const value = snapshot();
    value.capabilities = [
      {
        id: 'video-capability',
        capabilityKey: 'communication.video-calls',
        manifestVersion: 1,
        displayName: 'Consultation',
        config: { roomPrefix: 'consultation' },
        panelBindings: [
          {
            panelId: 'admin-panel',
            panel: {
              applicationId: 'application-id',
              isActive: true,
              surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
            },
          },
        ],
        roleBindings: [
          {
            roleId: 'admin-role',
            scope: 'INITIATOR',
            role: {
              applicationId: 'application-id',
              isActive: true,
              isOwner: false,
              deletedAt: null,
            },
          },
        ],
      },
    ] as never;

    const materialized = service.materializeForPublish(value);

    expect(materialized.capabilities).toEqual([
      {
        id: 'video-capability',
        key: 'communication.video-calls',
        version: 1,
        displayName: 'Consultation',
        config: { roomPrefix: 'consultation' },
        panelIds: ['admin-panel'],
        roleBindings: [{ roleId: 'admin-role', scope: 'INITIATOR' }],
      },
    ]);
    expect(materialized.capabilities[0]).not.toHaveProperty('panelBindings');
  });

  it('splits one materialized publish into immutable release projections', () => {
    const materialized = service.materializeForPublish(snapshot());

    const release = service.releaseArtifacts(materialized);

    expect(release.uiSnapshot).toMatchObject({
      formatVersion: 1,
      content: { id: 'application-id' },
    });
    expect(release.uiSnapshot.content).not.toHaveProperty('models');
    expect(release.uiSnapshot.content).not.toHaveProperty('relations');
    expect(release.uiSnapshot.content).not.toHaveProperty('capabilities');
    expect(release.schemaSnapshot).toEqual({
      formatVersion: 1,
      models: materialized.models,
      relations: materialized.relations,
    });
    expect(release.capabilityManifest).toEqual({
      formatVersion: 1,
      capabilities: materialized.capabilities,
    });
  });

  it('rejects capability bindings outside active application panels and roles', () => {
    const value = snapshot();
    value.capabilities = [
      {
        id: 'invalid-capability',
        capabilityKey: 'communication.video-calls',
        manifestVersion: 1,
        displayName: null,
        panelBindings: [
          {
            panelId: 'foreign-panel',
            panel: {
              applicationId: 'foreign-application',
              isActive: false,
              surfaceType: ApplicationPanelSurfaceType.LANDING,
            },
          },
        ],
        roleBindings: [
          {
            roleId: 'foreign-role',
            scope: 'ACCESS',
            role: {
              applicationId: 'foreign-application',
              isActive: false,
              isOwner: false,
              deletedAt: new Date(),
            },
          },
        ],
      },
    ] as never;

    expect(service.validate(value)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'CAPABILITY_PANEL_BINDING_INVALID',
        }),
        expect.objectContaining({
          code: 'CAPABILITY_ROLE_BINDING_INVALID',
        }),
      ]),
    );
  });

  it('rejects active capabilities whose provider is no longer publishable', () => {
    const value = snapshot();
    value.capabilities = [
      {
        id: 'stale-capability',
        capabilityKey: 'communication.video-calls',
        manifestVersion: 1,
        displayName: null,
        panelBindings: [],
        roleBindings: [],
      },
    ] as never;
    (capabilityRegistry.definition as jest.Mock).mockReturnValue({
      installable: false,
      providerRegistered: false,
    });

    expect(service.validate(value)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'CAPABILITY_DEFINITION_NOT_PUBLISHABLE',
        }),
      ]),
    );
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
      capabilities: [],
    } as unknown as PublishingSnapshot;
  }
});
