import { createHash } from 'node:crypto';
import {
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ApplicationPanelSurfaceType, ApplicationStatus } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import {
  PublishingCompilerService,
  type PublishingSnapshot,
} from '@/modules/publishing/services/publishing-compiler.service';
import { selectRuntimeSchema } from '@/modules/publishing/services/runtime-schema-selection';
import { LandingRuntimePresenter } from '@/modules/publishing/services/landing-runtime.presenter';

const PREVIEWABLE_APPLICATION_STATUSES = new Set<ApplicationStatus>([
  ApplicationStatus.DRAFT_ONLY,
  ApplicationStatus.ACTIVE,
  ApplicationStatus.MAINTENANCE,
]);

@Injectable()
export class PreviewRuntimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly compiler: PublishingCompilerService,
    private readonly landingPresenter: LandingRuntimePresenter,
  ) {}

  async bootstrap(lang: string, rawToken: string) {
    const { token, snapshot } = await this.resolve(rawToken);
    const activePanels = snapshot.panels.filter(
      ({ isActive, surfaceType }) =>
        isActive && surfaceType === ApplicationPanelSurfaceType.DASHBOARD,
    );
    return this.response(lang, 'publishing.preview.bootstrap.retrieved', {
      preview: this.previewMeta(token, snapshot),
      application: this.application(snapshot),
      panels: activePanels.map((panel) => ({
        id: panel.id,
        key: panel.key,
        name: panel.name,
        slug: panel.slug,
        layoutType: panel.layoutType,
        order: panel.order,
        isDefault: panel.isDefault,
        themeOverride: panel.themeOverride,
        accessPolicy: panel.accessPolicy,
        pages: snapshot.pages
          .filter(({ panelId }) => panelId === panel.id)
          .map((page) => ({
            id: page.id,
            key: page.key,
            name: page.name,
            slug: page.slug,
            icon: page.icon,
            type: page.type,
            status: page.status,
            order: page.order,
            isHome: page.isHome,
            isSystem: page.isSystem,
          })),
      })),
    });
  }

  async page(
    lang: string,
    rawToken: string,
    panelSlug: string,
    pageSlug: string,
  ) {
    const { token, snapshot } = await this.resolve(rawToken);
    const panel = snapshot.panels.find(
      (item) =>
        item.isActive &&
        item.surfaceType === ApplicationPanelSurfaceType.DASHBOARD &&
        item.slug === panelSlug,
    );
    const page = panel
      ? snapshot.pages.find(
          (item) => item.panelId === panel.id && item.slug === pageSlug,
        )
      : undefined;
    if (!panel || !page)
      throw new NotFoundException({
        code: 'PREVIEW_PAGE_NOT_FOUND',
        message: 'Preview page was not found.',
      });
    const modelIds = new Set(
      page.components.flatMap((component) => {
        const binding = this.object(component.binding);
        return typeof binding.modelId === 'string' ? [binding.modelId] : [];
      }),
    );
    const { models, relations } = selectRuntimeSchema(snapshot, modelIds);
    return this.response(lang, 'publishing.preview.page.retrieved', {
      preview: this.previewMeta(token, snapshot),
      application: this.application(snapshot),
      panel: {
        id: panel.id,
        key: panel.key,
        name: panel.name,
        slug: panel.slug,
        layoutType: panel.layoutType,
        themeOverride: panel.themeOverride,
      },
      page: {
        id: page.id,
        key: page.key,
        name: page.name,
        slug: page.slug,
        icon: page.icon,
        type: page.type,
        status: page.status,
        layout: page.layout,
        dataBindings: page.dataBindings,
        accessPolicy: page.accessPolicy,
        presentation: page.presentation,
        isHome: page.isHome,
        isSystem: page.isSystem,
        components: page.components.map((component) => ({
          id: component.id,
          key: component.key,
          type: component.type,
          componentVersion: component.componentVersion,
          grid: component.grid,
          config: component.config,
          binding: component.binding,
          accessPolicy: component.accessPolicy,
          order: component.order,
          version: component.version,
        })),
      },
      models: models.map((model) => ({
        id: model.id,
        key: model.key,
        name: model.name,
        pluralName: model.pluralName,
        ownershipMode: model.ownershipMode,
        version: model.version,
        fields: model.fields.map((field) => ({
          id: field.id,
          key: field.key,
          label: field.label,
          type: field.type,
          required: field.required,
          unique: field.unique,
          indexed: field.indexed,
          searchable: field.searchable,
          sortable: field.sortable,
          isSystem: field.isSystem,
          defaultValue: field.defaultValue,
          validation: field.validation,
          presentation: field.presentation,
          order: field.order,
          version: field.version,
        })),
      })),
      relations,
      records: [],
      dataMode: 'SCHEMA_ONLY',
    });
  }

  async landingBootstrap(lang: string, rawToken: string) {
    const { token, snapshot } = await this.resolve(rawToken);
    return this.landingResponse(lang, 'landing.preview.bootstrap.retrieved', {
      preview: this.safePreviewMeta(token),
      ...this.landingPresenter.bootstrap(snapshot, {
        requireEnabled: false,
      }),
    });
  }

  async landingPage(lang: string, rawToken: string, pageSlug: string) {
    const { token, snapshot } = await this.resolve(rawToken);
    return this.landingResponse(lang, 'landing.preview.page.retrieved', {
      preview: this.safePreviewMeta(token),
      ...this.landingPresenter.page(snapshot, pageSlug, {
        requireEnabled: false,
      }),
    });
  }

  private async resolve(rawToken: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(rawToken)) this.missing();
    const token = await this.prisma.previewToken.findUnique({
      where: { tokenHash: createHash('sha256').update(rawToken).digest('hex') },
      include: {
        application: {
          select: {
            deletedAt: true,
            status: true,
            workspace: { select: { deletedAt: true } },
          },
        },
      },
    });
    if (!token) this.missing();
    if (
      token.application.deletedAt ||
      token.application.workspace.deletedAt ||
      !PREVIEWABLE_APPLICATION_STATUSES.has(token.application.status)
    )
      this.missing();
    if (token.revokedAt)
      throw new GoneException({
        code: 'PREVIEW_TOKEN_REVOKED',
        message: 'Preview token has been revoked.',
      });
    if (token.expiresAt <= new Date())
      throw new GoneException({
        code: 'PREVIEW_TOKEN_EXPIRED',
        message: 'Preview token has expired.',
      });
    const snapshot = await this.compiler.snapshot(token.applicationId);
    if (!snapshot.draft || snapshot.draft.revision !== token.draftRevision)
      throw new ConflictException({
        code: 'PREVIEW_REVISION_STALE',
        message: 'Draft changed after this preview token was created.',
      });
    await this.prisma.previewToken.updateMany({
      where: { id: token.id, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { lastAccessedAt: new Date() },
    });
    return { token, snapshot };
  }

  private previewMeta(
    token: { id: string; draftRevision: number; expiresAt: Date },
    snapshot: PublishingSnapshot,
  ) {
    const issues = this.compiler.validate(snapshot);
    return {
      id: token.id,
      draftRevision: token.draftRevision,
      expiresAt: token.expiresAt,
      valid: issues.length === 0,
      issues,
    };
  }

  private safePreviewMeta(token: {
    id: string;
    draftRevision: number;
    expiresAt: Date;
  }) {
    return {
      id: token.id,
      draftRevision: token.draftRevision,
      expiresAt: token.expiresAt,
    };
  }

  private application(snapshot: PublishingSnapshot) {
    return {
      id: snapshot.id,
      name: snapshot.name,
      slug: snapshot.slug,
      type: snapshot.type,
      status: snapshot.status,
      visibility: snapshot.visibility,
      accessMode: snapshot.accessMode,
      panelMode: snapshot.panelMode,
      registrationMode: snapshot.registrationMode,
      defaultLanguage: snapshot.defaultLanguage,
      theme: snapshot.theme,
    };
  }

  private object(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private missing(): never {
    throw new NotFoundException({
      code: 'PREVIEW_TOKEN_NOT_FOUND',
      message: 'Preview token was not found.',
    });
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

  private landingResponse(
    lang: string,
    messageKey: Parameters<typeof buildLocalizedResponse>[1]['messageKey'],
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
      domain: 'landing-preview',
    });
  }
}
