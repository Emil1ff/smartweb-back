import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationPanelMode,
  ApplicationRegistrationMode,
  Prisma,
} from '@prisma/client';

export type RegistrationRoleApplication = {
  id: string;
  accessMode: ApplicationAccessMode;
  panelMode: ApplicationPanelMode;
  publishedVersion: number;
  registrationRoleId: string | null;
};

@Injectable()
export class ApplicationRegistrationRoleService {
  async resolveConfiguration(
    tx: Prisma.TransactionClient,
    application: RegistrationRoleApplication,
    registrationMode: ApplicationRegistrationMode,
    requestedRoleId: string | null | undefined,
  ): Promise<string | null> {
    if (!this.requiresAudienceRole(application)) {
      if (requestedRoleId)
        throw new BadRequestException({
          code: 'APPLICATION_REGISTRATION_AUDIENCE_ROLE_NOT_ALLOWED',
          message:
            'A registration audience role is only supported by multi-panel RBAC applications.',
        });
      return null;
    }

    if (
      registrationMode !== ApplicationRegistrationMode.PUBLIC &&
      requestedRoleId === undefined
    )
      return application.registrationRoleId;

    const roleId =
      requestedRoleId === undefined
        ? application.registrationRoleId
        : requestedRoleId;
    if (!roleId) {
      if (registrationMode === ApplicationRegistrationMode.PUBLIC)
        this.audienceRoleRequired();
      return null;
    }

    const currentPanelId = await this.assertCurrentSinglePanelRole(
      tx,
      application.id,
      roleId,
    );
    if (registrationMode === ApplicationRegistrationMode.PUBLIC) {
      const publishedPanels = await this.publishedPanels(tx, application);
      this.assertPublishedSinglePanelRole(
        publishedPanels,
        roleId,
        currentPanelId,
      );
    }
    return roleId;
  }

  async assign(
    tx: Prisma.TransactionClient,
    application: RegistrationRoleApplication,
    membershipId: string,
    actorId: string,
  ): Promise<void> {
    if (application.accessMode !== ApplicationAccessMode.RBAC) return;

    const defaultRole = await tx.applicationRole.findFirst({
      where: {
        applicationId: application.id,
        isDefault: true,
        isActive: true,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!defaultRole)
      throw new ConflictException({
        code: 'APPLICATION_DEFAULT_ROLE_REQUIRED',
        message: 'Public registration requires an active default role.',
      });

    const roleIds = [defaultRole.id];
    if (application.panelMode === ApplicationPanelMode.MULTIPLE) {
      const audienceRoleId = application.registrationRoleId;
      if (!audienceRoleId) this.audienceRoleRequired();
      const audienceRole = await tx.applicationRole.findFirst({
        where: {
          id: audienceRoleId,
          applicationId: application.id,
          isOwner: false,
          isActive: true,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!audienceRole) this.audienceRoleInvalid();
      const publishedPanels = await this.publishedPanels(tx, application);
      const audiencePanelId = this.assertPublishedSinglePanelRole(
        publishedPanels,
        audienceRole.id,
      );
      roleIds.push(audienceRole.id);
      this.assertAssignedRoleAudience(
        publishedPanels,
        roleIds,
        audiencePanelId,
      );
    }

    await tx.applicationRoleAssignment.createMany({
      data: [...new Set(roleIds)].map((roleId) => ({
        membershipId,
        roleId,
        assignedBy: actorId,
      })),
      skipDuplicates: true,
    });
  }

  private requiresAudienceRole(application: RegistrationRoleApplication) {
    return (
      application.accessMode === ApplicationAccessMode.RBAC &&
      application.panelMode === ApplicationPanelMode.MULTIPLE
    );
  }

  private async assertCurrentSinglePanelRole(
    tx: Prisma.TransactionClient,
    applicationId: string,
    roleId: string,
  ): Promise<string> {
    const role = await tx.applicationRole.findFirst({
      where: {
        id: roleId,
        applicationId,
        isOwner: false,
        isDefault: false,
        isActive: true,
        deletedAt: null,
      },
      select: {
        id: true,
        panels: {
          where: {
            panel: {
              applicationId,
              isActive: true,
            },
          },
          select: { panelId: true },
          take: 2,
        },
      },
    });
    if (!role || role.panels.length !== 1) this.audienceRoleInvalid();
    return role.panels[0].panelId;
  }

  private assertPublishedSinglePanelRole(
    panels: Array<Record<string, unknown>>,
    roleId: string,
    expectedPanelId?: string,
  ): string {
    const matchingPanelIds = this.matchingPanelIds(panels, [roleId]);
    if (matchingPanelIds.length !== 1)
      throw new ConflictException({
        code: 'APPLICATION_REGISTRATION_AUDIENCE_ROLE_NOT_PUBLISHED',
        message:
          'The registration audience role must expose exactly one active panel in the current published version.',
      });
    if (expectedPanelId && matchingPanelIds[0] !== expectedPanelId)
      throw new ConflictException({
        code: 'APPLICATION_REGISTRATION_AUDIENCE_PANEL_MISMATCH',
        message:
          'The registration audience role must expose the same panel in the draft and current published version.',
      });
    return matchingPanelIds[0];
  }

  private assertAssignedRoleAudience(
    panels: Array<Record<string, unknown>>,
    roleIds: string[],
    expectedPanelId: string,
  ): void {
    const matchingPanelIds = this.matchingPanelIds(panels, roleIds);
    if (
      matchingPanelIds.length !== 1 ||
      matchingPanelIds[0] !== expectedPanelId
    )
      throw new ConflictException({
        code: 'APPLICATION_REGISTRATION_ASSIGNED_ROLE_AUDIENCE_INVALID',
        message:
          'Automatically assigned registration roles must expose only the configured audience panel.',
      });
  }

  private async publishedPanels(
    tx: Prisma.TransactionClient,
    application: RegistrationRoleApplication,
  ): Promise<Array<Record<string, unknown>>> {
    const published =
      application.publishedVersion > 0
        ? await tx.publishedVersion.findUnique({
            where: {
              applicationId_version: {
                applicationId: application.id,
                version: application.publishedVersion,
              },
            },
            select: { snapshot: true },
          })
        : null;
    const snapshot = this.record(published?.snapshot);
    const panels = Array.isArray(snapshot.panels)
      ? snapshot.panels.map((value) => this.record(value))
      : [];
    return panels;
  }

  private matchingPanelIds(
    panels: Array<Record<string, unknown>>,
    roleIds: string[],
  ): string[] {
    const assignedRoleIds = new Set(roleIds);
    return [
      ...new Set(
        panels.flatMap((panel) => {
          if (
            typeof panel.id !== 'string' ||
            panel.isActive !== true ||
            !Array.isArray(panel.audienceRoles) ||
            !panel.audienceRoles.some((value) =>
              assignedRoleIds.has(String(this.record(value).roleId)),
            )
          )
            return [];
          return [panel.id];
        }),
      ),
    ];
  }

  private audienceRoleRequired(): never {
    throw new ConflictException({
      code: 'APPLICATION_REGISTRATION_AUDIENCE_ROLE_REQUIRED',
      message:
        'Select a single-panel audience role before enabling public registration for a multi-panel application.',
    });
  }

  private audienceRoleInvalid(): never {
    throw new BadRequestException({
      code: 'APPLICATION_REGISTRATION_AUDIENCE_ROLE_INVALID',
      message:
        'The registration audience role must be an active non-owner role assigned to exactly one active panel.',
    });
  }

  private record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}
