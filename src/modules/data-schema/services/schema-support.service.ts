import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WorkspaceMemberRole } from '@prisma/client';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';

@Injectable()
export class SchemaSupportService {
  constructor(
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
  ) {}

  read(actor: AuthenticatedUser, applicationId: string) {
    return this.policy.require(actor, applicationId);
  }

  write(actor: AuthenticatedUser, applicationId: string) {
    return this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
  }

  async changed(
    tx: Prisma.TransactionClient,
    input: {
      actorId: string;
      applicationId: string;
      workspaceId: string;
      action: string;
      resource: string;
      resourceId: string;
      payload?: Prisma.InputJsonValue;
    },
  ) {
    await this.mutation.touchDraft(tx, input.applicationId, input.actorId);
    await this.mutation.audit(tx, {
      actorId: input.actorId,
      workspaceId: input.workspaceId,
      action: input.action,
      resource: input.resource,
      resourceId: input.resourceId,
      newValue: input.payload,
    });
    await this.mutation.event(
      tx,
      `builder.${input.resource.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()}.${input.action.toLowerCase()}.v1`,
      input.resource,
      input.resourceId,
      {
        applicationId: input.applicationId,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        ...(input.payload &&
        typeof input.payload === 'object' &&
        !Array.isArray(input.payload)
          ? input.payload
          : {}),
      },
    );
  }

  response(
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

  notFound(resource: string): never {
    throw new NotFoundException({
      code: `${resource.toUpperCase()}_NOT_FOUND`,
      message: `${resource} was not found.`,
    });
  }
}
