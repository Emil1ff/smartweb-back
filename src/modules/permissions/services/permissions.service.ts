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
  CreatePermissionDto,
  ListPermissionsDto,
  UpdatePermissionDto,
} from '@/modules/permissions/dto/permission.dto';
import { PermissionCatalogSupportService } from '@/modules/permissions/services/permission-catalog-support.service';
import { PermissionRepository } from '@/modules/permissions/repositories/permission.repository';
import { mapPermission } from '@/modules/permissions/mappers/permission.mapper';
import { validatePermissionCode } from '@/modules/permissions/validators/permission-code.validator';

@Injectable()
export class PermissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: PermissionCatalogSupportService,
    private readonly context: RequestContextService,
    private readonly permissions: PermissionRepository,
  ) {}

  async list(lang: string, query: ListPermissionsDto) {
    const items = await this.permissions.findPage(query);
    const hasMore = items.length > query.limit;
    const page = items.slice(0, query.limit);
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'permissions.list.retrieved',
      data: {
        permissions: page.map(mapPermission),
        pagination: {
          limit: query.limit,
          hasMore,
          nextCursor: hasMore ? page.at(-1)?.id : null,
        },
      },
    });
  }

  async get(lang: string, id: string) {
    const language = resolveLanguage(lang);
    const permission = await this.require(id, language);
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'permissions.detail.retrieved',
      data: { permission: mapPermission(permission) },
    });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    dto: CreatePermissionDto,
  ) {
    const language = resolveLanguage(lang);
    const module = await this.prisma.module.findUnique({
      where: { id: dto.moduleId },
    });
    if (!module)
      throw new NotFoundException({
        code: 'MODULE_NOT_FOUND',
        message: translateMessage('modules.error.not_found', language),
      });
    const action = validatePermissionCode(module.code, dto.code);
    try {
      const permission = await this.prisma.$transaction(async (tx) => {
        const created = await tx.permission.create({
          data: { ...dto, action },
        });
        await this.audit(tx, actor.id, 'PERMISSION_CREATED', created.id);
        await this.support.outbox(
          tx,
          'iam.permission.created.v1',
          'Permission',
          created.id,
          { id: created.id, code: created.code },
        );
        return tx.permission.findUniqueOrThrow({
          where: { id: created.id },
          include: { module: true, _count: { select: { roles: true } } },
        });
      });
      return buildLocalizedResponse(resolveLanguage(lang), {
        success: true,
        messageKey: 'permissions.created',
        data: { permission: mapPermission(permission) },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException({
          code: 'PERMISSION_CODE_EXISTS',
          message: translateMessage('permissions.error.code_exists', language),
        });
      throw error;
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    id: string,
    dto: UpdatePermissionDto,
  ) {
    const language = resolveLanguage(lang);
    await this.require(id, language);
    const { version, ...data } = dto;
    const permission = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.permission.updateMany({
        where: { id, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (!updated.count)
        throw new ConflictException({
          code: 'RESOURCE_VERSION_CONFLICT',
          message: translateMessage(
            'permissions.error.version_conflict',
            language,
          ),
        });
      await this.audit(tx, actor.id, 'PERMISSION_UPDATED', id);
      await this.support.outbox(
        tx,
        'iam.permission.updated.v1',
        'Permission',
        id,
        { id, version: version + 1 },
      );
      return tx.permission.findUniqueOrThrow({
        where: { id },
        include: { module: true, _count: { select: { roles: true } } },
      });
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'permissions.updated',
      data: { permission: mapPermission(permission) },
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
    const { permission, affectedUsers } = await this.prisma.$transaction(
      async (tx) => {
        const permission = await tx.permission.update({
          where: { id },
          data: {
            isActive,
            deprecatedAt: isActive ? null : new Date(),
            version: { increment: 1 },
          },
          include: { module: true, _count: { select: { roles: true } } },
        });
        const affectedUsers = await this.support.invalidatePermissionUsers(tx, [
          id,
        ]);
        await this.audit(
          tx,
          actor.id,
          isActive ? 'PERMISSION_ACTIVATED' : 'PERMISSION_DEACTIVATED',
          id,
        );
        await this.support.outbox(
          tx,
          `iam.permission.${isActive ? 'activated' : 'deactivated'}.v1`,
          'Permission',
          id,
          { id, affectedUsers },
        );
        return { permission, affectedUsers };
      },
    );
    await this.support.invalidate(affectedUsers);
    const messageKey: TranslationKey = isActive
      ? 'permissions.activated'
      : 'permissions.deactivated';
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data: {
        permission: mapPermission(permission),
        affectedUsers: affectedUsers.length,
      },
    });
  }

  private async require(id: string, language: LanguageCode) {
    const permission = await this.permissions.findById(id);
    if (!permission)
      throw new NotFoundException({
        code: 'PERMISSION_NOT_FOUND',
        message: translateMessage('permissions.error.not_found', language),
      });
    return permission;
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
        resource: 'Permission',
        resourceId: id,
        ipAddress: this.context.get()?.ip,
        status: 'SUCCESS',
      },
    });
  }
}
