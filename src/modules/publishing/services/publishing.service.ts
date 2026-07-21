import { ConflictException, Injectable } from '@nestjs/common';
import {
  ApplicationStatus,
  BuilderPageStatus,
  DataModelStatus,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  ComponentGridService,
  type NormalizedGrid,
} from '@/modules/builder/services/component-grid.service';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';
import { PublishApplicationDto } from '@/modules/publishing/dto/publish.dto';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';

type ValidationIssue = {
  code: string;
  path: string;
  message: string;
};

@Injectable()
export class PublishingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly componentRegistry: ComponentRegistryService,
    private readonly componentGrid: ComponentGridService,
  ) {}

  async draft(lang: string, actor: AuthenticatedUser, applicationId: string) {
    const { application } = await this.policy.require(actor, applicationId);
    return this.response(lang, 'publishing.draft.retrieved', {
      draft: application.draft,
      summary: application._count,
      publishedVersion: application.publishedVersion,
    });
  }

  async validate(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
  ) {
    await this.policy.require(actor, applicationId);
    const snapshot = await this.snapshot(applicationId);
    const issues = this.validateSnapshot(snapshot);
    const valid = issues.length === 0;
    await this.prisma.applicationDraft.update({
      where: { applicationId },
      data: {
        lastValidation: issues,
        lastValidatedAt: new Date(),
        lastValidationValid: valid,
      },
    });
    return this.response(lang, 'publishing.validation.completed', {
      valid,
      issues,
      revision: snapshot.draft?.revision,
    });
  }

  async publish(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: PublishApplicationDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const snapshot = await this.snapshot(applicationId);
    const issues = this.validateSnapshot(snapshot);
    if (issues.length)
      throw new ConflictException({
        code: 'PUBLISH_VALIDATION_FAILED',
        message: 'Application draft contains publish-blocking issues.',
        errors: issues,
      });
    if (snapshot.draft?.revision !== dto.expectedRevision)
      throw new ConflictException({
        code: 'DRAFT_REVISION_CONFLICT',
        message: 'Draft changed after the client loaded it.',
      });
    const serializableSnapshot = JSON.parse(
      JSON.stringify(snapshot),
    ) as Prisma.InputJsonValue;
    const version = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.applicationDraft.updateMany({
        where: { applicationId, revision: dto.expectedRevision },
        data: {
          revision: { increment: 1 },
          lastValidation: [] as Prisma.InputJsonValue,
          lastValidatedAt: new Date(),
          lastValidationValid: true,
        },
      });
      if (!locked.count)
        throw new ConflictException({
          code: 'DRAFT_REVISION_CONFLICT',
          message: 'Draft changed while publishing.',
        });
      const nextVersion = application.publishedVersion + 1;
      const published = await tx.publishedVersion.create({
        data: {
          applicationId,
          version: nextVersion,
          draftRevision: dto.expectedRevision,
          snapshot: serializableSnapshot,
          publishedBy: actor.id,
        },
      });
      await tx.application.update({
        where: { id: applicationId },
        data: {
          publishedVersion: nextVersion,
          status: ApplicationStatus.ACTIVE,
          version: { increment: 1 },
        },
      });
      await tx.builderPage.updateMany({
        where: { applicationId, deletedAt: null },
        data: { status: BuilderPageStatus.ACTIVE },
      });
      await tx.dataModel.updateMany({
        where: { applicationId, deletedAt: null },
        data: { status: DataModelStatus.ACTIVE },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_PUBLISHED',
        resource: 'PublishedVersion',
        resourceId: published.id,
        newValue: {
          applicationId,
          version: nextVersion,
          draftRevision: dto.expectedRevision,
        },
      });
      await this.mutation.event(
        tx,
        'builder.application.published.v1',
        'Application',
        applicationId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
          version: nextVersion,
        },
      );
      return published;
    });
    return this.response(lang, 'publishing.application.published', { version });
  }

  async versions(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
  ) {
    await this.policy.require(actor, applicationId);
    const versions = await this.prisma.publishedVersion.findMany({
      where: { applicationId },
      orderBy: [{ version: 'desc' }],
      select: {
        id: true,
        version: true,
        draftRevision: true,
        publishedBy: true,
        publishedAt: true,
      },
    });
    return this.response(lang, 'publishing.versions.retrieved', { versions });
  }

  private snapshot(applicationId: string) {
    return this.prisma.application.findUniqueOrThrow({
      where: { id: applicationId },
      include: {
        draft: true,
        panels: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
        pages: {
          where: { deletedAt: null },
          orderBy: [{ panelId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
          include: {
            components: {
              where: { deletedAt: null },
              orderBy: [{ order: 'asc' }, { id: 'asc' }],
            },
          },
        },
        models: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: {
            fields: {
              where: { isDeprecated: false },
              orderBy: [{ order: 'asc' }, { id: 'asc' }],
            },
          },
        },
        relations: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
  }

  private validateSnapshot(
    snapshot: Awaited<ReturnType<PublishingService['snapshot']>>,
  ) {
    const issues: ValidationIssue[] = [];
    const activePanels = snapshot.panels.filter((panel) => panel.isActive);
    if (!activePanels.length)
      issues.push({
        code: 'NO_ACTIVE_PANEL',
        path: 'panels',
        message: 'At least one active panel is required.',
      });
    if (activePanels.filter((panel) => panel.isDefault).length !== 1)
      issues.push({
        code: 'DEFAULT_PANEL_INVALID',
        path: 'panels',
        message: 'Exactly one active default panel is required.',
      });
    for (const panel of activePanels) {
      const pages = snapshot.pages.filter((page) => page.panelId === panel.id);
      if (pages.filter((page) => page.isHome).length !== 1)
        issues.push({
          code: 'PANEL_HOME_INVALID',
          path: `panels.${panel.id}.pages`,
          message: 'Each active panel requires exactly one home page.',
        });
      for (const page of pages) {
        const layout = this.record(page.layout);
        const grid = this.record(layout.grid);
        if (layout.version !== 1 || grid.columns !== 12)
          issues.push({
            code: 'PAGE_LAYOUT_INVALID',
            path: `pages.${page.id}.layout`,
            message: 'Page layout must use version 1 and a 12-column grid.',
          });
        this.validateComponents(snapshot, page, issues);
      }
    }
    const modelIds = new Set(snapshot.models.map(({ id }) => id));
    for (const relation of snapshot.relations) {
      if (
        !modelIds.has(relation.sourceModelId) ||
        !modelIds.has(relation.targetModelId)
      )
        issues.push({
          code: 'RELATION_MODEL_MISSING',
          path: `relations.${relation.id}`,
          message: 'Relation references an inactive model.',
        });
    }
    return issues;
  }

  private validateComponents(
    snapshot: Awaited<ReturnType<PublishingService['snapshot']>>,
    page: Awaited<ReturnType<PublishingService['snapshot']>>['pages'][number],
    issues: ValidationIssue[],
  ) {
    const activePageIds = new Set(snapshot.pages.map(({ id }) => id));
    const models = new Map(snapshot.models.map((model) => [model.id, model]));
    const grids: { id: string; grid: NormalizedGrid }[] = [];
    for (const component of page.components) {
      try {
        this.componentRegistry.resolve(
          component.type,
          component.componentVersion,
        );
      } catch {
        issues.push({
          code: 'COMPONENT_VERSION_UNSUPPORTED',
          path: `pages.${page.id}.components.${component.id}.componentVersion`,
          message: 'Component type/version is not supported by the registry.',
        });
      }
      const grid = this.record(component.grid);
      if (!grid.desktop || !grid.tablet || !grid.mobile) {
        issues.push({
          code: 'COMPONENT_GRID_INVALID',
          path: `pages.${page.id}.components.${component.id}.grid`,
          message: 'Desktop, tablet and mobile placements are required.',
        });
      } else {
        grids.push({
          id: component.id,
          grid: component.grid as unknown as NormalizedGrid,
        });
      }
      const binding = this.record(component.binding);
      const modelId =
        typeof binding.modelId === 'string' ? binding.modelId : undefined;
      const model = modelId ? models.get(modelId) : undefined;
      if (!model) {
        issues.push({
          code: 'COMPONENT_MODEL_MISSING',
          path: `pages.${page.id}.components.${component.id}.binding.modelId`,
          message: 'Component references a missing or deleted model.',
        });
      } else {
        const fieldKeys = new Set(model.fields.map(({ key }) => key));
        const references = [
          ...(Array.isArray(binding.columns) ? binding.columns : []),
          ...(Array.isArray(binding.fields) ? binding.fields : []),
          ...(typeof binding.field === 'string' ? [binding.field] : []),
        ];
        const missing = references.find(
          (key) => typeof key !== 'string' || !fieldKeys.has(key),
        );
        if (missing !== undefined)
          issues.push({
            code: 'COMPONENT_FIELD_MISSING',
            path: `pages.${page.id}.components.${component.id}.binding`,
            message: `Component references missing field ${
              typeof missing === 'string' ? missing : 'unknown'
            }.`,
          });
      }
      for (const targetPageId of this.actionTargets(component.config)) {
        if (!activePageIds.has(targetPageId))
          issues.push({
            code: 'COMPONENT_ACTION_TARGET_MISSING',
            path: `pages.${page.id}.components.${component.id}.config`,
            message: 'Component action references a missing page.',
          });
      }
    }
    try {
      this.componentGrid.validate(grids);
    } catch {
      issues.push({
        code: 'COMPONENT_GRID_OVERLAP',
        path: `pages.${page.id}.components`,
        message: 'Components overlap at one or more responsive breakpoints.',
      });
    }
  }

  private actionTargets(value: Prisma.JsonValue) {
    const config = this.record(value);
    const candidates = [
      ...(Array.isArray(config.rowActions) ? config.rowActions : []),
      ...(Array.isArray(config.actions) ? config.actions : []),
      config.successAction,
      config.action,
    ];
    return candidates.flatMap((candidate) => {
      const action = this.record(candidate ?? null);
      return typeof action.targetPageId === 'string'
        ? [action.targetPageId]
        : [];
    });
  }

  private record(value: Prisma.JsonValue): Record<string, Prisma.JsonValue> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, Prisma.JsonValue>)
      : {};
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
      domain: 'dashboard-builder',
    });
  }
}
