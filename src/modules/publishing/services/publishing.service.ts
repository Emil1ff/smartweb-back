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
import { PublishApplicationDto } from '@/modules/publishing/dto/publish.dto';
import { PublishingCompilerService } from '@/modules/publishing/services/publishing-compiler.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';

@Injectable()
export class PublishingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly compiler: PublishingCompilerService,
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
    const snapshot = await this.compiler.snapshot(applicationId);
    const issues = this.compiler.validate(snapshot);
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
    const snapshot = await this.compiler.snapshot(applicationId);
    const issues = this.compiler.validate(snapshot);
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
    const publishSnapshot = this.compiler.materializeForPublish(snapshot);
    const serializableSnapshot = JSON.parse(
      JSON.stringify(publishSnapshot),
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
        where: {
          applicationId,
          deletedAt: null,
          status: BuilderPageStatus.DRAFT,
        },
        data: { status: BuilderPageStatus.ACTIVE },
      });
      await tx.dataModel.updateMany({
        where: {
          applicationId,
          deletedAt: null,
          status: DataModelStatus.DRAFT,
        },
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
