import {
  ApplicationStatus,
  FileAssetAccess,
  FileAssetStatus,
} from '@prisma/client';
import { FileAssetsService } from '@/modules/files/services/file-assets.service';

describe('FileAssetsService billing quota serialization', () => {
  it('locks the billing account before resolving the plan and storage usage', async () => {
    const applicationId = '30000000-0000-4000-8000-000000000001';
    const workspaceId = '10000000-0000-4000-8000-000000000001';
    const billingAccountId = '20000000-0000-4000-8000-000000000001';
    const actorId = '40000000-0000-4000-8000-000000000001';
    const now = new Date('2026-10-18T10:00:00.000Z');
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ locked: true }])
        .mockResolvedValueOnce([{ status: ApplicationStatus.ACTIVE }]),
      fileAsset: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { sizeBytes: 0n } }),
        create: jest.fn().mockImplementation(({ data }: { data: object }) =>
          Promise.resolve({
            ...data,
            version: 1,
            createdAt: now,
            updatedAt: now,
          }),
        ),
      },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const runtime = {
      resolve: jest.fn().mockResolvedValue({
        isOwner: true,
        application: {
          id: applicationId,
          workspaceId,
          publishedVersion: 1,
          status: ApplicationStatus.ACTIVE,
        },
      }),
      assertMutationAccess: jest.fn(),
    };
    const mutation = {
      audit: jest.fn().mockResolvedValue({}),
      event: jest.fn().mockResolvedValue({}),
    };
    const storage = {
      put: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    const entitlements = {
      requireWorkspaceAccount: jest
        .fn()
        .mockResolvedValue({ id: billingAccountId }),
      lockBillingAccount: jest.fn().mockResolvedValue(undefined),
      scopedLimit: jest.fn().mockResolvedValue({ maximum: 100 }),
    };
    const service = new FileAssetsService(
      prisma as never,
      {
        get: jest.fn((_key: string, fallback: number) => fallback),
      } as never,
      runtime as never,
      mutation as never,
      storage as never,
      {
        inspect: jest.fn().mockReturnValue({
          provider: 'test',
          result: 'clean',
        }),
      } as never,
      {} as never,
      entitlements as never,
    );
    const file = {
      buffer: Buffer.from('quota-order'),
      originalname: 'quota.txt',
      mimetype: 'text/plain',
      size: Buffer.byteLength('quota-order'),
    } as Express.Multer.File;

    await service.upload(
      'en',
      { id: actorId } as never,
      applicationId,
      { access: FileAssetAccess.PRIVATE },
      file,
    );

    expect(entitlements.requireWorkspaceAccount).toHaveBeenCalledWith(
      workspaceId,
      tx,
    );
    expect(entitlements.lockBillingAccount).toHaveBeenCalledWith(
      tx,
      billingAccountId,
    );
    expect(entitlements.scopedLimit).toHaveBeenCalledWith(
      workspaceId,
      'storage_mb.max',
      1024,
      tx,
    );
    expect(tx.fileAsset.aggregate).toHaveBeenCalledWith({
      where: {
        deletedAt: null,
        workspace: { billingAccountId },
      },
      _sum: { sizeBytes: true },
    });
    expect(
      entitlements.requireWorkspaceAccount.mock.invocationCallOrder[0],
    ).toBeLessThan(entitlements.lockBillingAccount.mock.invocationCallOrder[0]);
    expect(
      entitlements.lockBillingAccount.mock.invocationCallOrder[0],
    ).toBeLessThan(entitlements.scopedLimit.mock.invocationCallOrder[0]);
    expect(entitlements.scopedLimit.mock.invocationCallOrder[0]).toBeLessThan(
      tx.fileAsset.aggregate.mock.invocationCallOrder[0],
    );
    expect(tx.fileAsset.aggregate.mock.invocationCallOrder[0]).toBeLessThan(
      tx.fileAsset.create.mock.invocationCallOrder[0],
    );
    expect(storage.delete).not.toHaveBeenCalled();
    expect(tx.fileAsset.create).toHaveBeenCalledWith({
      // Jest asymmetric matchers are intentionally untyped.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        workspaceId,
        applicationId,
        status: FileAssetStatus.READY,
      }),
    });
  });

  it('rejects upload and signed-URL issuance for suspended or archived applications', async () => {
    const applicationId = '30000000-0000-4000-8000-000000000001';
    const runtime = {
      resolve: jest
        .fn()
        .mockResolvedValueOnce({
          isOwner: true,
          application: {
            id: applicationId,
            workspaceId: 'workspace-id',
            status: ApplicationStatus.SUSPENDED,
          },
        })
        .mockResolvedValueOnce({
          isOwner: true,
          application: {
            id: applicationId,
            workspaceId: 'workspace-id',
            status: ApplicationStatus.ARCHIVED,
          },
        }),
      assertMutationAccess: jest.fn(),
    };
    const storage = {
      put: jest.fn(),
      read: jest.fn(),
      delete: jest.fn(),
    };
    const tokens = {
      defaultTtl: 60,
      create: jest.fn(),
    };
    const service = new FileAssetsService(
      { fileAsset: { findFirst: jest.fn() } } as never,
      { get: jest.fn((_key: string, fallback: number) => fallback) } as never,
      runtime as never,
      {} as never,
      storage as never,
      {} as never,
      tokens as never,
      {} as never,
    );

    await expect(
      service.upload(
        'en',
        { id: 'actor-id' } as never,
        applicationId,
        { access: FileAssetAccess.PRIVATE },
        {
          buffer: Buffer.from('blocked'),
          originalname: 'blocked.txt',
          mimetype: 'text/plain',
          size: 7,
        } as Express.Multer.File,
      ),
    ).rejects.toMatchObject({
      response: { code: 'FILE_APPLICATION_LIFECYCLE_FORBIDDEN' },
    });
    await expect(
      service.accessUrl(
        'en',
        { id: 'actor-id' } as never,
        applicationId,
        '60000000-0000-4000-8000-000000000001',
        {},
      ),
    ).rejects.toMatchObject({
      response: { code: 'FILE_APPLICATION_LIFECYCLE_FORBIDDEN' },
    });
    expect(storage.put).not.toHaveBeenCalled();
    expect(tokens.create).not.toHaveBeenCalled();
  });

  it('gates signed delivery and public delivery with distinct lifecycle filters', async () => {
    const applicationId = '30000000-0000-4000-8000-000000000001';
    const assetId = '60000000-0000-4000-8000-000000000001';
    const findFirst = jest.fn().mockResolvedValue(null);
    const service = new FileAssetsService(
      { fileAsset: { findFirst } } as never,
      { get: jest.fn((_key: string, fallback: number) => fallback) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { verify: jest.fn().mockReturnValue({ assetId }) } as never,
      {} as never,
    );

    await expect(service.content(applicationId, 'token')).rejects.toMatchObject(
      { response: { code: 'FILE_ASSET_NOT_FOUND' } },
    );
    expect(findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          // Jest asymmetric matchers are intentionally typed as `any`.
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          application: expect.objectContaining({
            status: {
              in: [
                ApplicationStatus.DRAFT_ONLY,
                ApplicationStatus.ACTIVE,
                ApplicationStatus.MAINTENANCE,
              ],
            },
          }),
        }),
      }),
    );

    await expect(
      service.publicContent(applicationId, assetId),
    ).rejects.toMatchObject({ response: { code: 'FILE_ASSET_NOT_FOUND' } });
    expect(findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          // Jest asymmetric matchers are intentionally typed as `any`.
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          application: expect.objectContaining({
            status: ApplicationStatus.ACTIVE,
            publishedVersion: { gte: 1 },
          }),
        }),
      }),
    );
  });
});
