import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
  translateMessage,
  type LanguageCode,
  type TranslationKey,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import {
  CreateModuleDto,
  ListModulesDto,
  UpdateModuleDto,
} from '@/modules/permissions/dto/module.dto';
import { PermissionCatalogSupportService } from '@/modules/permissions/services/permission-catalog-support.service';
import { ModuleRepository } from '@/modules/permissions/repositories/module.repository';
import { mapModuleCatalog } from '@/modules/permissions/mappers/module.mapper';

@Injectable()
export class ModulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: PermissionCatalogSupportService,
    private readonly context: RequestContextService,
    private readonly modules: ModuleRepository,
  ) {}

  async list(lang: string, query: ListModulesDto) {
    const modules = await this.modules.findCatalog(query);
    const latest = modules.reduce(
      (max, item) => (item.updatedAt > max ? item.updatedAt : max),
      new Date(0),
    );
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'modules.list.retrieved',
      data: {
        modules: modules.map(mapModuleCatalog),
        catalogVersion: latest.toISOString(),
      },
    });
  }

  async get(lang: string, id: string) {
    const language = resolveLanguage(lang);
    const module = await this.modules.findCatalogById(id);
    if (!module)
      throw new NotFoundException({
        code: 'MODULE_NOT_FOUND',
        message: translateMessage('modules.error.not_found', language),
      });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'modules.detail.retrieved',
      data: { module: mapModuleCatalog(module) },
    });
  }

  async create(lang: string, actor: AuthenticatedUser, dto: CreateModuleDto) {
    const language = resolveLanguage(lang);
    try {
      const module = await this.prisma.$transaction(async (tx) => {
        const created = await tx.module.create({
          data: {
            code: dto.code,
            name: dto.name.trim(),
            icon: dto.icon,
            order: dto.order ?? 0,
          },
        });
        await this.audit(tx, actor.id, 'MODULE_CREATED', created.id);
        await this.support.outbox(
          tx,
          'iam.module.created.v1',
          'Module',
          created.id,
          { id: created.id, code: created.code },
        );
        return created;
      });
      return buildLocalizedResponse(resolveLanguage(lang), {
        success: true,
        messageKey: 'modules.created',
        data: { module },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException({
          code: 'MODULE_CODE_EXISTS',
          message: translateMessage('modules.error.code_exists', language),
        });
      throw error;
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateModuleDto,
  ) {
    const language = resolveLanguage(lang);
    await this.require(id, language);
    const { version, ...data } = dto;
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.module.updateMany({
        where: { id, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (!updated.count)
        throw new ConflictException({
          code: 'RESOURCE_VERSION_CONFLICT',
          message: translateMessage('modules.error.version_conflict', language),
        });
      await this.audit(tx, actor.id, 'MODULE_UPDATED', id);
      await this.support.outbox(tx, 'iam.module.updated.v1', 'Module', id, {
        id,
        version: version + 1,
      });
      return tx.module.findUniqueOrThrow({ where: { id } });
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'modules.updated',
      data: { module: result },
    });
  }

  activate(lang: string, actor: AuthenticatedUser, id: string) {
    return this.setStatus(lang, actor, id, true);
  }
  deactivate(lang: string, actor: AuthenticatedUser, id: string) {
    return this.setStatus(lang, actor, id, false);
  }

  private async setStatus(
    lang: string,
    actor: AuthenticatedUser,
    id: string,
    isActive: boolean,
  ) {
    const language = resolveLanguage(lang);
    await this.require(id, language);
    const { module, affectedUsers } = await this.prisma.$transaction(
      async (tx) => {
        const module = await tx.module.update({
          where: { id },
          data: { isActive, version: { increment: 1 } },
          include: { permissions: { select: { id: true } } },
        });
        const affectedUsers = await this.support.invalidatePermissionUsers(
          tx,
          module.permissions.map(({ id }) => id),
        );
        const action = isActive ? 'MODULE_ACTIVATED' : 'MODULE_DEACTIVATED';
        await this.audit(tx, actor.id, action, id);
        await this.support.outbox(
          tx,
          `iam.module.${isActive ? 'activated' : 'deactivated'}.v1`,
          'Module',
          id,
          { id, affectedUsers },
        );
        const catalogModule = await tx.module.findUniqueOrThrow({
          where: { id },
          include: {
            permissions: {
              orderBy: { code: 'asc' },
              include: { _count: { select: { roles: true } } },
            },
          },
        });
        return { module: catalogModule, affectedUsers };
      },
    );
    await this.support.invalidate(affectedUsers);
    const messageKey: TranslationKey = isActive
      ? 'modules.activated'
      : 'modules.deactivated';
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data: {
        module: mapModuleCatalog(module),
        affectedUsers: affectedUsers.length,
      },
    });
  }

  private async require(id: string, language: LanguageCode) {
    const module = await this.modules.findById(id);
    if (!module)
      throw new NotFoundException({
        code: 'MODULE_NOT_FOUND',
        message: translateMessage('modules.error.not_found', language),
      });
    return module;
  }

  private audit(
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    id: string,
  ) {
    return tx.auditLog.create({
      data: {
        userId: actorId,
        action,
        resource: 'Module',
        resourceId: id,
        ipAddress: this.context.get()?.ip,
        status: 'SUCCESS',
      },
    });
  }
}
