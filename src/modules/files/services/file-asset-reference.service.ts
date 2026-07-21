import { BadRequestException, Injectable } from '@nestjs/common';
import { DataFieldType, FileAssetStatus, Prisma } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';

type Field = Prisma.DataFieldGetPayload<Record<string, never>>;
type FileReference = { assetId: string; fieldId: string; position: number };
type ValidatedFileReference = FileReference & { type: DataFieldType };

@Injectable()
export class FileAssetReferenceService {
  constructor(private readonly prisma: PrismaService) {}

  async validate(
    applicationId: string,
    data: Record<string, Prisma.JsonValue>,
    fields: Field[],
  ): Promise<FileReference[]> {
    const references = fields.flatMap<ValidatedFileReference>((field) => {
      const value = data[field.key];
      if (value === null || value === undefined) return [];
      if (
        field.type === DataFieldType.IMAGE ||
        field.type === DataFieldType.FILE
      ) {
        return [
          {
            assetId: this.assetId(
              value,
              'Single file fields must contain one asset UUID.',
            ),
            fieldId: field.id,
            position: 0,
            type: field.type,
          },
        ];
      }
      if (field.type === DataFieldType.MULTIPLE_FILES) {
        if (!Array.isArray(value))
          this.invalid(
            'FILE_ASSET_ID_INVALID',
            'Multiple file fields must contain an array of asset UUIDs.',
          );
        return value.map((assetId, position) => ({
          assetId: this.assetId(
            assetId,
            'Multiple file fields must contain an array of asset UUIDs.',
          ),
          fieldId: field.id,
          position,
          type: field.type,
        }));
      }
      return [];
    });
    if (!references.length) return [];
    const assetIds = [...new Set(references.map(({ assetId }) => assetId))];
    if (
      assetIds.some(
        (id) =>
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            id,
          ),
      )
    )
      this.invalid(
        'FILE_ASSET_ID_INVALID',
        'File fields must contain asset UUID values.',
      );
    const assets = await this.prisma.fileAsset.findMany({
      where: {
        id: { in: assetIds },
        applicationId,
        status: FileAssetStatus.READY,
        deletedAt: null,
      },
      select: { id: true, mimeType: true },
    });
    const byId = new Map(assets.map((asset) => [asset.id, asset]));
    if (byId.size !== assetIds.length)
      this.invalid(
        'FILE_ASSET_SCOPE_INVALID',
        'One or more assets are unavailable in this application.',
      );
    for (const reference of references) {
      if (
        reference.type === DataFieldType.IMAGE &&
        !byId.get(reference.assetId)!.mimeType.startsWith('image/')
      )
        this.invalid(
          'IMAGE_ASSET_MIME_INVALID',
          'IMAGE fields accept image assets only.',
        );
    }
    return references.map(({ assetId, fieldId, position }) => ({
      assetId,
      fieldId,
      position,
    }));
  }

  async sync(
    tx: Prisma.TransactionClient,
    recordId: string,
    references: { assetId: string; fieldId: string; position: number }[],
  ) {
    const assetIds = [...new Set(references.map(({ assetId }) => assetId))];
    if (assetIds.length) {
      const locked = await tx.$queryRaw<
        { id: string; status: FileAssetStatus; deletedAt: Date | null }[]
      >(Prisma.sql`
        SELECT id, status, "deletedAt"
        FROM "FileAsset"
        WHERE id IN (${Prisma.join(assetIds)})
        FOR UPDATE
      `);
      if (
        locked.length !== assetIds.length ||
        locked.some(
          ({ status, deletedAt }) =>
            status !== FileAssetStatus.READY || deletedAt !== null,
        )
      )
        this.invalid(
          'FILE_ASSET_SCOPE_INVALID',
          'One or more assets became unavailable.',
        );
    }
    await tx.fileAssetReference.deleteMany({ where: { recordId } });
    if (!references.length) return;
    await tx.fileAssetReference.createMany({
      data: references.map((reference) => ({ recordId, ...reference })),
    });
    await tx.fileAsset.updateMany({
      where: { id: { in: assetIds } },
      data: { lastReferencedAt: new Date() },
    });
  }

  private invalid(code: string, message: string): never {
    throw new BadRequestException({ code, message });
  }

  private assetId(value: Prisma.JsonValue, message: string): string {
    if (typeof value !== 'string')
      this.invalid('FILE_ASSET_ID_INVALID', message);
    return value;
  }
}
