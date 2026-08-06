import {
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ApplicationMembershipStatus, type OutboxEvent } from '@prisma/client';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '@/database/prisma.service';
import type { LiveDomainEvent, LivePrincipal } from '@/modules/live/live.types';

interface ClientToServerEvents {
  'live:ping': () => void;
}

interface ServerToClientEvents {
  'live:ready': (payload: {
    connected: boolean;
    userId: string;
    serverTime: string;
  }) => void;
  'live:error': (payload: { code: string }) => void;
  'domain:event': (event: LiveDomainEvent) => void;
}

interface InterServerEvents {
  noop: () => void;
}

interface LiveSocketData {
  principal?: LivePrincipal;
  expiryTimer?: ReturnType<typeof setTimeout>;
}

type AuthenticatedSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  LiveSocketData
>;

@WebSocketGateway({
  namespace: '/live',
  path: '/api/socket.io',
  cors: {
    origin: (process.env.CORS_ORIGINS ?? 'http://localhost:3001')
      .split(',')
      .map((origin) => origin.trim()),
    credentials: false,
  },
})
export class LiveGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  private server!: Server<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    LiveSocketData
  >;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: AuthenticatedSocket): Promise<void> {
    try {
      const principal = await this.authenticate(client);
      client.data.principal = principal;
      await client.join(`user:${principal.userId}`);
      await client.join(`session:${principal.sessionId}`);
      if (principal.isRoot || principal.roles.includes('ADMIN')) {
        await client.join('platform');
      }
      const memberships = await this.prisma.workspaceMembership.findMany({
        where: { userId: principal.userId, isActive: true },
        select: { workspaceId: true },
      });
      for (const { workspaceId } of memberships) {
        await client.join(`workspace:${workspaceId}`);
      }
      const applications = await this.prisma.applicationMembership.findMany({
        where: {
          userId: principal.userId,
          status: ApplicationMembershipStatus.ACTIVE,
          deletedAt: null,
        },
        select: { applicationId: true },
      });
      for (const { applicationId } of applications) {
        await client.join(`application:${applicationId}`);
      }
      client.data.expiryTimer = setTimeout(
        () => client.disconnect(true),
        Math.max(0, Math.min(principal.expiresAt - Date.now(), 2_147_483_647)),
      );
      client.emit('live:ready', {
        connected: true,
        userId: principal.userId,
        serverTime: new Date().toISOString(),
      });
    } catch {
      client.emit('live:error', { code: 'LIVE_AUTH_INVALID' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: AuthenticatedSocket): void {
    if (client.data.expiryTimer) clearTimeout(client.data.expiryTimer);
    client.data.expiryTimer = undefined;
    client.data.principal = undefined;
  }

  @SubscribeMessage('live:ping')
  ping(@ConnectedSocket() client: AuthenticatedSocket) {
    return {
      event: 'live:pong',
      data: {
        serverTime: new Date().toISOString(),
        authenticated: Boolean(client.data.principal),
      },
    };
  }

  publish(event: OutboxEvent): boolean {
    if (!this.server) return false;
    const payload = this.asRecord(event.payload);
    const workspaceId =
      this.stringValue(payload.workspaceId) ??
      (event.aggregateType === 'Workspace' ? event.aggregateId : undefined);
    const applicationId = this.stringValue(payload.applicationId);
    const modelId = this.stringValue(payload.modelId);
    const modelKey = this.stringValue(payload.modelKey);
    const data = this.clientData(event.eventType, payload);
    const message: LiveDomainEvent = {
      id: event.id,
      type: event.eventType,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      occurredAt: event.occurredAt.toISOString(),
      ...(workspaceId || applicationId || modelId || modelKey
        ? { scope: { workspaceId, applicationId, modelId, modelKey } }
        : {}),
      ...(data ? { data } : {}),
    };
    const userIds = new Set(
      ['userId', 'actorId', 'ownerId', 'targetUserId']
        .map((key) => this.stringValue(payload[key]))
        .filter((value): value is string => Boolean(value)),
    );
    if (event.aggregateType === 'User') userIds.add(event.aggregateId);

    const rooms = new Set(['platform']);
    if (workspaceId) rooms.add(`workspace:${workspaceId}`);
    if (applicationId) rooms.add(`application:${applicationId}`);
    for (const userId of userIds) {
      rooms.add(`user:${userId}`);
    }
    this.server.to([...rooms]).emit('domain:event', message);
    if (
      event.aggregateType === 'Session' &&
      [
        'iam.auth.logged_out.v1',
        'iam.auth.session_revoked.v1',
        'iam.auth.refresh_reuse_detected.v1',
      ].includes(event.eventType)
    ) {
      this.server.in(`session:${event.aggregateId}`).disconnectSockets(true);
    }
    if (
      event.aggregateType === 'User' &&
      [
        'iam.auth.logout_all.v1',
        'iam.auth.password_changed.v1',
        'iam.auth.password_reset_completed.v1',
      ].includes(event.eventType)
    ) {
      this.server.in(`user:${event.aggregateId}`).disconnectSockets(true);
    }
    return true;
  }

  private async authenticate(
    client: AuthenticatedSocket,
  ): Promise<LivePrincipal> {
    const handshakeAuth = client.handshake.auth as unknown;
    const handshakeToken = this.asRecord(handshakeAuth).token;
    const header = client.handshake.headers.authorization;
    const token =
      (typeof handshakeToken === 'string' ? handshakeToken : undefined) ??
      (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
    if (!token) throw new Error('Missing access token');

    const payload = await this.jwt.verifyAsync<{
      sub?: string;
      sid?: string;
      ver?: number;
      sst?: string;
      type?: string;
      exp?: number;
    }>(token, {
      secret: this.config.getOrThrow<string>('jwt.accessSecret'),
      issuer: this.config.get<string>('jwt.issuer', 'smart-iam'),
      audience: this.config.get<string>('jwt.audience', 'smart-web'),
    });
    if (
      !payload.sub ||
      !payload.sid ||
      !payload.exp ||
      payload.type !== 'access'
    ) {
      throw new Error('Invalid access token');
    }
    const user = await this.prisma.user.findFirst({
      where: { id: payload.sub, isActive: true, deletedAt: null },
      select: {
        isLocked: true,
        lockoutEnd: true,
        tokenVersion: true,
        securityStamp: true,
        roles: {
          where: { role: { isActive: true } },
          select: { role: { select: { normalizedName: true, isRoot: true } } },
        },
      },
    });
    if (
      !user ||
      (user.isLocked && (!user.lockoutEnd || user.lockoutEnd > new Date())) ||
      payload.ver !== user.tokenVersion ||
      payload.sst !== user.securityStamp
    ) {
      throw new Error('Account unavailable');
    }
    const session = await this.prisma.session.findFirst({
      where: {
        id: payload.sid,
        userId: payload.sub,
        isRevoked: false,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (!session) throw new Error('Session unavailable');
    return {
      userId: payload.sub,
      sessionId: session.id,
      roles: user.roles.map(({ role }) => role.normalizedName),
      isRoot: user.roles.some(({ role }) => role.isRoot),
      expiresAt: payload.exp * 1000,
    };
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private stringValue(value: unknown): string | undefined {
    return typeof value === 'string' && value ? value : undefined;
  }

  /** Surface toast-friendly fields for notification create events only. */
  private clientData(
    eventType: string,
    payload: Record<string, unknown>,
  ): Record<string, unknown> | undefined {
    if (
      eventType !== 'platform.notification.created.v1' &&
      eventType !== 'application.notification.created.v1'
    ) {
      return undefined;
    }
    const data: Record<string, unknown> = {};
    for (const key of [
      'title',
      'message',
      'type',
      'actionUrl',
      'notificationId',
      'recipientId',
      'userId',
      'applicationId',
    ] as const) {
      const value = this.stringValue(payload[key]);
      if (value) data[key] = value;
    }
    return Object.keys(data).length ? data : undefined;
  }
}
