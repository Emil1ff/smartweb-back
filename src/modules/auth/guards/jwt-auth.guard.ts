import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  IS_OPTIONAL_AUTH_KEY,
  IS_PUBLIC_KEY,
} from '@/modules/auth/constants/auth.constants';
import { PrismaService } from '@/database/prisma.service';
import { ConfigService } from '@nestjs/config';
import { AuthzCacheService } from '@/modules/permissions/services/authz-cache.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
export type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly authzCache: AuthzCacheService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) return true;

    const isOptional = this.reflector.getAllAndOverride<boolean>(
      IS_OPTIONAL_AUTH_KEY,
      [context.getHandler(), context.getClass()],
    );

    const request = context.switchToHttp().getRequest<{
      headers: { authorization?: string };
      user?: AuthenticatedUser;
    }>();
    const [type, token] = request.headers.authorization?.split(' ') ?? [];

    if (type !== 'Bearer' || !token) {
      if (isOptional) return true;
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication is required.',
      });
    }

    let payload: {
      sub?: string;
      sid?: string;
      ver?: number;
      sst?: string;
      type?: string;
      iat?: number;
    };
    try {
      payload = await this.jwtService.verifyAsync(token, {
        secret: this.configService.getOrThrow<string>('jwt.accessSecret'),
        issuer: this.configService.get<string>('jwt.issuer', 'smart-iam'),
        audience: this.configService.get<string>('jwt.audience', 'smart-web'),
      });
    } catch {
      throw new UnauthorizedException({
        code: 'AUTH_TOKEN_INVALID',
        message: 'Access token is invalid or expired.',
      });
    }

    if (!payload.sub || !payload.sid || payload.type !== 'access')
      throw new UnauthorizedException({
        code: 'AUTH_TOKEN_INVALID',
        message: 'Access token is invalid.',
      });

    const user = await this.prisma.user.findFirst({
      where: { id: payload.sub, deletedAt: null, isActive: true },
      include: {
        roles: {
          where: { role: { isActive: true } },
          include: { role: true },
        },
      },
    });

    if (
      !user ||
      (user.isLocked && (!user.lockoutEnd || user.lockoutEnd > new Date()))
    ) {
      throw new UnauthorizedException({
        code: 'AUTH_ACCOUNT_UNAVAILABLE',
        message: 'User account is unavailable.',
      });
    }

    if (
      payload.ver !== user.tokenVersion ||
      payload.sst !== user.securityStamp
    ) {
      throw new UnauthorizedException({
        code: 'AUTH_TOKEN_INVALID',
        message: 'Access token has been invalidated.',
      });
    }

    const session = await this.prisma.session.findFirst({
      where: {
        id: payload.sid,
        userId: user.id,
        isRevoked: false,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (!session)
      throw new UnauthorizedException({
        code: 'SESSION_UNAVAILABLE',
        message: 'Session is unavailable.',
      });

    const activityCutoff = new Date(Date.now() - 5 * 60 * 1000);
    await this.prisma.session.updateMany({
      where: {
        id: session.id,
        OR: [{ lastActivity: null }, { lastActivity: { lt: activityCutoff } }],
      },
      data: { lastActivity: new Date() },
    });

    const roles = user.roles.map(({ role }) => role.normalizedName);
    const isRoot = user.roles.some(({ role }) => role.isRoot);
    let permissions = isRoot ? ['*'] : await this.authzCache.get(user.id);
    if (!permissions) {
      const assignments = await this.prisma.rolePermission.findMany({
        where: {
          roleId: { in: user.roles.map(({ roleId }) => roleId) },
          permission: { isActive: true, module: { isActive: true } },
        },
        select: { permission: { select: { code: true } } },
      });
      permissions = [
        ...new Set(assignments.map(({ permission }) => permission.code)),
      ];
      await this.authzCache.set(user.id, permissions);
    }
    request.user = {
      id: user.id,
      sessionId: session.id,
      authenticatedAt: new Date((payload.iat ?? 0) * 1000),
      username: user.username,
      email: user.email,
      isRoot,
      roles,
      permissions,
    };
    return true;
  }
}
