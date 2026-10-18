import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { ApplicationStatus, DataModelStatus, Prisma } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { publishedSchemaSnapshot } from '@/modules/publishing/services/published-release';
import {
  RecordFieldDefinition,
  RecordValueService,
} from '@/modules/data-schema/services/record-value.service';

type Field = Prisma.DataFieldGetPayload<Record<string, never>>;
export type RecordPermissionAction =
  'View' | 'Create' | 'Update' | 'Delete' | 'Export';

@Injectable()
export class RecordSchemaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: ApplicationRuntimePolicyService,
    private readonly values: RecordValueService,
  ) {}

  async resolve(
    actor: AuthenticatedUser,
    applicationId: string,
    modelKey: string,
    action: RecordPermissionAction,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    const { application } = scope;
    if (
      application.status !== ApplicationStatus.ACTIVE ||
      application.publishedVersion < 1
    )
      throw new BadRequestException({
        code: 'APPLICATION_NOT_ACTIVE',
        message: 'Application records are available only after publishing.',
      });
    const release = await this.prisma.publishedVersion.findUnique({
      where: {
        applicationId_version: {
          applicationId,
          version: application.publishedVersion,
        },
      },
      select: { schemaSnapshot: true, version: true },
    });
    const schema = publishedSchemaSnapshot(release?.schemaSnapshot);
    if (!schema)
      throw new BadRequestException({
        code: 'RUNTIME_RELEASE_SCHEMA_MISSING',
        message: 'The active application release has no valid schema.',
      });
    const model = schema.models.find(
      (item) =>
        item.key === modelKey &&
        item.status === DataModelStatus.ACTIVE &&
        item.deletedAt === null,
    );
    if (!model)
      throw new BadRequestException({
        code: 'RUNTIME_MODEL_NOT_ACTIVE',
        message:
          'The model must be published and active before storing records.',
      });
    const relations = schema.relations.filter(
      (relation) =>
        relation.deletedAt === null &&
        (relation.sourceModelId === model.id ||
          relation.targetModelId === model.id),
    );
    const relationKeys = new Set(
      relations.map((relation) =>
        relation.sourceModelId === model.id
          ? relation.sourceKey
          : relation.targetKey,
      ),
    );
    const runtimeModel = {
      ...model,
      fields: model.fields.filter(({ key }) => !relationKeys.has(key)),
    };
    const permissionCode = `${model.key}.${action}`;
    if (action === 'Create' || action === 'Update' || action === 'Delete') {
      this.runtime.assertMutationAccess(scope);
      this.runtime.assertPermission(scope, permissionCode);
      const migration = await this.prisma.schemaChangePlan.findFirst({
        where: {
          applicationId,
          modelId: model.id,
          rolledBackAt: null,
          status: { in: ['BACKFILLING', 'READY', 'FAILED'] },
        },
        select: { id: true, status: true },
      });
      if (migration)
        throw new ConflictException({
          code: 'SCHEMA_CHANGE_WRITE_FROZEN',
          message:
            'Writes for this model are temporarily frozen while a schema change is being prepared for release.',
          planId: migration.id,
          status: migration.status,
        });
    }
    if (action !== 'Create' && action !== 'Update' && action !== 'Delete')
      this.runtime.assertPermission(scope, permissionCode);
    return {
      application,
      model: runtimeModel,
      role: scope.isOwner ? 'APPLICATION_OWNER' : undefined,
      membership: scope.membership,
      recordScopes: scope.recordScopes[permissionCode] ?? [],
      runtimeScope: scope,
      schema,
      releaseVersion: release!.version,
    };
  }

  normalize(data: Record<string, unknown>, fields: Field[], partial = false) {
    return this.values.normalize(data, fields, partial);
  }

  project(data: Prisma.JsonValue, fields: readonly RecordFieldDefinition[]) {
    return this.values.project(data, fields);
  }

  indexValue(field: Field, value: Prisma.JsonValue) {
    return this.values.indexValue(field, value);
  }

  uniqueHash(field: Field, value: Prisma.JsonValue) {
    return this.values.uniqueHash(field, value);
  }
}
