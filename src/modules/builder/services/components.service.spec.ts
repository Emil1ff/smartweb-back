import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ComponentsService } from '@/modules/builder/services/components.service';
import { ApplicationPanelSurfaceType } from '@prisma/client';

describe('ComponentsService', () => {
  const actor: AuthenticatedUser = {
    id: 'actor-id',
    sessionId: 'session-id',
    authenticatedAt: new Date('2026-07-29T00:00:00.000Z'),
    username: 'owner',
    email: 'owner@example.com',
    isRoot: false,
    roles: [],
    permissions: [],
  };
  const grid = {
    desktop: { x: 0, y: 0, width: 12, height: 4, hidden: false },
    tablet: { x: 0, y: 0, width: 12, height: 4, hidden: false },
    mobile: { x: 0, y: 0, width: 12, height: 4, hidden: false },
  };
  const tx = {
    $queryRaw: jest.fn(),
    builderComponent: {
      aggregate: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
    builderComponent: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    builderPage: {
      findFirst: jest.fn(),
    },
  };
  const policy = {
    require: jest.fn(),
  };
  const mutation = {
    audit: jest.fn(),
    event: jest.fn(),
    touchDraft: jest.fn(),
  };
  const registry = {
    resolve: jest.fn(),
  };
  const grids = {
    normalize: jest.fn(),
    validate: jest.fn(),
  };
  const bindings = {
    validate: jest.fn(),
  };
  const service = new ComponentsService(
    prisma as never,
    policy as never,
    mutation as never,
    registry as never,
    grids as never,
    bindings as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    policy.require.mockResolvedValue({
      application: { id: 'application-id', workspaceId: 'workspace-id' },
    });
    prisma.builderPage.findFirst.mockResolvedValue({
      id: 'page-id',
      applicationId: 'application-id',
      panel: { surfaceType: ApplicationPanelSurfaceType.DASHBOARD },
    });
    prisma.builderComponent.count.mockResolvedValue(2);
    prisma.builderComponent.findMany.mockResolvedValue([]);
    registry.resolve.mockReturnValue({
      dataSource: 'MODEL',
      minimumSize: { width: 1, height: 1 },
    });
    grids.normalize.mockReturnValue(grid);
    bindings.validate.mockResolvedValue({
      config: {},
      binding: { modelId: 'model-id' },
    });
    tx.$queryRaw.mockResolvedValue([{ id: 'page-id' }]);
    tx.builderComponent.count.mockResolvedValue(2);
    tx.builderComponent.findMany.mockResolvedValue([]);
    tx.builderComponent.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'component-id', version: 1, ...data }),
    );
    mutation.audit.mockResolvedValue(undefined);
    mutation.event.mockResolvedValue(undefined);
    mutation.touchDraft.mockResolvedValue(undefined);
  });

  it('appends a component after the greatest active order instead of the active count', async () => {
    tx.builderComponent.aggregate.mockResolvedValue({
      _max: { order: 11 },
    });

    await service.create('az', actor, 'application-id', 'page-id', {
      type: 'TABLE',
      componentVersion: 1,
      grid,
      config: {},
      binding: { modelId: 'model-id' },
    });

    expect(tx.builderComponent.aggregate).toHaveBeenCalledWith({
      where: { pageId: 'page-id', deletedAt: null },
      _max: { order: true },
    });
    const createCalls = tx.builderComponent.create.mock
      .calls as unknown as Array<[{ data: { order: number } }]>;
    const createInput = createCalls[0][0];
    expect(createInput.data.order).toBe(12);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.builderComponent.aggregate.mock.invocationCallOrder[0],
    );
  });

  it('starts component ordering at zero when the page has no active components', async () => {
    prisma.builderComponent.count.mockResolvedValue(0);
    tx.builderComponent.count.mockResolvedValue(0);
    tx.builderComponent.aggregate.mockResolvedValue({
      _max: { order: null },
    });

    await service.create('az', actor, 'application-id', 'page-id', {
      type: 'TABLE',
      componentVersion: 1,
      grid,
      config: {},
      binding: { modelId: 'model-id' },
    });

    const createCalls = tx.builderComponent.create.mock
      .calls as unknown as Array<[{ data: { order: number } }]>;
    const createInput = createCalls[0][0];
    expect(createInput.data.order).toBe(0);
  });
});
