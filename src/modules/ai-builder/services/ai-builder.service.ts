import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type AiBuilderPlan,
  AiBuilderMessageRole,
  AiBuilderPlanStatus,
  ApplicationPanelSurfaceType,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  ApplicationCatalogValidatorService,
  type ApplicationTemplateDefinition,
} from '@/modules/applications/services/application-catalog-validator.service';
import { ApplicationTemplateMaterializerService } from '@/modules/applications/services/application-template-materializer.service';
import {
  ApplyAiBuilderPlanDto,
  CreateAiBuilderSessionDto,
  SendAiBuilderMessageDto,
} from '@/modules/ai-builder/dto/ai-builder.dto';
import { AiBuilderOpenAiService } from '@/modules/ai-builder/services/ai-builder-openai.service';
import { RecordsService } from '@/modules/records/services/records.service';

const EDITOR_ROLES = [WorkspaceMemberRole.OWNER, WorkspaceMemberRole.ADMIN];
type AiDemoRecord = { modelKey: string; data: Record<string, unknown> };
type PreparedAiPlan = {
  definition: ApplicationTemplateDefinition;
  demoRecords: AiDemoRecord[];
  stored: Prisma.InputJsonValue;
};

@Injectable()
export class AiBuilderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly validator: ApplicationCatalogValidatorService,
    private readonly materializer: ApplicationTemplateMaterializerService,
    private readonly openAi: AiBuilderOpenAiService,
    private readonly records: RecordsService,
  ) {}

  async list(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.policy.require(actor, applicationId, EDITOR_ROLES);
    const sessions = await this.prisma.aiBuilderSession.findMany({
      where: { applicationId },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: {
        _count: { select: { messages: true, plans: true } },
        plans: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, status: true, createdAt: true },
        },
      },
    });
    return this.response(lang, { sessions });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreateAiBuilderSessionDto,
  ) {
    const { application } = await this.policy.require(
      actor,
      applicationId,
      EDITOR_ROLES,
    );
    const session = await this.prisma.aiBuilderSession.create({
      data: {
        applicationId,
        workspaceId: application.workspaceId,
        createdBy: actor.id,
        title: dto.title?.trim() || `AI plan for ${application.name}`,
      },
    });
    return this.response(lang, { session });
  }

  async detail(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    sessionId: string,
  ) {
    await this.policy.require(actor, applicationId, EDITOR_ROLES);
    const session = await this.session(applicationId, sessionId);
    const full = await this.prisma.aiBuilderSession.findUniqueOrThrow({
      where: { id: session.id },
      include: {
        messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        plans: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
      },
    });
    return this.response(lang, { session: full });
  }

  async message(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    sessionId: string,
    dto: SendAiBuilderMessageDto,
  ) {
    const { application } = await this.policy.require(
      actor,
      applicationId,
      EDITOR_ROLES,
    );
    const session = await this.session(applicationId, sessionId);
    if (session.status !== 'ACTIVE')
      throw new ConflictException({
        code: 'AI_BUILDER_SESSION_ARCHIVED',
        message: 'This AI Builder session is archived.',
      });
    if (!application.draft)
      throw new NotFoundException({
        code: 'APPLICATION_DRAFT_NOT_FOUND',
        message: 'Application draft was not found.',
      });

    const history = (
      await this.prisma.aiBuilderMessage.findMany({
        where: { sessionId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 39,
        select: { role: true, content: true },
      })
    ).reverse();
    history.push({
      role: AiBuilderMessageRole.USER,
      content: dto.message.trim(),
    });
    const [existingModelCount, existingPageCount] = await Promise.all([
      this.prisma.dataModel.count({ where: { applicationId } }),
      this.prisma.builderPage.count({
        where: {
          applicationId,
          isSystem: false,
          deletedAt: null,
          panel: { surfaceType: ApplicationPanelSurfaceType.DASHBOARD },
        },
      }),
    ]);
    const result = await this.openAi.respond({
      language: lang,
      workspaceId: application.workspaceId,
      applicationName: application.name,
      existingModelCount,
      existingPageCount,
      messages: history,
    });

    let preparedPlan: PreparedAiPlan | undefined;
    if (result.readyToPlan) {
      if (!result.plan)
        throw new BadGatewayException({
          code: 'AI_BUILDER_PLAN_MISSING',
          message: 'AI marked the response ready without returning a plan.',
        });
      preparedPlan = this.aiPlan(result.plan);
      if (
        !preparedPlan.definition.models.length ||
        !preparedPlan.definition.pages.length
      )
        throw new BadGatewayException({
          code: 'AI_BUILDER_PLAN_EMPTY',
          message: 'AI returned an empty application plan.',
        });
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      const user = await tx.aiBuilderMessage.create({
        data: {
          sessionId,
          role: AiBuilderMessageRole.USER,
          content: dto.message.trim(),
        },
      });
      const assistant = await tx.aiBuilderMessage.create({
        data: {
          sessionId,
          role: AiBuilderMessageRole.ASSISTANT,
          content: result.assistantMessage.trim(),
          metadata: this.json(result.metadata),
        },
      });
      let plan: AiBuilderPlan | null = null;
      if (preparedPlan) {
        await tx.aiBuilderPlan.updateMany({
          where: { sessionId, status: AiBuilderPlanStatus.DRAFT },
          data: { status: AiBuilderPlanStatus.SUPERSEDED },
        });
        plan = await tx.aiBuilderPlan.create({
          data: {
            sessionId,
            requirementsSummary: result.requirementsSummary.trim(),
            plan: preparedPlan.stored,
            baseDraftRevision: application.draft!.revision,
          },
        });
      }
      await tx.aiBuilderSession.update({
        where: { id: sessionId },
        data: {
          ...(session.title ? {} : { title: dto.message.trim().slice(0, 160) }),
        },
      });
      return { user, assistant, plan };
    });
    return this.response(lang, saved);
  }

  async plan(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    sessionId: string,
    planId: string,
  ) {
    await this.policy.require(actor, applicationId, EDITOR_ROLES);
    await this.session(applicationId, sessionId);
    const plan = await this.prisma.aiBuilderPlan.findFirst({
      where: { id: planId, sessionId },
    });
    if (!plan) this.planNotFound();
    return this.response(lang, {
      plan,
      preview: this.preview(plan.plan),
      publishRequiresExplicitUserAction: true,
    });
  }

  async apply(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    sessionId: string,
    planId: string,
    dto: ApplyAiBuilderPlanDto,
  ) {
    const { application } = await this.policy.require(
      actor,
      applicationId,
      EDITOR_ROLES,
    );
    await this.session(applicationId, sessionId);
    const plan = await this.prisma.aiBuilderPlan.findFirst({
      where: { id: planId, sessionId },
    });
    if (!plan) this.planNotFound();
    if (plan.status !== AiBuilderPlanStatus.DRAFT)
      throw new ConflictException({
        code: 'AI_BUILDER_PLAN_NOT_APPLICABLE',
        message: 'Only a draft AI plan can be applied.',
      });
    if (
      !application.draft ||
      dto.expectedDraftRevision !== application.draft.revision ||
      plan.baseDraftRevision !== application.draft.revision
    )
      this.draftConflict();
    const [existingModelCount, existingPageCount] = await Promise.all([
      this.prisma.dataModel.count({ where: { applicationId } }),
      this.prisma.builderPage.count({
        where: {
          applicationId,
          isSystem: false,
          deletedAt: null,
          panel: { surfaceType: ApplicationPanelSurfaceType.DASHBOARD },
        },
      }),
    ]);
    if (existingModelCount || existingPageCount)
      throw new BadRequestException({
        code: 'AI_BUILDER_EMPTY_DRAFT_REQUIRED',
        message:
          'AI Builder v1 applies full plans only to an application with no data models or dashboard pages.',
      });
    const panel =
      application.panels.find(
        (item) =>
          item.id === dto.panelId &&
          item.isActive &&
          item.surfaceType === ApplicationPanelSurfaceType.DASHBOARD,
      ) ??
      (!dto.panelId
        ? (application.panels.find(
            (item) =>
              item.isDefault &&
              item.isActive &&
              item.surfaceType === ApplicationPanelSurfaceType.DASHBOARD,
          ) ??
          application.panels.find(
            (item) =>
              item.isActive &&
              item.surfaceType === ApplicationPanelSurfaceType.DASHBOARD,
          ))
        : undefined);
    if (!panel)
      throw new NotFoundException({
        code: 'PANEL_NOT_FOUND',
        message: 'An active dashboard panel was not found.',
      });
    const preparedPlan = this.aiPlan(plan.plan);

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const lockedRevision = await this.lockDraft(tx, applicationId);
        if (
          lockedRevision !== dto.expectedDraftRevision ||
          lockedRevision !== plan.baseDraftRevision
        )
          this.draftConflict();
        const [modelCount, pageCount] = await Promise.all([
          tx.dataModel.count({ where: { applicationId } }),
          tx.builderPage.count({
            where: {
              applicationId,
              isSystem: false,
              deletedAt: null,
              panel: {
                surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
              },
            },
          }),
        ]);
        if (modelCount || pageCount)
          throw new ConflictException({
            code: 'AI_BUILDER_DRAFT_NOT_EMPTY',
            message: 'The draft is no longer empty.',
          });
        const pageOrderOffset = await tx.builderPage.count({
          where: { panelId: panel.id, deletedAt: null },
        });
        const materialized = await this.materializer.materialize(tx, {
          applicationId,
          panelId: panel.id,
          actorId: actor.id,
          accessMode: application.accessMode,
          definition: preparedPlan.definition,
          pageOrderOffset,
        });
        const draft = await this.mutation.touchDraft(
          tx,
          applicationId,
          actor.id,
        );
        await tx.aiBuilderPlan.update({
          where: { id: planId },
          data: {
            status: AiBuilderPlanStatus.APPLIED,
            appliedDraftRevision: draft.revision,
            appliedBy: actor.id,
            appliedAt: new Date(),
          },
        });
        await tx.aiBuilderPlan.updateMany({
          where: {
            sessionId,
            id: { not: planId },
            status: AiBuilderPlanStatus.DRAFT,
          },
          data: { status: AiBuilderPlanStatus.SUPERSEDED },
        });
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          applicationId,
          action: 'AI_BUILDER_PLAN_APPLIED',
          resource: 'AiBuilderPlan',
          resourceId: planId,
          newValue: {
            sessionId,
            panelId: panel.id,
            draftRevision: draft.revision,
            ...materialized,
          },
        });
        await this.mutation.event(
          tx,
          'ai-builder.plan.applied.v1',
          'AiBuilderPlan',
          planId,
          {
            applicationId,
            workspaceId: application.workspaceId,
            actorId: actor.id,
            draftRevision: draft.revision,
          },
        );
        return { ...materialized, draftRevision: draft.revision };
      });
      const seedResult = await this.seedDemoRecords(
        lang,
        actor,
        applicationId,
        preparedPlan.demoRecords,
      );
      return this.response(lang, {
        result: { ...result, ...seedResult },
        previewReady: true,
        published: false,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException({
          code: 'AI_BUILDER_IDENTIFIER_CONFLICT',
          message: 'A generated model, field, page, or slug is already in use.',
        });
      throw error;
    }
  }

  private async session(applicationId: string, sessionId: string) {
    const session = await this.prisma.aiBuilderSession.findFirst({
      where: { id: sessionId, applicationId },
    });
    if (!session)
      throw new NotFoundException({
        code: 'AI_BUILDER_SESSION_NOT_FOUND',
        message: 'AI Builder session was not found.',
      });
    return session;
  }

  private async lockDraft(tx: Prisma.TransactionClient, applicationId: string) {
    const rows = await tx.$queryRaw<Array<{ revision: number }>>(
      Prisma.sql`SELECT "revision" FROM "ApplicationDraft" WHERE "applicationId" = ${applicationId}::uuid FOR UPDATE`,
    );
    if (!rows[0])
      throw new NotFoundException({
        code: 'APPLICATION_DRAFT_NOT_FOUND',
        message: 'Application draft was not found.',
      });
    return rows[0].revision;
  }

  private aiPlan(value: unknown): PreparedAiPlan {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      this.invalidAiPlan('Plan must be an object.');
    const raw = value as Record<string, unknown>;
    const definition = this.validator.template({
      schemaVersion: raw.schemaVersion,
      models: raw.models,
      pages: raw.pages,
    });
    const source = raw.demoRecords ?? [];
    if (!Array.isArray(source) || source.length > 50)
      this.invalidAiPlan('demoRecords must contain at most 50 records.');
    const models = new Map(
      definition.models.map((model) => [
        model.key,
        new Set(model.fields.map((field) => field.key)),
      ]),
    );
    const perModel = new Map<string, number>();
    const demoRecords = source.map((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        this.invalidAiPlan(`demoRecords[${index}] must be an object.`);
      const record = item as Record<string, unknown>;
      if (typeof record.modelKey !== 'string' || !models.has(record.modelKey))
        this.invalidAiPlan(`demoRecords[${index}] has an unknown modelKey.`);
      let data: unknown = record.data;
      if (data === undefined && typeof record.dataJson === 'string')
        try {
          data = JSON.parse(record.dataJson);
        } catch {
          this.invalidAiPlan(`demoRecords[${index}].dataJson is invalid JSON.`);
        }
      if (!data || typeof data !== 'object' || Array.isArray(data))
        this.invalidAiPlan(`demoRecords[${index}] data must be an object.`);
      const allowed = models.get(record.modelKey)!;
      for (const [key, fieldValue] of Object.entries(
        data as Record<string, unknown>,
      )) {
        if (!allowed.has(key))
          this.invalidAiPlan(
            `demoRecords[${index}] contains unknown field ${key}.`,
          );
        if (!this.demoValue(fieldValue))
          this.invalidAiPlan(
            `demoRecords[${index}].${key} must be a primitive value or primitive array.`,
          );
      }
      const count = (perModel.get(record.modelKey) ?? 0) + 1;
      if (count > 5)
        this.invalidAiPlan(
          `Demo data is limited to five records per model (${record.modelKey}).`,
        );
      perModel.set(record.modelKey, count);
      return {
        modelKey: record.modelKey,
        data: data as Record<string, unknown>,
      };
    });
    return {
      definition,
      demoRecords,
      stored: this.json({ ...definition, demoRecords }),
    };
  }

  private demoValue(value: unknown): boolean {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    )
      return true;
    return (
      Array.isArray(value) &&
      value.every(
        (item) =>
          item === null ||
          typeof item === 'string' ||
          typeof item === 'number' ||
          typeof item === 'boolean',
      )
    );
  }

  private async seedDemoRecords(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    records: AiDemoRecord[],
  ) {
    let seededRecordCount = 0;
    const seedErrors: Array<{
      modelKey: string;
      code: string;
      message: string;
    }> = [];
    for (const record of records)
      try {
        await this.records.create(lang, actor, applicationId, record.modelKey, {
          data: record.data,
          relations: [],
        });
        seededRecordCount += 1;
      } catch (error) {
        const exception = error as {
          response?: { code?: string; message?: string };
          message?: string;
        };
        seedErrors.push({
          modelKey: record.modelKey,
          code: exception.response?.code ?? 'DEMO_RECORD_SEED_FAILED',
          message:
            exception.response?.message ??
            exception.message ??
            'Demo record could not be created.',
        });
      }
    return { seededRecordCount, seedErrors };
  }

  private preview(value: Prisma.JsonValue) {
    const { definition, demoRecords } = this.aiPlan(value);
    return {
      models: definition.models.map((model) => ({
        key: model.key,
        name: model.name,
        fieldCount: model.fields.length,
        fields: model.fields,
      })),
      pages: definition.pages,
      totals: {
        models: definition.models.length,
        fields: definition.models.reduce(
          (total, model) => total + model.fields.length,
          0,
        ),
        pages: definition.pages.length,
        demoRecords: demoRecords.length,
      },
    };
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private response(lang: string, data: Record<string, unknown>) {
    return {
      success: true,
      language: lang,
      message: 'AI Builder operation completed.',
      data,
    };
  }

  private planNotFound(): never {
    throw new NotFoundException({
      code: 'AI_BUILDER_PLAN_NOT_FOUND',
      message: 'AI Builder plan was not found.',
    });
  }

  private invalidAiPlan(message: string): never {
    throw new BadGatewayException({
      code: 'AI_BUILDER_PLAN_INVALID',
      message,
    });
  }

  private draftConflict(): never {
    throw new ConflictException({
      code: 'AI_BUILDER_DRAFT_REVISION_CONFLICT',
      message:
        'The application draft changed after this AI plan was generated.',
    });
  }
}
