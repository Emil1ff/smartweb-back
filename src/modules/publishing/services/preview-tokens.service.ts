import { randomBytes, createHash } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WorkspaceMemberRole } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import { CreatePreviewTokenDto } from '@/modules/publishing/dto/preview.dto';
import { PublishingCompilerService } from '@/modules/publishing/services/publishing-compiler.service';

@Injectable()
export class PreviewTokensService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly compiler: PublishingCompilerService,
  ) {}

  async list(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const now = new Date();
    const tokens = await this.prisma.previewToken.findMany({
      where: { applicationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
      select: {
        id: true,
        draftRevision: true,
        createdBy: true,
        expiresAt: true,
        revokedAt: true,
        lastAccessedAt: true,
        createdAt: true,
      },
    });
    return this.response(lang, 'publishing.previewTokens.retrieved', {
      tokens: tokens.map((token) => ({
        ...token,
        status: token.revokedAt
          ? 'REVOKED'
          : token.expiresAt <= now
            ? 'EXPIRED'
            : 'ACTIVE',
      })),
    });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreatePreviewTokenDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const snapshot = await this.compiler.snapshot(applicationId);
    if (!snapshot.draft)
      throw new NotFoundException({
        code: 'APPLICATION_DRAFT_NOT_FOUND',
        message: 'Application draft was not found.',
      });
    const draftRevision = snapshot.draft.revision;
    const issues = this.compiler.validate(snapshot);
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = this.hash(rawToken);
    const expiresAt = new Date(Date.now() + dto.ttlSeconds * 1000);
    const previewToken = await this.prisma.$transaction(async (tx) => {
      const lockedRevision = await this.lockDraft(tx, applicationId);
      if (lockedRevision !== draftRevision)
        throw new ConflictException({
          code: 'DRAFT_CHANGED_DURING_PREVIEW_CREATION',
          message: 'Draft changed while the preview was being prepared.',
        });
      const activeCount = await tx.previewToken.count({
        where: {
          applicationId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (activeCount >= 10)
        throw new ConflictException({
          code: 'PREVIEW_TOKEN_LIMIT_REACHED',
          message: 'Revoke an active preview token before creating another.',
        });
      const created = await tx.previewToken.create({
        data: {
          applicationId,
          tokenHash,
          draftRevision,
          createdBy: actor.id,
          expiresAt,
        },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'PREVIEW_TOKEN_CREATED',
        resource: 'PreviewToken',
        resourceId: created.id,
        newValue: {
          applicationId,
          draftRevision,
          expiresAt: expiresAt.toISOString(),
          validationIssueCount: issues.length,
        },
      });
      await this.mutation.event(
        tx,
        'builder.preview-token.created.v1',
        'PreviewToken',
        created.id,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
          draftRevision,
          expiresAt: expiresAt.toISOString(),
        },
      );
      return created;
    });
    return this.response(lang, 'publishing.previewToken.created', {
      previewToken: {
        id: previewToken.id,
        token: rawToken,
        draftRevision: previewToken.draftRevision,
        expiresAt: previewToken.expiresAt,
        runtimePath: `/${resolveLanguage(lang)}/preview/${rawToken}`,
        valid: issues.length === 0,
        issues,
      },
    });
  }

  async revoke(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    tokenId: string,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.previewToken.updateMany({
        where: { id: tokenId, applicationId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (!result.count)
        throw new NotFoundException({
          code: 'PREVIEW_TOKEN_NOT_FOUND',
          message: 'Active preview token was not found.',
        });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'PREVIEW_TOKEN_REVOKED',
        resource: 'PreviewToken',
        resourceId: tokenId,
        newValue: { applicationId },
      });
      await this.mutation.event(
        tx,
        'builder.preview-token.revoked.v1',
        'PreviewToken',
        tokenId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
        },
      );
    });
    return this.response(lang, 'publishing.previewToken.revoked', {
      id: tokenId,
    });
  }

  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private async lockDraft(tx: Prisma.TransactionClient, applicationId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string; revision: number }>>`
      SELECT "id", "revision" FROM "ApplicationDraft"
      WHERE "applicationId" = ${applicationId}::uuid
      FOR UPDATE
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'APPLICATION_DRAFT_NOT_FOUND',
        message: 'Application draft was not found.',
      });
    return rows[0].revision;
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
