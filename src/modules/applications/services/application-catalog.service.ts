import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateApplicationTemplateDto,
  CreateApplicationThemeDto,
  ListApplicationCatalogDto,
  UpdateApplicationTemplateDto,
  UpdateApplicationThemeDto,
} from '@/modules/applications/dto/application-catalog.dto';
import {
  ApplicationCatalogValidatorService,
  type ApplicationTemplateDefinition,
  type ApplicationThemeTokens,
} from '@/modules/applications/services/application-catalog-validator.service';

@Injectable()
export class ApplicationCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly validator: ApplicationCatalogValidatorService,
    private readonly context: RequestContextService,
  ) {}

  async list(
    lang: string,
    actor: AuthenticatedUser,
    query: ListApplicationCatalogDto,
  ) {
    const where =
      actor.isRoot && query.includeInactive ? {} : { isActive: true };
    const [templates, themes] = await Promise.all([
      this.prisma.applicationTemplate.findMany({
        where,
        orderBy: [{ isFeatured: 'desc' }, { category: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.applicationTheme.findMany({
        where,
        orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      }),
    ]);
    return this.response(lang, 'applicationCatalog.retrieved', {
      templates,
      themes,
      contractVersion: 1,
    });
  }

  async createTemplate(
    lang: string,
    actor: AuthenticatedUser,
    dto: CreateApplicationTemplateDto,
  ) {
    const definition = this.validator.template(dto.definition);
    try {
      const template = await this.prisma.$transaction(async (tx) => {
        const created = await tx.applicationTemplate.create({
          data: {
            key: dto.key,
            name: dto.name.trim(),
            description: dto.description?.trim(),
            category: dto.category ?? 'general',
            thumbnailUrl: dto.thumbnailUrl,
            definition,
            isFeatured: dto.isFeatured ?? false,
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
        await this.changed(
          tx,
          actor.id,
          'APPLICATION_TEMPLATE_CREATED',
          created.id,
          created.key,
        );
        return created;
      });
      return this.response(lang, 'applicationCatalog.template.created', {
        template,
      });
    } catch (error) {
      this.unique(error, 'APPLICATION_TEMPLATE_KEY_TAKEN');
    }
  }

  async updateTemplate(
    lang: string,
    actor: AuthenticatedUser,
    key: string,
    dto: UpdateApplicationTemplateDto,
  ) {
    const current = await this.prisma.applicationTemplate.findUnique({
      where: { key },
    });
    if (!current) this.missing('APPLICATION_TEMPLATE_NOT_FOUND');
    if (current.isSystem) this.systemImmutable();
    const definition = dto.definition
      ? this.validator.template(dto.definition)
      : undefined;
    const { version, ...changes } = dto;
    const template = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.applicationTemplate.updateMany({
        where: { key, version, isSystem: false },
        data: {
          ...changes,
          name: changes.name?.trim(),
          description: changes.description?.trim(),
          definition,
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      if (!updated.count)
        this.versionConflict('APPLICATION_TEMPLATE_VERSION_CONFLICT');
      const result = await tx.applicationTemplate.findUniqueOrThrow({
        where: { key },
      });
      await this.changed(
        tx,
        actor.id,
        'APPLICATION_TEMPLATE_UPDATED',
        result.id,
        key,
      );
      return result;
    });
    return this.response(lang, 'applicationCatalog.template.updated', {
      template,
    });
  }

  async createTheme(
    lang: string,
    actor: AuthenticatedUser,
    dto: CreateApplicationThemeDto,
  ) {
    const tokens = this.validator.theme(dto.tokens);
    try {
      const theme = await this.prisma.$transaction(async (tx) => {
        const created = await tx.applicationTheme.create({
          data: {
            key: dto.key,
            name: dto.name.trim(),
            description: dto.description?.trim(),
            thumbnailUrl: dto.thumbnailUrl,
            tokens,
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
        await this.changed(
          tx,
          actor.id,
          'APPLICATION_THEME_CREATED',
          created.id,
          created.key,
        );
        return created;
      });
      return this.response(lang, 'applicationCatalog.theme.created', { theme });
    } catch (error) {
      this.unique(error, 'APPLICATION_THEME_KEY_TAKEN');
    }
  }

  async updateTheme(
    lang: string,
    actor: AuthenticatedUser,
    key: string,
    dto: UpdateApplicationThemeDto,
  ) {
    const current = await this.prisma.applicationTheme.findUnique({
      where: { key },
    });
    if (!current) this.missing('APPLICATION_THEME_NOT_FOUND');
    if (current.isSystem) this.systemImmutable();
    const tokens = dto.tokens ? this.validator.theme(dto.tokens) : undefined;
    const { version, ...changes } = dto;
    const theme = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.applicationTheme.updateMany({
        where: { key, version, isSystem: false },
        data: {
          ...changes,
          name: changes.name?.trim(),
          description: changes.description?.trim(),
          tokens,
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      if (!updated.count)
        this.versionConflict('APPLICATION_THEME_VERSION_CONFLICT');
      const result = await tx.applicationTheme.findUniqueOrThrow({
        where: { key },
      });
      await this.changed(
        tx,
        actor.id,
        'APPLICATION_THEME_UPDATED',
        result.id,
        key,
      );
      return result;
    });
    return this.response(lang, 'applicationCatalog.theme.updated', { theme });
  }

  async resolveSelection(
    tx: Prisma.TransactionClient,
    templateKey: string,
    themeKey: string,
    overrides?: Record<string, unknown>,
  ): Promise<{
    template: {
      key: string;
      version: number;
      definition: ApplicationTemplateDefinition;
    };
    theme: { key: string; version: number; tokens: ApplicationThemeTokens };
  }> {
    const [template, theme] = await Promise.all([
      tx.applicationTemplate.findFirst({
        where: { key: templateKey, isActive: true },
      }),
      this.resolveTheme(tx, themeKey, overrides),
    ]);
    if (!template) this.missing('APPLICATION_TEMPLATE_NOT_FOUND');
    const definition = this.validator.template(template.definition);
    return {
      template: { key: template.key, version: template.version, definition },
      theme,
    };
  }

  async resolveTheme(
    tx: Prisma.TransactionClient,
    themeKey: string,
    overrides?: Record<string, unknown>,
  ): Promise<{ key: string; version: number; tokens: ApplicationThemeTokens }> {
    const theme = await tx.applicationTheme.findFirst({
      where: { key: themeKey, isActive: true },
    });
    if (!theme) this.missing('APPLICATION_THEME_NOT_FOUND');
    const baseTokens = this.validator.theme(theme.tokens);
    const safeOverrides = this.validator.themeOverrides(overrides);
    const tokens = this.validator.theme(this.merge(baseTokens, safeOverrides));
    return { key: theme.key, version: theme.version, tokens };
  }

  private merge(
    base: ApplicationThemeTokens,
    overrides?: Record<string, unknown>,
  ) {
    if (!overrides) return base;
    return {
      colors: { ...base.colors, ...(overrides.colors as object | undefined) },
      typography: {
        ...base.typography,
        ...(overrides.typography as object | undefined),
      },
      shape: { ...base.shape, ...(overrides.shape as object | undefined) },
    };
  }

  private async changed(
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    resourceId: string,
    key: string,
  ) {
    await Promise.all([
      tx.auditLog.create({
        data: {
          userId: actorId,
          action,
          resource: action.includes('TEMPLATE')
            ? 'ApplicationTemplate'
            : 'ApplicationTheme',
          resourceId,
          status: 'SUCCESS',
          ipAddress: this.context.get()?.ip,
        },
      }),
      tx.outboxEvent.create({
        data: {
          eventType: action.includes('TEMPLATE')
            ? 'platform.application-template.changed.v1'
            : 'platform.application-theme.changed.v1',
          aggregateType: action.includes('TEMPLATE')
            ? 'ApplicationTemplate'
            : 'ApplicationTheme',
          aggregateId: resourceId,
          payload: { eventVersion: 1, actorId, key, action },
        },
      }),
    ]);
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
      domain: 'application-catalog',
    });
  }

  private unique(error: unknown, code: string): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ConflictException({
        code,
        message: 'Catalog key is already used.',
      });
    throw error;
  }

  private missing(code: string): never {
    throw new NotFoundException({
      code,
      message: 'Active catalog item was not found.',
    });
  }

  private systemImmutable(): never {
    throw new ForbiddenException({
      code: 'SYSTEM_APPLICATION_CATALOG_IMMUTABLE',
      message: 'Built-in application catalog entries cannot be changed.',
    });
  }

  private versionConflict(code: string): never {
    throw new ConflictException({
      code,
      message: 'Catalog item changed before this request.',
    });
  }
}
