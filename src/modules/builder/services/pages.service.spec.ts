import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { PagesService } from '@/modules/builder/services/pages.service';

describe('PagesService', () => {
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
  const application = {
    id: 'application-id',
    workspaceId: 'workspace-id',
  };
  const tx = {
    $queryRaw: jest.fn(),
    builderPage: {
      aggregate: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
    applicationPanel: {
      findFirst: jest.fn(),
    },
    builderPage: {
      findMany: jest.fn(),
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
  const service = new PagesService(
    prisma as never,
    policy as never,
    mutation as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    policy.require.mockResolvedValue({ application });
    prisma.applicationPanel.findFirst.mockResolvedValue({
      id: 'panel-id',
      isActive: true,
    });
    tx.$queryRaw.mockResolvedValue([{ id: 'panel-id', isActive: true }]);
    tx.builderPage.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'page-id', version: 1, ...data }),
    );
    mutation.audit.mockResolvedValue(undefined);
    mutation.event.mockResolvedValue(undefined);
    mutation.touchDraft.mockResolvedValue(undefined);
  });

  it('appends a page after the greatest active order instead of the active count', async () => {
    tx.builderPage.aggregate.mockResolvedValue({ _max: { order: 8 } });

    await service.create('az', actor, 'application-id', {
      panelId: 'panel-id',
      name: 'Reports',
      type: 'CUSTOM',
      isHome: false,
    });

    expect(tx.builderPage.aggregate).toHaveBeenCalledWith({
      where: { panelId: 'panel-id', deletedAt: null },
      _max: { order: true },
    });
    const createCalls = tx.builderPage.create.mock.calls as unknown as Array<
      [{ data: { order: number } }]
    >;
    const createInput = createCalls[0][0];
    expect(createInput.data.order).toBe(9);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.builderPage.aggregate.mock.invocationCallOrder[0],
    );
  });

  it('starts page ordering at zero when the panel has no active pages', async () => {
    tx.builderPage.aggregate.mockResolvedValue({ _max: { order: null } });

    await service.create('az', actor, 'application-id', {
      panelId: 'panel-id',
      name: 'Reports',
      type: 'CUSTOM',
      isHome: false,
    });

    const createCalls = tx.builderPage.create.mock.calls as unknown as Array<
      [{ data: { order: number } }]
    >;
    const createInput = createCalls[0][0];
    expect(createInput.data.order).toBe(0);
  });

  it('rejects page keys reserved for landing internals before mutation', async () => {
    await expect(
      service.create('az', actor, 'application-id', {
        panelId: 'panel-id',
        name: 'Reserved',
        key: 'landing_home',
        type: 'CUSTOM',
        isHome: false,
      }),
    ).rejects.toMatchObject({
      response: { code: 'PAGE_KEY_RESERVED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a stale version-protected reorder atomically', async () => {
    tx.builderPage.findMany.mockResolvedValue([
      { id: '00000000-0000-4000-8000-000000000001' },
      { id: '00000000-0000-4000-8000-000000000002' },
    ]);
    tx.builderPage.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await expect(
      service.reorder('az', actor, 'application-id', 'panel-id', {
        pages: [
          {
            id: '00000000-0000-4000-8000-000000000002',
            order: 0,
            version: 4,
          },
          {
            id: '00000000-0000-4000-8000-000000000001',
            order: 1,
            version: 2,
          },
        ],
      }),
    ).rejects.toMatchObject({
      response: { code: 'PAGE_REORDER_VERSION_CONFLICT' },
    });
    expect(mutation.touchDraft).not.toHaveBeenCalled();
  });

  it('keeps the legacy id-and-order reorder contract working', async () => {
    const pages = [
      {
        id: '00000000-0000-4000-8000-000000000001',
        applicationId: 'application-id',
        panelId: 'panel-id',
        order: 0,
        version: 3,
      },
    ];
    tx.builderPage.findMany.mockResolvedValue([{ id: pages[0].id }]);
    tx.builderPage.updateMany.mockResolvedValue({ count: 1 });
    prisma.builderPage.findMany.mockResolvedValue(pages);

    await expect(
      service.reorder('az', actor, 'application-id', 'panel-id', {
        pages: [{ id: pages[0].id, order: 0 }],
      }),
    ).resolves.toMatchObject({
      data: { pages },
    });
    expect(tx.builderPage.updateMany).toHaveBeenCalledWith({
      where: {
        id: pages[0].id,
        applicationId: 'application-id',
        panelId: 'panel-id',
        deletedAt: null,
      },
      data: { order: 0, version: { increment: 1 } },
    });
  });

  it('rejects a partially versioned reorder contract', async () => {
    await expect(
      service.reorder('az', actor, 'application-id', 'panel-id', {
        pages: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            order: 0,
            version: 2,
          },
          {
            id: '00000000-0000-4000-8000-000000000002',
            order: 1,
          },
        ],
      }),
    ).rejects.toMatchObject({
      response: { code: 'PAGE_REORDER_VERSION_SET_INVALID' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
