import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DataField,
  DataFieldType,
  Prisma,
  SchemaChangePlan,
  SchemaChangePlanStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  BackfillSchemaChangePlanDto,
  ExpectedSchemaChangePlanVersionDto,
  ProposeFieldChangeDto,
} from '@/modules/data-schema/dto/data-schema.dto';
import { SchemaSupportService } from '@/modules/data-schema/services/schema-support.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  RecordFieldDefinition,
  RecordValueService,
} from '@/modules/data-schema/services/record-value.service';
import { publishedSchemaSnapshot } from '@/modules/publishing/services/published-release';
import type { PublishedSchemaSnapshot } from '@/modules/publishing/services/publishing-compiler.service';

type Tx = Prisma.TransactionClient;
type Constraints = {
  required: boolean;
  unique: boolean;
  indexed: boolean;
  searchable: boolean;
  sortable: boolean;
  defaultValue: Prisma.JsonValue | null;
  validation: Prisma.JsonValue | null;
};
const ASSET_FIELD_TYPES = new Set<DataFieldType>([
  DataFieldType.FILE,
  DataFieldType.IMAGE,
  DataFieldType.MULTIPLE_FILES,
]);

@Injectable()
export class SchemaChangePlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SchemaSupportService,
    private readonly values: RecordValueService,
    private readonly mutation: ApplicationMutationService,
  ) {}

  async list(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId?: string,
  ) {
    await this.support.write(actor, applicationId);
    const scope = { applicationId, ...(modelId ? { modelId } : {}) };
    const include = {
      model: { select: { id: true, key: true, name: true, version: true } },
      field: { select: { id: true, key: true, label: true, version: true } },
    } as const;
    const [unresolved, historyPage] = await Promise.all([
      this.prisma.schemaChangePlan.findMany({
        where: {
          ...scope,
          rolledBackAt: null,
          status: {
            in: [
              SchemaChangePlanStatus.PROPOSED,
              SchemaChangePlanStatus.VALIDATED,
              SchemaChangePlanStatus.BACKFILLING,
              SchemaChangePlanStatus.READY,
              SchemaChangePlanStatus.FAILED,
            ],
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include,
      }),
      this.prisma.schemaChangePlan.findMany({
        where: {
          ...scope,
          OR: [
            { status: SchemaChangePlanStatus.ACTIVE },
            { rolledBackAt: { not: null } },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 101,
        include,
      }),
    ]);
    const historyTruncated = historyPage.length > 100;
    const plans = [...unresolved, ...historyPage.slice(0, 100)].sort(
      (left, right) =>
        right.createdAt.getTime() - left.createdAt.getTime() ||
        right.id.localeCompare(left.id, 'en-US'),
    );
    return this.support.response(lang, 'data.schemaChangePlans.retrieved', {
      plans: plans.map((plan) => this.present(plan)),
      history: { limit: 100, truncated: historyTruncated },
    });
  }

  async get(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    planId: string,
  ) {
    await this.support.write(actor, applicationId);
    const plan = await this.prisma.schemaChangePlan.findFirst({
      where: { id: planId, applicationId },
      include: {
        model: { select: { id: true, key: true, name: true, version: true } },
        field: { select: { id: true, key: true, label: true, version: true } },
      },
    });
    if (!plan) this.notFound();
    return this.support.response(lang, 'data.schemaChangePlan.retrieved', {
      plan: this.present(plan),
    });
  }

  async propose(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId: string,
    fieldId: string,
    dto: ProposeFieldChangeDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    const changedKeys = [
      'required',
      'unique',
      'indexed',
      'searchable',
      'sortable',
      'validation',
    ].filter((key) => dto[key as keyof ProposeFieldChangeDto] !== undefined);
    if (!changedKeys.length)
      throw new BadRequestException({
        code: 'SCHEMA_CHANGE_TARGET_EMPTY',
        message:
          'At least one supported constraint or index change is required.',
      });
    if (dto.backfillDefaultProvided && dto.backfillDefault === undefined)
      throw new BadRequestException({
        code: 'SCHEMA_CHANGE_BACKFILL_DEFAULT_MISSING',
        message:
          'backfillDefault must be supplied when backfillDefaultProvided is true.',
      });
    try {
      const plan = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, applicationId, modelId);
        const [app, draft, model, field] = await Promise.all([
          tx.application.findFirst({
            where: { id: applicationId, deletedAt: null },
            select: { publishedVersion: true },
          }),
          tx.applicationDraft.findUnique({ where: { applicationId } }),
          tx.dataModel.findFirst({
            where: { id: modelId, applicationId, deletedAt: null },
          }),
          tx.dataField.findFirst({
            where: { id: fieldId, modelId, isDeprecated: false },
          }),
        ]);
        if (!app || !draft || !model || !field) this.notFound();
        if (
          app.publishedVersion !== dto.expectedPublishedVersion ||
          draft.revision !== dto.expectedDraftRevision ||
          model.version !== dto.expectedModelVersion ||
          field.version !== dto.expectedFieldVersion
        )
          throw new ConflictException({
            code: 'SCHEMA_CHANGE_SOURCE_VERSION_CONFLICT',
            message: 'The application schema changed after it was loaded.',
          });
        if (field.isSystem)
          throw new BadRequestException({
            code: 'SCHEMA_CHANGE_SYSTEM_FIELD_UNSUPPORTED',
            message: 'System fields cannot be changed through a schema plan.',
          });
        if (field.type === DataFieldType.RELATION)
          throw new BadRequestException({
            code: 'SCHEMA_CHANGE_RELATION_FIELD_UNSUPPORTED',
            message:
              'Relation fields require a dedicated relation migration plan.',
          });
        if (ASSET_FIELD_TYPES.has(field.type))
          throw new BadRequestException({
            code: 'SCHEMA_CHANGE_ASSET_FIELD_UNSUPPORTED',
            message:
              'Asset-backed fields require an asset-aware migration plan.',
          });
        const source = this.constraints(field);
        const target: Constraints = {
          ...source,
          ...(dto.required !== undefined ? { required: dto.required } : {}),
          ...(dto.unique !== undefined ? { unique: dto.unique } : {}),
          ...(dto.indexed !== undefined ? { indexed: dto.indexed } : {}),
          ...(dto.searchable !== undefined
            ? { searchable: dto.searchable }
            : {}),
          ...(dto.sortable !== undefined ? { sortable: dto.sortable } : {}),
          ...(dto.validation !== undefined
            ? { validation: dto.validation as Prisma.JsonValue }
            : {}),
        };
        if (target.unique) target.indexed = true;
        this.values.assertValidationConfig(this.fieldWith(field, target));
        const weakened =
          (source.required && !target.required) ||
          (source.unique && !target.unique) ||
          (source.indexed && !target.indexed) ||
          (source.searchable && !target.searchable) ||
          (source.sortable && !target.sortable) ||
          (source.validation !== null &&
            !this.same(source.validation, target.validation));
        if (weakened)
          throw new BadRequestException({
            code: 'SCHEMA_CHANGE_KIND_UNSUPPORTED',
            message:
              'This release-safe plan version supports additive constraint/index strengthening only.',
          });
        if (this.same(source, target))
          throw new BadRequestException({
            code: 'SCHEMA_CHANGE_TARGET_UNCHANGED',
            message: 'The proposed constraints are identical to the field.',
          });
        if (
          target.required &&
          dto.backfillDefaultProvided &&
          dto.backfillDefault === null
        )
          throw new BadRequestException({
            code: 'SCHEMA_CHANGE_REQUIRED_DEFAULT_NULL',
            message:
              'A required field cannot use null as its backfill default.',
          });
        if (dto.backfillDefaultProvided && dto.backfillDefault !== null)
          this.values.normalizeValue(
            this.fieldWith(field, target),
            dto.backfillDefault,
          );
        const [activeSchema, activeRecord] = await Promise.all([
          this.activeReleaseSchema(tx, applicationId, app.publishedVersion),
          tx.applicationRecord.findFirst({
            where: { applicationId, modelId, deletedAt: null },
            select: { id: true },
          }),
        ]);
        const modelWasPublished = Boolean(
          activeSchema?.models.some(({ id }) => id === modelId),
        );
        if (!modelWasPublished && !activeRecord)
          throw new ConflictException({
            code: 'SCHEMA_CHANGE_PLAN_NOT_REQUIRED',
            message:
              'This draft-only empty model can be configured directly without a schema change plan.',
            modelId,
          });
        const created = await tx.schemaChangePlan.create({
          data: {
            applicationId,
            modelId,
            fieldId,
            sourcePublishedVersion: app.publishedVersion,
            sourceDraftRevision: draft.revision,
            sourceModelVersion: model.version,
            sourceFieldVersion: field.version,
            sourceConstraints: this.json(source),
            targetConstraints: this.json(target),
            backfill: this.json({
              defaultProvided: dto.backfillDefaultProvided,
              ...(dto.backfillDefaultProvided
                ? { defaultValue: dto.backfillDefault ?? null }
                : {}),
            }),
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
        await this.audit(
          tx,
          application.workspaceId,
          actor.id,
          created,
          'PROPOSED',
        );
        return created;
      });
      return this.support.response(lang, 'data.schemaChangePlan.proposed', {
        plan: this.present(plan),
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException({
          code: 'MODEL_SCHEMA_CHANGE_IN_PROGRESS',
          message: 'This model already has an unresolved schema change plan.',
        });
      throw error;
    }
  }

  async validate(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    planId: string,
    dto: ExpectedSchemaChangePlanVersionDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    const result = await this.prisma.$transaction(async (tx) => {
      const plan = await this.lockPlan(
        tx,
        applicationId,
        planId,
        dto.expectedVersion,
      );
      if (plan.status !== SchemaChangePlanStatus.PROPOSED)
        this.invalidState(plan, ['PROPOSED']);
      const context = await this.context(tx, plan);
      const stale = this.stale(plan, context);
      if (stale)
        return this.fail(
          tx,
          plan,
          actor.id,
          stale.code,
          stale.message,
          stale.metadata,
        );
      const preview = await this.inspect(tx, plan, context.field);
      if (!preview.preflightPassed)
        return this.fail(
          tx,
          plan,
          actor.id,
          'SCHEMA_CHANGE_VALIDATION_FAILED',
          'Existing records do not satisfy the proposed field constraints.',
          preview,
        );
      const updated = await tx.schemaChangePlan.update({
        where: { id: plan.id },
        data: {
          status: SchemaChangePlanStatus.VALIDATED,
          impact: this.json(preview),
          totalRecords: preview.totalRecords,
          validatedAt: new Date(),
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      await this.audit(
        tx,
        application.workspaceId,
        actor.id,
        updated,
        'VALIDATED',
      );
      return updated;
    });
    return this.support.response(lang, 'data.schemaChangePlan.validated', {
      preflightPassed: result.status === SchemaChangePlanStatus.VALIDATED,
      validationComplete:
        this.object(result.impact).validationComplete === true,
      authoritative: false,
      plan: this.present(result),
    });
  }

  async backfill(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    planId: string,
    dto: BackfillSchemaChangePlanDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    let expectedVersion = dto.expectedVersion;
    const started = await this.prisma.$transaction(async (tx) => {
      const plan = await this.lockPlan(
        tx,
        applicationId,
        planId,
        expectedVersion,
      );
      if (plan.status === SchemaChangePlanStatus.BACKFILLING) return plan;
      if (plan.status !== SchemaChangePlanStatus.VALIDATED)
        this.invalidState(plan, ['VALIDATED', 'BACKFILLING']);
      const context = await this.context(tx, plan);
      const stale = this.stale(plan, context);
      if (stale)
        return this.fail(
          tx,
          plan,
          actor.id,
          stale.code,
          stale.message,
          stale.metadata,
        );
      // Writes were allowed after preview. Revalidate under the same model lock
      // before exposing BACKFILLING and its hard write fence.
      const preview = await this.inspect(tx, plan, context.field);
      if (!preview.preflightPassed)
        return this.fail(
          tx,
          plan,
          actor.id,
          'SCHEMA_CHANGE_VALIDATION_FAILED',
          'Records changed after preview and no longer satisfy the target.',
          preview,
        );
      const updated = await tx.schemaChangePlan.update({
        where: { id: plan.id },
        data: {
          status: SchemaChangePlanStatus.BACKFILLING,
          impact: this.json(preview),
          totalRecords: preview.totalRecords,
          processedRecords: 0,
          cursorRecordId: null,
          backfillStartedAt: new Date(),
          lastErrorCode: null,
          lastErrorMessage: null,
          lastErrorMetadata: Prisma.JsonNull,
          failedAt: null,
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      await this.audit(
        tx,
        application.workspaceId,
        actor.id,
        updated,
        'BACKFILLING',
      );
      return updated;
    });
    if (started.status === SchemaChangePlanStatus.FAILED)
      return this.support.response(lang, 'data.schemaChangePlan.backfill', {
        complete: false,
        plan: this.present(started),
      });
    expectedVersion = started.version;
    try {
      const plan = await this.prisma.$transaction(async (tx) => {
        const current = await this.lockPlan(
          tx,
          applicationId,
          planId,
          expectedVersion,
        );
        if (current.status !== SchemaChangePlanStatus.BACKFILLING)
          this.invalidState(current, ['BACKFILLING']);
        const context = await this.context(tx, current, true);
        const target = this.target(current);
        const targetField = this.fieldWith(context.field, target);
        const records = await tx.applicationRecord.findMany({
          where: {
            applicationId,
            modelId: current.modelId,
            deletedAt: null,
            ...(current.cursorRecordId
              ? { id: { gt: current.cursorRecordId } }
              : {}),
          },
          orderBy: { id: 'asc' },
          take: dto.batchSize,
          select: { id: true, data: true },
        });
        for (const record of records)
          await this.rebuildRecord(tx, current, targetField, record, actor.id);
        const processed = current.processedRecords + records.length;
        const cursor = records.at(-1)?.id ?? current.cursorRecordId;
        const remaining = await tx.applicationRecord.count({
          where: {
            applicationId,
            modelId: current.modelId,
            deletedAt: null,
            ...(cursor ? { id: { gt: cursor } } : {}),
          },
        });
        if (remaining > 0)
          return tx.schemaChangePlan.update({
            where: { id: current.id },
            data: {
              processedRecords: processed,
              cursorRecordId: cursor,
              updatedBy: actor.id,
              version: { increment: 1 },
            },
          });
        const fieldUpdate = await tx.dataField.updateMany({
          where: {
            id: current.fieldId,
            modelId: current.modelId,
            version: current.sourceFieldVersion,
            isDeprecated: false,
          },
          data: {
            required: target.required,
            unique: target.unique,
            indexed: target.indexed || target.unique,
            searchable: target.searchable,
            sortable: target.sortable,
            validation: target.validation as Prisma.InputJsonValue,
            version: { increment: 1 },
          },
        });
        const modelUpdate = await tx.dataModel.updateMany({
          where: {
            id: current.modelId,
            applicationId,
            version: current.sourceModelVersion,
            deletedAt: null,
          },
          data: { version: { increment: 1 } },
        });
        if (!fieldUpdate.count || !modelUpdate.count)
          throw new ConflictException({
            code: 'SCHEMA_CHANGE_PLAN_STALE',
            message: 'The target field or model changed during backfill.',
          });
        await this.support.changed(tx, {
          actorId: actor.id,
          applicationId,
          workspaceId: application.workspaceId,
          action: 'READY',
          resource: 'SchemaChangePlan',
          resourceId: current.id,
          payload: {
            planId: current.id,
            modelId: current.modelId,
            fieldId: current.fieldId,
            processedRecords: processed,
          },
        });
        const draft = await tx.applicationDraft.findUniqueOrThrow({
          where: { applicationId },
          select: { revision: true },
        });
        return tx.schemaChangePlan.update({
          where: { id: current.id },
          data: {
            status: SchemaChangePlanStatus.READY,
            processedRecords: processed,
            cursorRecordId: cursor,
            targetDraftRevision: draft.revision,
            targetModelVersion: current.sourceModelVersion + 1,
            targetFieldVersion: current.sourceFieldVersion + 1,
            readyAt: new Date(),
            updatedBy: actor.id,
            version: { increment: 1 },
          },
        });
      });
      return this.support.response(lang, 'data.schemaChangePlan.backfill', {
        complete: plan.status === SchemaChangePlanStatus.READY,
        plan: this.present(plan),
      });
    } catch (error) {
      const failed = await this.markFailed(
        applicationId,
        planId,
        actor.id,
        expectedVersion,
        error,
      );
      if (failed)
        throw new ConflictException({
          code: 'SCHEMA_CHANGE_BACKFILL_FAILED',
          message:
            'The backfill batch failed and can be retried or rolled back.',
          plan: this.present(failed),
        });
      throw error;
    }
  }

  async retry(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    planId: string,
    dto: ExpectedSchemaChangePlanVersionDto,
  ) {
    await this.support.write(actor, applicationId);
    const plan = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockPlan(
        tx,
        applicationId,
        planId,
        dto.expectedVersion,
      );
      if (
        current.status !== SchemaChangePlanStatus.FAILED ||
        current.rolledBackAt
      )
        this.invalidState(current, ['FAILED']);
      const status = current.backfillStartedAt
        ? SchemaChangePlanStatus.BACKFILLING
        : SchemaChangePlanStatus.PROPOSED;
      const updated = await tx.schemaChangePlan.update({
        where: { id: current.id },
        data: {
          status,
          lastErrorCode: null,
          lastErrorMessage: null,
          lastErrorMetadata: Prisma.JsonNull,
          failedAt: null,
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      const app = await tx.application.findUniqueOrThrow({
        where: { id: applicationId },
        select: { workspaceId: true },
      });
      await this.audit(tx, app.workspaceId, actor.id, updated, 'RETRIED');
      return updated;
    });
    return this.support.response(lang, 'data.schemaChangePlan.retried', {
      plan: this.present(plan),
    });
  }

  async rollback(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    planId: string,
    dto: ExpectedSchemaChangePlanVersionDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    const plan = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockPlan(
        tx,
        applicationId,
        planId,
        dto.expectedVersion,
      );
      if (
        current.status === SchemaChangePlanStatus.ACTIVE ||
        current.rolledBackAt
      )
        this.invalidState(current, [
          'PROPOSED',
          'VALIDATED',
          'BACKFILLING',
          'READY',
          'FAILED',
        ]);
      await this.context(tx, current, true);
      const source = this.source(current);
      if (current.targetFieldVersion !== null) {
        const restored = await tx.dataField.updateMany({
          where: {
            id: current.fieldId,
            modelId: current.modelId,
            version: current.targetFieldVersion,
          },
          data: {
            required: source.required,
            unique: source.unique,
            indexed: source.indexed || source.unique,
            searchable: source.searchable,
            sortable: source.sortable,
            validation: source.validation as Prisma.InputJsonValue,
            version: { increment: 1 },
          },
        });
        if (!restored.count)
          throw new ConflictException({
            code: 'SCHEMA_CHANGE_ROLLBACK_STALE',
            message: 'The target field changed after the plan became ready.',
          });
        const restoredModel = await tx.dataModel.updateMany({
          where: {
            id: current.modelId,
            applicationId,
            version: current.targetModelVersion ?? undefined,
            deletedAt: null,
          },
          data: { version: { increment: 1 } },
        });
        if (!restoredModel.count)
          throw new ConflictException({
            code: 'SCHEMA_CHANGE_ROLLBACK_STALE',
            message: 'The target model changed after the plan became ready.',
          });
      }
      // Strengthening plans never remove source projections. Rollback can undo
      // additive projection rows set-wise. There is intentionally no row
      // preimage journal in v1: default-filled and codec-normalized record values
      // are retained as non-destructive data valid under the source schema.
      if (!source.unique)
        await tx.recordUniqueValue.deleteMany({
          where: {
            applicationId,
            modelId: current.modelId,
            fieldId: current.fieldId,
          },
        });
      if (!(
        source.indexed ||
        source.searchable ||
        source.sortable ||
        source.unique
      ))
        await tx.recordIndexValue.deleteMany({
          where: {
            applicationId,
            modelId: current.modelId,
            fieldId: current.fieldId,
          },
        });
      if (current.targetFieldVersion !== null)
        await this.support.changed(tx, {
          actorId: actor.id,
          applicationId,
          workspaceId: application.workspaceId,
          action: 'ROLLED_BACK',
          resource: 'SchemaChangePlan',
          resourceId: current.id,
          payload: {
            planId: current.id,
            modelId: current.modelId,
            fieldId: current.fieldId,
          },
        });
      const updated = await tx.schemaChangePlan.update({
        where: { id: current.id },
        data: {
          status: SchemaChangePlanStatus.FAILED,
          rolledBackAt: new Date(),
          rolledBackBy: actor.id,
          lastErrorCode: 'SCHEMA_CHANGE_ROLLED_BACK',
          lastErrorMessage: 'The schema change plan was rolled back.',
          lastErrorMetadata: Prisma.JsonNull,
          failedAt: current.failedAt ?? new Date(),
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      if (current.targetFieldVersion === null)
        await this.audit(
          tx,
          application.workspaceId,
          actor.id,
          updated,
          'ROLLED_BACK',
        );
      return updated;
    });
    return this.support.response(lang, 'data.schemaChangePlan.rolledBack', {
      plan: this.present(plan),
    });
  }

  async assertPublishable(
    tx: Tx,
    applicationId: string,
    expectedDraftRevision: number,
    publishedVersion: number,
  ) {
    const blockers = await tx.schemaChangePlan.findMany({
      where: {
        applicationId,
        rolledBackAt: null,
        status: {
          in: [
            SchemaChangePlanStatus.PROPOSED,
            SchemaChangePlanStatus.VALIDATED,
            SchemaChangePlanStatus.BACKFILLING,
            SchemaChangePlanStatus.FAILED,
          ],
        },
      },
      select: { id: true, status: true },
    });
    if (blockers.length)
      throw new ConflictException({
        code: 'SCHEMA_CHANGE_PLAN_BLOCKS_PUBLISH',
        message: 'Resolve all schema change plans before publishing.',
        plans: blockers,
      });
    const ready = await tx.schemaChangePlan.findMany({
      where: {
        applicationId,
        status: SchemaChangePlanStatus.READY,
        rolledBackAt: null,
      },
      include: { field: true, model: true },
    });
    for (const plan of ready) {
      if (
        plan.sourcePublishedVersion !== publishedVersion ||
        plan.targetDraftRevision === null ||
        expectedDraftRevision < plan.targetDraftRevision ||
        plan.targetFieldVersion !== plan.field.version ||
        plan.targetModelVersion !== plan.model.version ||
        !this.same(this.target(plan), this.constraints(plan.field))
      )
        throw new ConflictException({
          code: 'SCHEMA_CHANGE_PLAN_STALE',
          message: 'A ready schema change no longer matches the publish draft.',
          planId: plan.id,
        });
    }
    return ready;
  }

  async activateForRelease(
    tx: Tx,
    plans: readonly Pick<SchemaChangePlan, 'id' | 'version'>[],
    actorId: string,
    publishedVersionId: string,
    workspaceId: string,
  ) {
    for (const plan of plans) {
      const updated = await tx.schemaChangePlan.updateMany({
        where: {
          id: plan.id,
          version: plan.version,
          status: SchemaChangePlanStatus.READY,
          rolledBackAt: null,
        },
        data: {
          status: SchemaChangePlanStatus.ACTIVE,
          activatedVersionId: publishedVersionId,
          activatedAt: new Date(),
          updatedBy: actorId,
          version: { increment: 1 },
        },
      });
      if (!updated.count)
        throw new ConflictException({
          code: 'SCHEMA_CHANGE_PLAN_STALE',
          message: 'A schema change plan changed while publishing.',
          planId: plan.id,
        });
      const activated = await tx.schemaChangePlan.findUniqueOrThrow({
        where: { id: plan.id },
      });
      await this.audit(tx, workspaceId, actorId, activated, 'ACTIVE');
    }
  }

  async assertRuntimeWritable(
    tx: Tx,
    applicationId: string,
    modelId: string,
    expectedPublishedVersion: number,
    applicationWide = false,
  ) {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock_shared(
        hashtextextended(${`${applicationId}:publish-schema`}, 0)
      )
    `;
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock_shared(
        hashtextextended(${`${applicationId}:data-migration`}, 0)
      )
    `;
    const application = await tx.application.findUniqueOrThrow({
      where: { id: applicationId },
      select: { publishedVersion: true },
    });
    if (application.publishedVersion !== expectedPublishedVersion)
      throw new ConflictException({
        code: 'RUNTIME_RELEASE_VERSION_CONFLICT',
        message: 'The active release changed while this mutation was prepared.',
        currentPublishedVersion: application.publishedVersion,
      });
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock_shared(
        hashtextextended(${`${applicationId}:schema-change:${modelId}`}, 0)
      )
    `;
    const plan = await tx.schemaChangePlan.findFirst({
      where: {
        applicationId,
        ...(applicationWide ? {} : { modelId }),
        rolledBackAt: null,
        status: {
          in: [
            SchemaChangePlanStatus.BACKFILLING,
            SchemaChangePlanStatus.READY,
            SchemaChangePlanStatus.FAILED,
          ],
        },
      },
      select: { id: true, status: true },
    });
    if (plan)
      throw new ConflictException({
        code: 'SCHEMA_CHANGE_WRITE_FROZEN',
        message: applicationWide
          ? 'This cascading write is frozen while an application schema change is unresolved.'
          : 'Writes for this model are frozen until its schema change is completed or rolled back.',
        planId: plan.id,
        status: plan.status,
      });
  }

  async lockSchemaMutation(
    tx: Tx,
    applicationId: string,
    modelIds: readonly string[],
  ) {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`${applicationId}:publish-schema`}, 0)
      )
    `;
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`${applicationId}:data-migration`}, 0)
      )
    `;
    for (const modelId of [...new Set(modelIds)].sort())
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(
          hashtextextended(${`${applicationId}:schema-change:${modelId}`}, 0)
        )
      `;
  }

  async assertSchemaMutable(
    tx: Tx,
    applicationId: string,
    modelIds: readonly string[],
  ) {
    const scopedModelIds = [...new Set(modelIds)].sort();
    await this.lockSchemaMutation(tx, applicationId, scopedModelIds);
    if (!scopedModelIds.length) return;
    const plan = await tx.schemaChangePlan.findFirst({
      where: {
        applicationId,
        modelId: { in: scopedModelIds },
        rolledBackAt: null,
        status: {
          in: [
            SchemaChangePlanStatus.PROPOSED,
            SchemaChangePlanStatus.VALIDATED,
            SchemaChangePlanStatus.BACKFILLING,
            SchemaChangePlanStatus.READY,
            SchemaChangePlanStatus.FAILED,
          ],
        },
      },
      select: { id: true, modelId: true, status: true },
    });
    if (plan)
      throw new ConflictException({
        code: 'MODEL_SCHEMA_CHANGE_IN_PROGRESS',
        message:
          'Resolve the model schema change plan before editing its schema.',
        planId: plan.id,
        modelId: plan.modelId,
        status: plan.status,
      });
  }

  async activeReleaseSchema(
    tx: Tx,
    applicationId: string,
    publishedVersion: number,
  ): Promise<PublishedSchemaSnapshot | null> {
    if (publishedVersion < 1) return null;
    const release = await tx.publishedVersion.findUnique({
      where: {
        applicationId_version: { applicationId, version: publishedVersion },
      },
      select: { schemaSnapshot: true },
    });
    const snapshot = publishedSchemaSnapshot(release?.schemaSnapshot);
    if (!snapshot)
      throw new ConflictException({
        code: 'ACTIVE_RELEASE_SCHEMA_INVALID',
        message:
          'The active release schema is unavailable. Publish a valid release before changing constraints.',
      });
    return snapshot;
  }

  private async inspect(tx: Tx, plan: SchemaChangePlan, field: DataField) {
    const target = this.target(plan);
    const targetField = this.fieldWith(field, target);
    this.values.assertValidationConfig(targetField);
    const backfill = this.object(plan.backfill);
    const defaultProvided = backfill.defaultProvided === true;
    const defaultValue = backfill.defaultValue;
    const where = {
      applicationId: plan.applicationId,
      modelId: plan.modelId,
      deletedAt: null,
    } as const;
    const totalRecords = await tx.applicationRecord.count({ where });
    const previewLimit = 5_000;
    let missingRequired = 0;
    let unsupportedValues = 0;
    let duplicateValues = 0;
    const missingRecordIds: string[] = [];
    const unsupportedRecordIds: string[] = [];
    const duplicateRecordIds: string[] = [];
    const unique = new Map<string, string>();
    let cursor: string | undefined;
    let validationScannedRecords = 0;
    do {
      const records = await tx.applicationRecord.findMany({
        where: { ...where, ...(cursor ? { id: { gt: cursor } } : {}) },
        orderBy: { id: 'asc' },
        take: Math.min(500, previewLimit - validationScannedRecords),
        select: { id: true, data: true },
      });
      for (const record of records) {
        const data = this.object(record.data);
        let value = data[field.key];
        if ((value === undefined || value === null) && target.required) {
          if (defaultProvided) value = defaultValue;
          else {
            missingRequired += 1;
            if (missingRecordIds.length < 20) missingRecordIds.push(record.id);
            continue;
          }
        }
        if (value === undefined || value === null) continue;
        let normalized: Prisma.JsonValue;
        try {
          normalized = this.values.normalizeValue(targetField, value);
        } catch {
          unsupportedValues += 1;
          if (unsupportedRecordIds.length < 20)
            unsupportedRecordIds.push(record.id);
          continue;
        }
        if (target.unique) {
          const hash = this.values.uniqueHash(targetField, normalized);
          const first = unique.get(hash);
          if (first) {
            duplicateValues += 1;
            if (duplicateRecordIds.length < 20)
              duplicateRecordIds.push(first, record.id);
          } else unique.set(hash, record.id);
        }
      }
      validationScannedRecords += records.length;
      cursor = records.at(-1)?.id;
      if (records.length < 500 || validationScannedRecords >= previewLimit)
        break;
    } while (cursor && validationScannedRecords < previewLimit);
    return {
      preflightPassed:
        missingRequired === 0 &&
        unsupportedValues === 0 &&
        duplicateValues === 0,
      totalRecords,
      missingRequired,
      unsupportedValues,
      duplicateValues,
      validationScannedRecords,
      validationComplete: validationScannedRecords === totalRecords,
      validationLimit: previewLimit,
      authoritative: false,
      samples: {
        missingRecordIds: [...new Set(missingRecordIds)],
        unsupportedRecordIds: [...new Set(unsupportedRecordIds)],
        duplicateRecordIds: [...new Set(duplicateRecordIds)].slice(0, 20),
      },
    };
  }

  private async rebuildRecord(
    tx: Tx,
    plan: SchemaChangePlan,
    field: RecordFieldDefinition,
    record: { id: string; data: Prisma.JsonValue },
    actorId: string,
    applyDefault = true,
  ) {
    const data = this.object(record.data);
    const backfill = this.object(plan.backfill);
    let value = data[field.key];
    let changed = false;
    if (
      applyDefault &&
      field.required &&
      (value === undefined || value === null) &&
      backfill.defaultProvided === true
    ) {
      value = this.values.normalizeValue(field, backfill.defaultValue);
      data[field.key] = value;
      changed = true;
    } else if (value !== undefined && value !== null) {
      value = this.values.normalizeValue(field, value);
      if (JSON.stringify(value) !== JSON.stringify(data[field.key])) {
        data[field.key] = value;
        changed = true;
      }
    }
    if (field.required && (value === undefined || value === null))
      throw new ConflictException({
        code: 'SCHEMA_CHANGE_REQUIRED_VALUE_MISSING',
        message: 'A required value is missing during backfill.',
        recordId: record.id,
      });
    if (changed)
      await tx.applicationRecord.update({
        where: { id: record.id },
        data: {
          data: this.json(data),
          updatedBy: actorId,
          version: { increment: 1 },
        },
      });
    await tx.recordIndexValue.deleteMany({
      where: { recordId: record.id, fieldId: field.id },
    });
    await tx.recordUniqueValue.deleteMany({
      where: { recordId: record.id, fieldId: field.id },
    });
    if (value === undefined || value === null) return;
    if (field.indexed || field.searchable || field.sortable || field.unique) {
      const index = this.values.indexValue(field, value);
      if (index)
        await tx.recordIndexValue.create({
          data: {
            applicationId: plan.applicationId,
            modelId: plan.modelId,
            recordId: record.id,
            ...index,
          },
        });
    }
    if (field.unique)
      await tx.recordUniqueValue.create({
        data: {
          applicationId: plan.applicationId,
          modelId: plan.modelId,
          recordId: record.id,
          fieldId: field.id,
          valueHash: this.values.uniqueHash(field, value),
        },
      });
  }

  private async context(tx: Tx, plan: SchemaChangePlan, allowTarget = false) {
    const [app, draft, model, field] = await Promise.all([
      tx.application.findUniqueOrThrow({ where: { id: plan.applicationId } }),
      tx.applicationDraft.findUniqueOrThrow({
        where: { applicationId: plan.applicationId },
      }),
      tx.dataModel.findUniqueOrThrow({ where: { id: plan.modelId } }),
      tx.dataField.findUniqueOrThrow({ where: { id: plan.fieldId } }),
    ]);
    if (!allowTarget && (model.deletedAt || field.isDeprecated))
      throw new ConflictException({
        code: 'SCHEMA_CHANGE_PLAN_STALE',
        message: 'The target field or model is no longer active.',
      });
    return { app, draft, model, field };
  }

  private stale(
    plan: SchemaChangePlan,
    context: Awaited<ReturnType<SchemaChangePlansService['context']>>,
  ) {
    const mismatch = {
      publishedVersion: context.app.publishedVersion,
      draftRevision: context.draft.revision,
      modelVersion: context.model.version,
      fieldVersion: context.field.version,
    };
    if (
      context.app.publishedVersion !== plan.sourcePublishedVersion ||
      context.draft.revision < plan.sourceDraftRevision ||
      context.model.version !== plan.sourceModelVersion ||
      context.field.version !== plan.sourceFieldVersion ||
      !this.same(this.source(plan), this.constraints(context.field))
    )
      return {
        code: 'SCHEMA_CHANGE_PLAN_STALE',
        message: 'The source draft, model, field, or active release changed.',
        metadata: mismatch,
      };
    return null;
  }

  private async lockPlan(
    tx: Tx,
    applicationId: string,
    planId: string,
    expectedVersion: number,
  ) {
    const identity = await tx.schemaChangePlan.findFirst({
      where: { id: planId, applicationId },
      select: { modelId: true },
    });
    if (!identity) this.notFound();
    await this.lock(tx, applicationId, identity.modelId);
    const plan = await tx.schemaChangePlan.findFirst({
      where: { id: planId, applicationId },
    });
    if (!plan) this.notFound();
    if (plan.version !== expectedVersion)
      throw new ConflictException({
        code: 'SCHEMA_CHANGE_PLAN_VERSION_CONFLICT',
        message: 'The schema change plan was changed by another request.',
        currentVersion: plan.version,
      });
    return plan;
  }

  private lock(tx: Tx, applicationId: string, modelId: string) {
    return this.lockSchemaMutation(tx, applicationId, [modelId]);
  }

  private async fail(
    tx: Tx,
    plan: SchemaChangePlan,
    actorId: string,
    code: string,
    message: string,
    metadata?: unknown,
  ) {
    const updated = await tx.schemaChangePlan.update({
      where: { id: plan.id },
      data: {
        status: SchemaChangePlanStatus.FAILED,
        lastErrorCode: code,
        lastErrorMessage: message,
        lastErrorMetadata:
          metadata === undefined ? Prisma.JsonNull : this.json(metadata),
        failedAt: new Date(),
        updatedBy: actorId,
        version: { increment: 1 },
      },
    });
    const app = await tx.application.findUniqueOrThrow({
      where: { id: plan.applicationId },
      select: { workspaceId: true },
    });
    await this.audit(tx, app.workspaceId, actorId, updated, 'FAILED');
    return updated;
  }

  private async markFailed(
    applicationId: string,
    planId: string,
    actorId: string,
    attemptedVersion: number,
    error: unknown,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const identity = await tx.schemaChangePlan.findFirst({
        where: {
          id: planId,
          applicationId,
          status: SchemaChangePlanStatus.BACKFILLING,
        },
        select: { modelId: true },
      });
      if (!identity) return null;
      await this.lock(tx, applicationId, identity.modelId);
      const current = await tx.schemaChangePlan.findFirst({
        where: {
          id: planId,
          applicationId,
          status: SchemaChangePlanStatus.BACKFILLING,
          rolledBackAt: null,
          version: attemptedVersion,
        },
      });
      if (!current) return null;
      const code =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
          ? 'SCHEMA_CHANGE_UNIQUE_COLLISION'
          : 'SCHEMA_CHANGE_BACKFILL_BATCH_FAILED';
      return this.fail(
        tx,
        current,
        actorId,
        code,
        'The backfill batch failed. Retry the batch or roll back the plan.',
      );
    });
  }

  private async audit(
    tx: Tx,
    workspaceId: string,
    actorId: string,
    plan: SchemaChangePlan,
    action: string,
  ) {
    // Metadata only: never include target defaults, validation contents, or row data.
    await this.mutation.audit(tx, {
      actorId,
      applicationId: plan.applicationId,
      workspaceId,
      action,
      resource: 'SchemaChangePlan',
      resourceId: plan.id,
      newValue: {
        planId: plan.id,
        modelId: plan.modelId,
        fieldId: plan.fieldId,
        status: plan.status,
      },
    });
    await this.mutation.event(
      tx,
      `builder.schema_change_plan.${action.toLowerCase()}.v1`,
      'SchemaChangePlan',
      plan.id,
      {
        applicationId: plan.applicationId,
        workspaceId,
        actorId,
        planId: plan.id,
        modelId: plan.modelId,
        fieldId: plan.fieldId,
        status: plan.status,
      },
    );
  }

  private constraints(field: DataField): Constraints {
    return {
      required: field.required,
      unique: field.unique,
      indexed: field.indexed,
      searchable: field.searchable,
      sortable: field.sortable,
      defaultValue: field.defaultValue,
      validation: field.validation,
    };
  }

  private fieldWith(field: DataField, constraints: Constraints) {
    return { ...field, ...constraints } as RecordFieldDefinition;
  }

  private source(plan: Pick<SchemaChangePlan, 'sourceConstraints'>) {
    return this.object(plan.sourceConstraints) as Constraints;
  }

  private target(plan: Pick<SchemaChangePlan, 'targetConstraints'>) {
    return this.object(plan.targetConstraints) as Constraints;
  }

  private object(value: unknown): Record<string, Prisma.JsonValue> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, Prisma.JsonValue>)
      : {};
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private same(left: unknown, right: unknown) {
    return (
      this.values.canonicalString(left) === this.values.canonicalString(right)
    );
  }

  private invalidState(plan: SchemaChangePlan, expected: string[]): never {
    throw new ConflictException({
      code: 'SCHEMA_CHANGE_PLAN_STATE_CONFLICT',
      message: `Plan is ${plan.status}; expected ${expected.join(' or ')}.`,
      status: plan.status,
      version: plan.version,
    });
  }

  private notFound(): never {
    throw new NotFoundException({
      code: 'SCHEMA_CHANGE_PLAN_NOT_FOUND',
      message: 'Schema change plan was not found.',
    });
  }

  private present<T extends SchemaChangePlan>(plan: T) {
    const rolledBack = Boolean(plan.rolledBackAt);
    const allowedActions =
      rolledBack || plan.status === 'ACTIVE'
        ? []
        : plan.status === 'PROPOSED'
          ? ['VALIDATE', 'ROLLBACK']
          : plan.status === 'VALIDATED'
            ? ['BACKFILL', 'ROLLBACK']
            : plan.status === 'BACKFILLING'
              ? ['BACKFILL', 'ROLLBACK']
              : plan.status === 'READY'
                ? ['ROLLBACK']
                : plan.status === 'FAILED'
                  ? ['RETRY', 'ROLLBACK']
                  : [];
    return {
      ...plan,
      allowedActions,
      progress: {
        processed: plan.processedRecords,
        total: plan.totalRecords,
        complete: plan.status === 'READY' || plan.status === 'ACTIVE',
      },
    };
  }
}
