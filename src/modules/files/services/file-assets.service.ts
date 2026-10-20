import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApplicationStatus,
  DataFieldType,
  DataModelStatus,
  FileAssetAccess,
  FileAssetStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import type {
  CreateFileAccessUrlDto,
  DeleteFileAssetDto,
  UploadFileAssetDto,
} from '@/modules/files/dto/file-asset.dto';
import { FileAccessTokenService } from '@/modules/files/services/file-access-token.service';
import { FileSecurityService } from '@/modules/files/services/file-security.service';
import { LocalObjectStorageService } from '@/modules/files/services/local-object-storage.service';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';
import { publishedSchemaSnapshot } from '@/modules/publishing/services/published-release';

@Injectable()
export class FileAssetsService {
  private readonly maxSize: number;
  private readonly applicationQuota: bigint;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly runtime: ApplicationRuntimePolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly storage: LocalObjectStorageService,
    private readonly security: FileSecurityService,
    private readonly tokens: FileAccessTokenService,
    private readonly entitlements: WorkspaceEntitlementService,
  ) {
    this.maxSize = config.get<number>('storage.maxSizeBytes', 10 * 1024 * 1024);
    this.applicationQuota = BigInt(
      config.get<number>('storage.applicationQuotaBytes', 1024 * 1024 * 1024),
    );
  }

  async upload(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: UploadFileAssetDto,
    file?: Express.Multer.File,
  ) {
    if (!file)
      throw new BadRequestException({
        code: 'FILE_REQUIRED',
        message: 'A multipart file is required.',
      });
    const scope = await this.runtime.resolve(actor, applicationId);
    this.assertDeliveryLifecycle(scope.application.status);
    this.runtime.assertMutationAccess(scope);
    await this.authorizeUpload(scope, dto, file.mimetype);
    const scan = this.security.inspect(file, this.maxSize);
    const id = randomUUID();
    const now = new Date();
    const storageKey = `${applicationId}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${id}`;
    const checksum = createHash('sha256').update(file.buffer).digest('hex');
    await this.storage.put(storageKey, file.buffer);
    try {
      const asset = await this.prisma.$transaction(async (tx) => {
        await this.lockMutableApplication(tx, applicationId);
        const billingAccount = await this.entitlements.requireWorkspaceAccount(
          scope.application.workspaceId,
          tx,
        );
        await this.entitlements.lockBillingAccount(tx, billingAccount.id);
        const storageLimit = await this.entitlements.scopedLimit(
          scope.application.workspaceId,
          'storage_mb.max',
          Number(this.applicationQuota / (1024n * 1024n)),
          tx,
        );
        const storageMb = storageLimit.maximum;
        const planQuota = BigInt(Math.max(0, storageMb)) * 1024n * 1024n;
        const quota =
          planQuota > 0n && planQuota < this.applicationQuota
            ? planQuota
            : this.applicationQuota;
        const maximumMb = Number(quota / (1024n * 1024n));
        const usage = await tx.fileAsset.aggregate({
          where: {
            deletedAt: null,
            workspace: { billingAccountId: billingAccount.id },
          },
          _sum: { sizeBytes: true },
        });
        if ((usage._sum.sizeBytes ?? 0n) + BigInt(file.size) > quota)
          throw new ConflictException({
            code: 'FILE_BILLING_ACCOUNT_QUOTA_EXCEEDED',
            message: 'Billing account file storage quota would be exceeded.',
            checks: {
              key: 'storage_mb.max',
              billingAccountId: billingAccount.id,
              maximumMb,
            },
          });
        const created = await tx.fileAsset.create({
          data: {
            id,
            workspaceId: scope.application.workspaceId,
            applicationId,
            storageKey,
            originalName: this.safeName(file.originalname),
            mimeType: file.mimetype,
            sizeBytes: BigInt(file.size),
            checksum,
            status: FileAssetStatus.READY,
            access: dto.access,
            scanProvider: scan.provider,
            scanResult: scan.result,
            createdBy: actor.id,
          },
        });
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: scope.application.workspaceId,
          applicationId,
          action: 'FILE_ASSET_CREATED',
          resource: 'FileAsset',
          resourceId: created.id,
          newValue: {
            applicationId,
            mimeType: file.mimetype,
            sizeBytes: file.size,
            checksum,
          },
        });
        await this.mutation.event(
          tx,
          'application.file.ready.v1',
          'FileAsset',
          created.id,
          {
            applicationId,
            workspaceId: scope.application.workspaceId,
            actorId: actor.id,
            mimeType: file.mimetype,
            sizeBytes: file.size,
            checksum,
          },
        );
        return created;
      });
      return this.response(lang, 'files.asset.created', {
        asset: this.view(asset),
      });
    } catch (error) {
      await this.storage.delete(storageKey);
      throw error;
    }
  }

  async list(lang: string, actor: AuthenticatedUser, applicationId: string) {
    const scope = await this.runtime.resolve(actor, applicationId);
    this.assertDeliveryLifecycle(scope.application.status);
    const assets = await this.prisma.fileAsset.findMany({
      where: {
        applicationId,
        deletedAt: null,
        application: {
          deletedAt: null,
          workspace: { deletedAt: null },
          status: {
            in: [
              ApplicationStatus.DRAFT_ONLY,
              ApplicationStatus.ACTIVE,
              ApplicationStatus.MAINTENANCE,
            ],
          },
        },
        ...(scope.isOwner
          ? {}
          : {
              OR: [
                { createdBy: actor.id },
                { access: FileAssetAccess.APPLICATION_PUBLIC },
              ],
            }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
      include: { _count: { select: { references: true } } },
    });
    return this.response(lang, 'files.assets.retrieved', {
      assets: assets.map((asset) => this.view(asset)),
    });
  }

  async get(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    assetId: string,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    this.assertDeliveryLifecycle(scope.application.status);
    const asset = await this.asset(applicationId, assetId, 'SIGNED');
    this.assertVisible(asset, actor.id, scope.isOwner);
    return this.response(lang, 'files.asset.retrieved', {
      asset: this.view(asset),
    });
  }

  async accessUrl(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    assetId: string,
    dto: CreateFileAccessUrlDto,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    this.assertDeliveryLifecycle(scope.application.status);
    const asset = await this.asset(applicationId, assetId, 'SIGNED');
    this.assertVisible(asset, actor.id, scope.isOwner);
    const ttlSeconds = dto.ttlSeconds ?? this.tokens.defaultTtl;
    const token = this.tokens.create(assetId, applicationId, ttlSeconds);
    return this.response(lang, 'files.accessUrl.created', {
      url: `/api/${resolveLanguage(lang)}/applications/${applicationId}/assets/content?token=${encodeURIComponent(token)}`,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
    });
  }

  async content(applicationId: string, token: string) {
    const payload = this.tokens.verify(token, applicationId);
    const asset = await this.asset(applicationId, payload.assetId, 'SIGNED');
    return { asset, content: await this.storage.read(asset.storageKey) };
  }

  async publicContent(applicationId: string, assetId: string) {
    const asset = await this.asset(applicationId, assetId, 'PUBLIC');
    if (asset.access !== FileAssetAccess.APPLICATION_PUBLIC)
      throw new NotFoundException({
        code: 'FILE_ASSET_NOT_FOUND',
        message: 'File asset was not found.',
      });
    return { asset, content: await this.storage.read(asset.storageKey) };
  }

  async remove(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    assetId: string,
    dto: DeleteFileAssetDto,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    this.assertDeliveryLifecycle(scope.application.status);
    this.runtime.assertMutationAccess(scope);
    const asset = await this.asset(applicationId, assetId, 'SIGNED');
    if (!scope.isOwner && asset.createdBy !== actor.id)
      throw new ForbiddenException({
        code: 'FILE_ASSET_OWNER_REQUIRED',
        message:
          'Only the uploader or application owner can delete this asset.',
      });
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockMutableApplication(tx, applicationId);
      await tx.$queryRaw`SELECT id FROM "FileAsset" WHERE id = ${assetId}::uuid FOR UPDATE`;
      const references = await tx.fileAssetReference.count({
        where: { assetId },
      });
      const [landingReferences] = await tx.$queryRaw<Array<{ count: bigint }>>`
        SELECT (
          (SELECT COUNT(*) FROM "BuilderComponent"
           WHERE "applicationId" = ${applicationId}::uuid
             AND "deletedAt" IS NULL
             AND "config"::text LIKE ${`%${assetId}%`})
          +
          (SELECT COUNT(*) FROM "LandingSite"
           WHERE "applicationId" = ${applicationId}::uuid
             AND "seo"::text LIKE ${`%${assetId}%`})
          +
          (SELECT COUNT(*) FROM "PublishedVersion" version
           INNER JOIN "Application" application
             ON application."id" = version."applicationId"
            AND application."publishedVersion" = version."version"
           WHERE version."applicationId" = ${applicationId}::uuid
             AND version."snapshot"::text LIKE ${`%${assetId}%`})
        )::bigint AS count
      `;
      const landingReferenceCount = Number(landingReferences?.count ?? 0n);
      if (references || landingReferenceCount)
        throw new ConflictException({
          code: 'FILE_ASSET_IN_USE',
          message:
            'Remove active record or landing references before deleting this asset.',
          errors: [
            {
              recordReferences: references,
              landingReferences: landingReferenceCount,
            },
          ],
        });
      const updated = await tx.fileAsset.updateMany({
        where: {
          id: assetId,
          applicationId,
          version: dto.version,
          deletedAt: null,
        },
        data: {
          status: FileAssetStatus.DELETED,
          deletedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (!updated.count)
        throw new ConflictException({
          code: 'FILE_ASSET_VERSION_CONFLICT',
          message: 'File asset was changed by another request.',
        });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: scope.application.workspaceId,
        applicationId,
        action: 'FILE_ASSET_DELETED',
        resource: 'FileAsset',
        resourceId: assetId,
      });
      await this.mutation.event(
        tx,
        'application.file.deleted.v1',
        'FileAsset',
        assetId,
        {
          applicationId,
          workspaceId: scope.application.workspaceId,
          actorId: actor.id,
        },
      );
      return asset.storageKey;
    });
    await this.storage.delete(result);
    return this.response(lang, 'files.asset.deleted', { id: assetId });
  }

  private async authorizeUpload(
    scope: Awaited<ReturnType<ApplicationRuntimePolicyService['resolve']>>,
    dto: UploadFileAssetDto,
    mimeType: string,
  ) {
    if (!dto.modelKey && !dto.fieldKey) {
      if (!scope.isOwner)
        throw new ForbiddenException({
          code: 'FILE_UPLOAD_CONTEXT_REQUIRED',
          message: 'Runtime members must provide modelKey and fieldKey.',
        });
      return;
    }
    if (!dto.modelKey || !dto.fieldKey)
      throw new ConflictException({
        code: 'FILE_UPLOAD_CONTEXT_INCOMPLETE',
        message: 'modelKey and fieldKey must be provided together.',
      });
    this.runtime.assertPermission(scope, `${dto.modelKey}.Create`);
    const release = await this.prisma.publishedVersion.findUnique({
      where: {
        applicationId_version: {
          applicationId: scope.application.id,
          version: scope.application.publishedVersion,
        },
      },
      select: { schemaSnapshot: true },
    });
    const schema = publishedSchemaSnapshot(release?.schemaSnapshot);
    const model = schema?.models.find(
      (candidate) =>
        candidate.key === dto.modelKey &&
        candidate.status === DataModelStatus.ACTIVE &&
        candidate.deletedAt === null,
    );
    const field = model?.fields.find(
      (candidate) => candidate.key === dto.fieldKey && !candidate.isDeprecated,
    );
    const fileFieldTypes = new Set<DataFieldType>([
      DataFieldType.FILE,
      DataFieldType.IMAGE,
      DataFieldType.MULTIPLE_FILES,
    ]);
    if (!field || !fileFieldTypes.has(field.type))
      throw new ConflictException({
        code: 'FILE_FIELD_CONTEXT_INVALID',
        message: 'Upload context must reference an active file field.',
      });
    if (field.type === DataFieldType.IMAGE && !mimeType.startsWith('image/'))
      throw new ConflictException({
        code: 'IMAGE_ASSET_MIME_INVALID',
        message: 'IMAGE fields accept image assets only.',
      });
  }

  private assertDeliveryLifecycle(status: ApplicationStatus) {
    if (
      !(
        [
          ApplicationStatus.DRAFT_ONLY,
          ApplicationStatus.ACTIVE,
          ApplicationStatus.MAINTENANCE,
        ] as ApplicationStatus[]
      ).includes(status)
    )
      throw new ConflictException({
        code: 'FILE_APPLICATION_LIFECYCLE_FORBIDDEN',
        message:
          'File upload and signed delivery are unavailable in this application lifecycle state.',
        status,
      });
  }

  private async lockMutableApplication(
    tx: Prisma.TransactionClient,
    applicationId: string,
  ) {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtext(${`${applicationId}:lifecycle`}))
    `;
    const rows = await tx.$queryRaw<Array<{ status: ApplicationStatus }>>`
      SELECT "status"
      FROM "Application"
      WHERE "id" = ${applicationId}::uuid AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    const application = rows[0];
    if (!application)
      throw new NotFoundException({
        code: 'APPLICATION_NOT_FOUND',
        message: 'Application was not found.',
      });
    this.assertDeliveryLifecycle(application.status);
  }

  private async asset(
    applicationId: string,
    assetId: string,
    delivery?: 'SIGNED' | 'PUBLIC',
  ) {
    const asset = await this.prisma.fileAsset.findFirst({
      where: {
        id: assetId,
        applicationId,
        status: FileAssetStatus.READY,
        deletedAt: null,
        application: {
          deletedAt: null,
          workspace: { deletedAt: null },
          ...(delivery === 'SIGNED'
            ? {
                status: {
                  in: [
                    ApplicationStatus.DRAFT_ONLY,
                    ApplicationStatus.ACTIVE,
                    ApplicationStatus.MAINTENANCE,
                  ],
                },
              }
            : {}),
          ...(delivery === 'PUBLIC'
            ? {
                status: ApplicationStatus.ACTIVE,
                publishedVersion: { gte: 1 },
              }
            : {}),
        },
      },
      include: { _count: { select: { references: true } } },
    });
    if (!asset)
      throw new NotFoundException({
        code: 'FILE_ASSET_NOT_FOUND',
        message: 'File asset was not found.',
      });
    return asset;
  }

  private safeName(value: string) {
    return (
      [...value]
        .map((character) => {
          const code = character.charCodeAt(0);
          return code <= 31 ||
            code === 127 ||
            character === '/' ||
            character === '\\'
            ? '_'
            : character;
        })
        .join('')
        .trim()
        .slice(0, 255) || 'file'
    );
  }

  private assertVisible(
    asset: { access: FileAssetAccess; createdBy: string },
    actorId: string,
    isOwner: boolean,
  ) {
    if (
      !isOwner &&
      asset.createdBy !== actorId &&
      asset.access !== FileAssetAccess.APPLICATION_PUBLIC
    )
      throw new NotFoundException({
        code: 'FILE_ASSET_NOT_FOUND',
        message: 'File asset was not found.',
      });
  }

  private view(asset: {
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: bigint;
    checksum: string;
    status: FileAssetStatus;
    access: string;
    version: number;
    createdBy: string;
    createdAt: Date;
    updatedAt: Date;
    _count?: { references: number };
  }) {
    return {
      id: asset.id,
      originalName: asset.originalName,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes.toString(),
      checksum: asset.checksum,
      status: asset.status,
      access: asset.access,
      version: asset.version,
      createdBy: asset.createdBy,
      createdAt: asset.createdAt,
      updatedAt: asset.updatedAt,
      referenceCount: asset._count?.references ?? 0,
    };
  }

  private response(
    lang: string,
    messageKey: Parameters<typeof buildLocalizedResponse>[1]['messageKey'],
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
      domain: 'files',
    });
  }
}
