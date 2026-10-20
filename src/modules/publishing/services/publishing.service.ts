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
import { SchemaChangePlansService } from '@/modules/data-schema/services/schema-change-plans.service';

@Injectable()
export class PublishingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly compiler: PublishingCompilerService,
    private readonly schemaChanges: SchemaChangePlansService,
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
    const publishableStatuses: ApplicationStatus[] = [
      ApplicationStatus.DRAFT_ONLY,
      ApplicationStatus.ACTIVE,
      ApplicationStatus.MAINTENANCE,
    ];
    if (!publishableStatuses.includes(application.status))
      throw new ConflictException({
        code: 'PUBLISH_APPLICATION_STATE_FORBIDDEN',
        message: 'This application lifecycle state cannot be published.',
        status: application.status,
      });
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
    const release = this.compiler.releaseArtifacts(publishSnapshot);
    const version = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(
          hashtext(${`${applicationId}:lifecycle`})
        )
      `;
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(
          hashtextextended(${`${applicationId}:publish-schema`}, 0)
        )
      `;
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(
          hashtextextended(${`${applicationId}:data-migration`}, 0)
        )
      `;
      const readyPlans = await this.schemaChanges.assertPublishable(
        tx,
        applicationId,
        dto.expectedRevision,
        application.publishedVersion,
      );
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
          releaseFormatVersion: 1,
          snapshot: this.json(release.snapshot),
          uiSnapshot: this.json(release.uiSnapshot),
          schemaSnapshot: this.json(release.schemaSnapshot),
          capabilityManifest: this.json(release.capabilityManifest),
          publishedBy: actor.id,
        },
      });
      await this.schemaChanges.activateForRelease(
        tx,
        readyPlans,
        actor.id,
        published.id,
        application.workspaceId,
      );
      const activated = await tx.application.updateMany({
        where: {
          id: applicationId,
          version: application.version,
          publishedVersion: application.publishedVersion,
          deletedAt: null,
          status: { in: publishableStatuses },
          suspendedAt: null,
          suspensionSource: null,
          workspace: { deletedAt: null },
        },
        data: {
          publishedVersion: nextVersion,
          status: ApplicationStatus.ACTIVE,
          version: { increment: 1 },
        },
      });
      if (!activated.count)
        throw new ConflictException({
          code: 'PUBLISH_LIFECYCLE_CONFLICT',
          message:
            'Application lifecycle changed while publishing; the release was rolled back.',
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
          releaseFormatVersion: 1,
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
        releaseFormatVersion: true,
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

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
