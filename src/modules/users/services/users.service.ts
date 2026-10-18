import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { CreateUserDto } from '@/modules/users/dto/create-user.dto';
import { ListUsersDto } from '@/modules/users/dto/list-users.dto';
import { UpdateUserDto } from '@/modules/users/dto/update-user.dto';
import {
  mapUserView,
  userViewInclude,
} from '@/modules/users/mappers/user.mapper';
import { UserPolicyService } from '@/modules/users/services/user-policy.service';
import { PermissionCatalogSupportService } from '@/modules/permissions/services/permission-catalog-support.service';
import { personalBillingAccountKey } from '@/modules/billing/platform-billing-account-key';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: UserPolicyService,
    private readonly requestContext: RequestContextService,
    private readonly support: PermissionCatalogSupportService,
  ) {}

  async list(lang: string, query: ListUsersDto) {
    const where: Prisma.UserWhereInput = {
      ...(query.deletedOnly
        ? { deletedAt: { not: null } }
        : query.includeDeleted
          ? {}
          : { deletedAt: null }),
      ...(query.search
        ? {
            OR: [
              { username: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              {
                profile: {
                  is: {
                    firstName: { contains: query.search, mode: 'insensitive' },
                  },
                },
              },
              {
                profile: {
                  is: {
                    lastName: { contains: query.search, mode: 'insensitive' },
                  },
                },
              },
            ],
          }
        : {}),
      ...(query.status === 'active' ? { isActive: true, isLocked: false } : {}),
      ...(query.status === 'inactive' ? { isActive: false } : {}),
      ...(query.status === 'locked' ? { isLocked: true } : {}),
    };
    const users = await this.prisma.user.findMany({
      where,
      include: userViewInclude,
      orderBy:
        query.sortBy === 'id'
          ? { id: query.sortOrder }
          : [{ [query.sortBy]: query.sortOrder }, { id: query.sortOrder }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = users.length > query.limit;
    const page = users.slice(0, query.limit);
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'users.list.retrieved',
      data: {
        users: page.map(mapUserView),
        pagination: {
          limit: query.limit,
          hasMore,
          nextCursor: hasMore ? page.at(-1)?.id : null,
        },
      },
    });
  }

  async get(lang: string, userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: userViewInclude,
    });
    if (!user)
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'User was not found.',
      });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'users.detail.retrieved',
      data: { user: mapUserView(user) },
    });
  }

  async create(lang: string, actor: AuthenticatedUser, dto: CreateUserDto) {
    const username = dto.username.trim().toLowerCase();
    const email = dto.email.trim().toLowerCase();
    const roles = dto.roleIds?.length
      ? await this.policy.assertAssignableRoles(actor, dto.roleIds)
      : await this.prisma.role.findMany({
          where: { isDefault: true, isActive: true },
        });
    if (roles.length === 0)
      throw new ConflictException({
        code: 'ROLE_DEFAULT_REQUIRED',
        message: 'A default role is not configured.',
      });
    const passwordHash = await bcrypt.hash(dto.password, 12);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const freePlan = await tx.billingPlan.findFirst({
          where: { code: 'FREE', status: 'ACTIVE' },
        });
        if (!freePlan)
          throw new NotFoundException({
            code: 'FREE_PLAN_NOT_CONFIGURED',
            message: 'The SmartWeb FREE plan is not configured.',
          });
        const user = await tx.user.create({
          data: {
            username,
            email,
            phoneNumber: dto.phoneNumber?.trim(),
            passwordHash,
            createdBy: actor.id,
            profile: {
              create: {
                firstName: dto.firstName?.trim(),
                lastName: dto.lastName?.trim(),
              },
            },
            settings: { create: {} },
            notificationPreferences: { create: {} },
            roles: {
              create: roles.map((role) => ({
                roleId: role.id,
                assignedBy: actor.id,
              })),
            },
          },
        });
        await tx.platformBillingAccount.create({
          data: {
            key: personalBillingAccountKey(user.id),
            type: 'PERSONAL',
            name: `${user.username} personal`,
            ownerUserId: user.id,
            subscription: {
              create: {
                planId: freePlan.id,
                status: 'ACTIVE',
                currentPeriodStart: new Date(),
              },
            },
          },
        });
        await tx.auditLog.create({
          data: {
            userId: actor.id,
            action: 'USER_CREATED',
            resource: 'User',
            resourceId: user.id,
            ipAddress: this.requestContext.get()?.ip,
            status: 'SUCCESS',
          },
        });
        await this.support.outbox(tx, 'iam.user.created.v1', 'User', user.id, {
          userId: user.id,
          roleIds: roles.map((role) => role.id),
          actorId: actor.id,
        });
        return user.id;
      });
      return this.getWithMessage(lang, id, 'users.created');
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException({
          code: 'USER_EXISTS',
          message: 'Username, email or phone number is already in use.',
        });
      throw error;
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    userId: string,
    dto: UpdateUserDto,
  ) {
    const target = await this.policy.getTarget(userId);
    await this.policy.assertCanManage(actor, target, { allowSelf: true });
    const { firstName, lastName, ...identity } = dto;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: userId },
          data: {
            ...identity,
            username: identity.username?.trim().toLowerCase(),
            phoneNumber: identity.phoneNumber?.trim(),
            updatedBy: actor.id,
          },
        });
        if (firstName !== undefined || lastName !== undefined)
          await tx.userProfile.upsert({
            where: { userId },
            create: {
              userId,
              firstName: firstName?.trim(),
              lastName: lastName?.trim(),
            },
            update: {
              firstName: firstName?.trim(),
              lastName: lastName?.trim(),
            },
          });
        await tx.auditLog.create({
          data: {
            userId: actor.id,
            action: 'USER_UPDATED',
            resource: 'User',
            resourceId: userId,
            newValue: dto as Prisma.InputJsonValue,
            ipAddress: this.requestContext.get()?.ip,
            status: 'SUCCESS',
          },
        });
        await this.support.outbox(tx, 'iam.user.updated.v1', 'User', userId, {
          userId,
          changedFields: Object.keys(dto),
          actorId: actor.id,
        });
      });
      return this.getWithMessage(lang, userId, 'users.updated');
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException({
          code: 'USER_EXISTS',
          message: 'Username or phone number is already in use.',
        });
      throw error;
    }
  }

  private async getWithMessage(
    lang: string,
    id: string,
    messageKey: 'users.created' | 'users.updated',
  ) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      include: userViewInclude,
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data: { user: mapUserView(user) },
    });
  }
}
