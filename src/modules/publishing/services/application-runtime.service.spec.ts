import {
  ApplicationAccessMode,
  ApplicationPanelMode,
  ApplicationRegistrationMode,
  ApplicationStatus,
  ApplicationVisibility,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { ApplicationUiPolicyService } from '@/modules/application-access/policies/application-ui-policy.service';
import { ApplicationRuntimeService } from '@/modules/publishing/services/application-runtime.service';
import type { PublishingSnapshot } from '@/modules/publishing/services/publishing-compiler.service';

describe('ApplicationRuntimeService live access metadata', () => {
  it('returns live access settings while keeping published content metadata', async () => {
    const snapshot = {
      id: 'application-id',
      name: 'Published name',
      slug: 'published-name',
      type: 'DASHBOARD',
      visibility: ApplicationVisibility.PUBLIC,
      accessMode: ApplicationAccessMode.RBAC,
      panelMode: ApplicationPanelMode.MULTIPLE,
      registrationMode: ApplicationRegistrationMode.CLOSED,
      defaultLanguage: 'az',
      theme: { accent: 'blue' },
      panels: [],
      pages: [],
      models: [],
      relations: [],
    } as unknown as PublishingSnapshot;
    const prisma = {
      publishedVersion: {
        findUnique: jest.fn().mockResolvedValue({
          snapshot,
          version: 8,
        }),
      },
    } as unknown as PrismaService;
    const runtimePolicy = {
      resolve: jest.fn().mockResolvedValue({
        application: {
          id: 'application-id',
          workspaceId: 'workspace-id',
          name: 'Live name',
          slug: 'live-name',
          status: ApplicationStatus.ACTIVE,
          publishedVersion: 8,
          visibility: ApplicationVisibility.PRIVATE,
          accessMode: ApplicationAccessMode.SIMPLE,
          panelMode: ApplicationPanelMode.SINGLE,
          registrationMode: ApplicationRegistrationMode.PUBLIC,
        },
        membership: undefined,
        roles: [],
        roleIds: [],
        permissionCodes: [],
        recordScopes: {},
        isOwner: true,
      }),
    } as unknown as ApplicationRuntimePolicyService;
    const uiPolicy = {
      allows: jest.fn().mockReturnValue(true),
    } as unknown as ApplicationUiPolicyService;
    const service = new ApplicationRuntimeService(
      prisma,
      runtimePolicy,
      uiPolicy,
    );

    const response = await service.bootstrap('az', undefined, 'application-id');
    const data = response.data as {
      application: {
        name: string;
        visibility: ApplicationVisibility;
        accessMode: ApplicationAccessMode;
        panelMode: ApplicationPanelMode;
        registrationMode: ApplicationRegistrationMode;
      };
    };

    expect(data.application).toMatchObject({
      name: 'Published name',
      visibility: ApplicationVisibility.PRIVATE,
      accessMode: ApplicationAccessMode.SIMPLE,
      panelMode: ApplicationPanelMode.SINGLE,
      registrationMode: ApplicationRegistrationMode.PUBLIC,
    });
  });
});
