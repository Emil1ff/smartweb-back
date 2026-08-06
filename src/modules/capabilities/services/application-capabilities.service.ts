import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationCapabilityStatus,
  CapabilityAudienceScope,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
  type TranslationKey,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  ChangeCapabilityStatusDto,
  InstallApplicationCapabilityDto,
  ListApplicationCapabilitiesDto,
  PreviewCapabilityEligibilityDto,
  PreviewCapabilityUninstallDto,
  ReplaceCapabilityBindingsDto,
  UninstallApplicationCapabilityDto,
  UpdateApplicationCapabilityDto,
} from '@/modules/capabilities/dto/application-capability.dto';
import type { CapabilityDefinition } from '@/modules/capabilities/interfaces/capability-provider.interface';
import {
  CapabilityEligibilityService,
  type CapabilityEligibilityCandidate,
} from '@/modules/capabilities/services/capability-eligibility.service';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

const capabilityInclude = {
  panelBindings: {
    orderBy: [{ panelId: 'asc' }],
    include: {
      panel: {
        select: {
          id: true,
          key: true,
          name: true,
          slug: true,
          isActive: true,
          surfaceType: true,
        },
      },
    },
  },
  roleBindings: {
    orderBy: [{ scope: 'asc' }, { roleId: 'asc' }],
    include: {
      role: {
        select: {
          id: true,
          name: true,
          normalizedName: true,
          isActive: true,
          isOwner: true,
          deletedAt: true,
        },
      },
    },
  },
} satisfies Prisma.ApplicationCapabilityInclude;

type CapabilityRecord = Prisma.ApplicationCapabilityGetPayload<{
  include: typeof capabilityInclude;
}>;

@Injectable()
export class ApplicationCapabilitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly registry: CapabilityRegistryService,
    private readonly eligibilityService: CapabilityEligibilityService,
  ) {}

  async list(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    query: ListApplicationCapabilitiesDto,
  ) {
    await this.policy.require(actor, applicationId);
    const capabilities = await this.prisma.applicationCapability.findMany({
      where: {
        applicationId,
        ...(query.status
          ? { status: query.status }
          : query.includeUninstalled
            ? {}
            : { status: { not: ApplicationCapabilityStatus.UNINSTALLED } }),
      },
      include: capabilityInclude,
      orderBy: [{ installedAt: 'asc' }, { id: 'asc' }],
    });
    return this.response(lang, 'capabilities.list.retrieved', {
      capabilities: capabilities.map((capability) =>
        this.present(lang, capability),
      ),
      total: capabilities.length,
    });
  }

  async get(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    capabilityId: string,
  ) {
    await this.policy.require(actor, applicationId);
    const capability = await this.capability(
      this.prisma,
      applicationId,
      capabilityId,
    );
    return this.response(lang, 'capabilities.detail.retrieved', {
      capability: this.present(lang, capability),
    });
  }

  async previewEligibility(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: PreviewCapabilityEligibilityDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    const definition = this.definition(dto.capabilityKey);
    const eligibility = await this.eligibilityService.evaluate(
      this.prisma,
      this.candidate(
        application,
        definition,
        dto.config,
        dto.panelIds,
        dto.roleBindings,
      ),
    );
    return this.response(lang, 'capabilities.eligibility.checked', {
      capability: this.registry.present(definition, lang),
      eligibility,
    });
  }

  async install(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: InstallApplicationCapabilityDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    const definition = this.definition(dto.capabilityKey);
    this.assertInstallable(definition);
    if (definition.key === 'commerce.payments-billing' && !actor.isRoot) {
      const workspace = await this.prisma.workspace.findFirst({
        where: { id: application.workspaceId, deletedAt: null },
        select: { commerceEnabled: true },
      });
      if (!workspace?.commerceEnabled)
        throw new ConflictException({
          code: 'WORKSPACE_COMMERCE_DISABLED',
          message:
            'Workspace commerce is disabled by the platform. Ask Root to enable it.',
        });
    }
    const config = dto.config ?? {};
    this.assertConfig(definition, config);

    const capabilityId = await this.prisma.$transaction(async (tx) => {
      await this.lockApplication(tx, applicationId);
      const previous = await tx.applicationCapability.findUnique({
        where: {
          applicationId_capabilityKey: {
            applicationId,
            capabilityKey: definition.key,
          },
        },
        // include: capabilityInclude,
      });
      if (
        previous &&
        previous.status !== ApplicationCapabilityStatus.UNINSTALLED
      )
        throw new ConflictException({
          code: 'CAPABILITY_ALREADY_INSTALLED',
          message: 'This capability is already installed in the application.',
        });
      if (previous) await this.lockCapability(tx, applicationId, previous.id);

      const candidate = this.candidate(
        application,
        definition,
        config,
        dto.panelIds,
        dto.roleBindings,
      );
      const eligibility = await this.eligibilityService.evaluate(tx, candidate);
      if (!eligibility.eligible)
        throw new ConflictException({
          code: 'CAPABILITY_BINDINGS_INVALID',
          message:
            'Capability panel and role bindings do not satisfy installation requirements.',
          errors: eligibility.checks,
        });
      const data = {
        manifestVersion: definition.currentVersion,
        displayName: dto.displayName?.trim() || null,
        status: ApplicationCapabilityStatus.DRAFT,
        config: config as Prisma.InputJsonObject,
        updatedBy: actor.id,
        activatedAt: null,
        suspendedAt: null,
        uninstalledAt: null,
        uninstalledBy: null,
        statusReason: null,
        lastValidation: eligibility.checks as Prisma.InputJsonValue,
        lastValidatedAt: new Date(),
        lastValidationValid: eligibility.eligible,
      };
      const capability = previous
        ? await tx.applicationCapability.update({
            where: { id: previous.id },
            data: {
              ...data,
              installedBy: actor.id,
              installedAt: new Date(),
              version: { increment: 1 },
            },
          })
        : await tx.applicationCapability.create({
            data: {
              applicationId,
              capabilityKey: definition.key,
              ...data,
              installedBy: actor.id,
            },
          });
      if (previous) {
        await tx.applicationCapabilityPanel.deleteMany({
          where: { capabilityId: capability.id },
        });
        await tx.applicationCapabilityRole.deleteMany({
          where: { capabilityId: capability.id },
        });
      }
      await this.createBindings(
        tx,
        applicationId,
        capability.id,
        actor.id,
        dto.panelIds ?? [],
        dto.roleBindings ?? [],
      );
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.changed(
        tx,
        application.workspaceId,
        applicationId,
        actor.id,
        capability.id,
        'INSTALLED',
        {
          capabilityKey: definition.key,
          manifestVersion: definition.currentVersion,
          panelIds: dto.panelIds ?? [],
          roleBindings: dto.roleBindings ?? [],
        },
      );
      return capability.id;
    });
    const capability = await this.capability(
      this.prisma,
      applicationId,
      capabilityId,
    );
    return this.response(lang, 'capabilities.installed', {
      capability: this.present(lang, capability),
    });
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    capabilityId: string,
    dto: UpdateApplicationCapabilityDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    if (dto.displayName === undefined && dto.config === undefined)
      throw new BadRequestException({
        code: 'CAPABILITY_UPDATE_EMPTY',
        message: 'At least one capability field must be updated.',
      });
    await this.prisma.$transaction(async (tx) => {
      await this.lockCapability(tx, applicationId, capabilityId);
      const current = await this.capability(tx, applicationId, capabilityId);
      this.assertVersion(current.version, dto.version);
      this.assertConfigurable(current.status);
      const definition = this.definition(current.capabilityKey);
      this.assertInstallable(definition);
      const config =
        dto.config === undefined ? this.record(current.config) : dto.config;
      this.assertConfig(definition, config);
      const candidate = this.candidate(
        application,
        definition,
        config,
        current.panelBindings.map(({ panelId }) => panelId),
        current.roleBindings.map(({ roleId, scope }) => ({ roleId, scope })),
      );
      const eligibility = await this.eligibilityService.evaluate(tx, candidate);
      const updated = await tx.applicationCapability.updateMany({
        where: {
          id: capabilityId,
          applicationId,
          version: dto.version,
          status: {
            in: [
              ApplicationCapabilityStatus.DRAFT,
              ApplicationCapabilityStatus.SUSPENDED,
            ],
          },
        },
        data: {
          ...(dto.displayName !== undefined
            ? { displayName: dto.displayName.trim() || null }
            : {}),
          ...(dto.config !== undefined
            ? { config: config as Prisma.InputJsonObject }
            : {}),
          updatedBy: actor.id,
          lastValidation: eligibility.checks,
          lastValidatedAt: new Date(),
          lastValidationValid: eligibility.eligible,
          version: { increment: 1 },
        },
      });
      this.assertUpdated(updated.count);
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.changed(
        tx,
        application.workspaceId,
        applicationId,
        actor.id,
        capabilityId,
        'CONFIGURED',
        {
          capabilityKey: current.capabilityKey,
          previousVersion: dto.version,
          configChanged: dto.config !== undefined,
          displayNameChanged: dto.displayName !== undefined,
        },
      );
    });
    const capability = await this.capability(
      this.prisma,
      applicationId,
      capabilityId,
    );
    return this.response(lang, 'capabilities.updated', {
      capability: this.present(lang, capability),
    });
  }

  async replaceBindings(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    capabilityId: string,
    dto: ReplaceCapabilityBindingsDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockCapability(tx, applicationId, capabilityId);
      const current = await this.capability(tx, applicationId, capabilityId);
      this.assertVersion(current.version, dto.version);
      this.assertConfigurable(current.status);
      const definition = this.definition(current.capabilityKey);
      this.assertInstallable(definition);
      const eligibility = await this.eligibilityService.evaluate(
        tx,
        this.candidate(
          application,
          definition,
          this.record(current.config),
          dto.panelIds,
          dto.roleBindings,
        ),
      );
      await tx.applicationCapabilityPanel.deleteMany({
        where: { capabilityId },
      });
      await tx.applicationCapabilityRole.deleteMany({
        where: { capabilityId },
      });
      await this.createBindings(
        tx,
        applicationId,
        capabilityId,
        actor.id,
        dto.panelIds,
        dto.roleBindings,
      );
      const updated = await tx.applicationCapability.updateMany({
        where: {
          id: capabilityId,
          applicationId,
          version: dto.version,
          status: {
            in: [
              ApplicationCapabilityStatus.DRAFT,
              ApplicationCapabilityStatus.SUSPENDED,
            ],
          },
        },
        data: {
          updatedBy: actor.id,
          lastValidation: eligibility.checks,
          lastValidatedAt: new Date(),
          lastValidationValid: eligibility.eligible,
          version: { increment: 1 },
        },
      });
      this.assertUpdated(updated.count);
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.changed(
        tx,
        application.workspaceId,
        applicationId,
        actor.id,
        capabilityId,
        'BINDINGS_UPDATED',
        {
          capabilityKey: current.capabilityKey,
          panelIds: dto.panelIds,
          roleBindings: dto.roleBindings,
          eligible: eligibility.eligible,
        },
      );
    });
    const capability = await this.capability(
      this.prisma,
      applicationId,
      capabilityId,
    );
    return this.response(lang, 'capabilities.bindings.updated', {
      capability: this.present(lang, capability),
    });
  }

  async eligibility(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    capabilityId: string,
  ) {
    const { application } = await this.policy.require(actor, applicationId);
    const capability = await this.capability(
      this.prisma,
      applicationId,
      capabilityId,
    );
    const definition = this.definition(capability.capabilityKey);
    const eligibility = await this.eligibilityService.evaluate(
      this.prisma,
      this.candidate(
        application,
        definition,
        this.record(capability.config),
        capability.panelBindings.map(({ panelId }) => panelId),
        capability.roleBindings.map(({ roleId, scope }) => ({ roleId, scope })),
      ),
    );
    return this.response(lang, 'capabilities.eligibility.checked', {
      capabilityId,
      eligibility,
    });
  }

  async activate(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    capabilityId: string,
    dto: ChangeCapabilityStatusDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockCapability(tx, applicationId, capabilityId);
      const current = await this.capability(tx, applicationId, capabilityId);
      this.assertVersion(current.version, dto.version);
      if (
        current.status !== ApplicationCapabilityStatus.DRAFT &&
        current.status !== ApplicationCapabilityStatus.SUSPENDED
      )
        throw new ConflictException({
          code: 'CAPABILITY_ACTIVATION_STATE_INVALID',
          message: 'Only draft or suspended capabilities can be activated.',
        });
      const definition = this.definition(current.capabilityKey);
      this.assertInstallable(definition);
      const eligibility = await this.eligibilityService.evaluate(
        tx,
        this.candidate(
          application,
          definition,
          this.record(current.config),
          current.panelBindings.map(({ panelId }) => panelId),
          current.roleBindings.map(({ roleId, scope }) => ({
            roleId,
            scope,
          })),
        ),
      );
      if (!eligibility.eligible)
        throw new ConflictException({
          code: 'CAPABILITY_NOT_ELIGIBLE',
          message: 'Resolve capability eligibility errors before activation.',
          errors: eligibility.checks,
        });
      const updated = await tx.applicationCapability.updateMany({
        where: {
          id: capabilityId,
          applicationId,
          version: dto.version,
          status: {
            in: [
              ApplicationCapabilityStatus.DRAFT,
              ApplicationCapabilityStatus.SUSPENDED,
            ],
          },
        },
        data: {
          status: ApplicationCapabilityStatus.ACTIVE,
          updatedBy: actor.id,
          activatedAt: new Date(),
          suspendedAt: null,
          statusReason: null,
          lastValidation: [] as Prisma.InputJsonValue,
          lastValidatedAt: new Date(),
          lastValidationValid: true,
          version: { increment: 1 },
        },
      });
      this.assertUpdated(updated.count);
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.changed(
        tx,
        application.workspaceId,
        applicationId,
        actor.id,
        capabilityId,
        'ACTIVATED',
        { capabilityKey: current.capabilityKey },
      );
    });
    const capability = await this.capability(
      this.prisma,
      applicationId,
      capabilityId,
    );
    return this.response(lang, 'capabilities.activated', {
      capability: this.present(lang, capability),
    });
  }

  async suspend(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    capabilityId: string,
    dto: ChangeCapabilityStatusDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockCapability(tx, applicationId, capabilityId);
      const current = await this.capability(tx, applicationId, capabilityId);
      this.assertVersion(current.version, dto.version);
      if (current.status !== ApplicationCapabilityStatus.ACTIVE)
        throw new ConflictException({
          code: 'CAPABILITY_SUSPEND_STATE_INVALID',
          message: 'Only active capabilities can be suspended.',
        });
      const updated = await tx.applicationCapability.updateMany({
        where: {
          id: capabilityId,
          applicationId,
          version: dto.version,
          status: ApplicationCapabilityStatus.ACTIVE,
        },
        data: {
          status: ApplicationCapabilityStatus.SUSPENDED,
          updatedBy: actor.id,
          suspendedAt: new Date(),
          statusReason: dto.reason?.trim() || null,
          version: { increment: 1 },
        },
      });
      this.assertUpdated(updated.count);
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.changed(
        tx,
        application.workspaceId,
        applicationId,
        actor.id,
        capabilityId,
        'SUSPENDED',
        {
          capabilityKey: current.capabilityKey,
          reason: dto.reason?.trim() || null,
        },
      );
    });
    const capability = await this.capability(
      this.prisma,
      applicationId,
      capabilityId,
    );
    return this.response(lang, 'capabilities.suspended', {
      capability: this.present(lang, capability),
    });
  }

  async uninstallPreview(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    capabilityId: string,
    dto: PreviewCapabilityUninstallDto,
  ) {
    await this.write(actor, applicationId);
    const capability = await this.capability(
      this.prisma,
      applicationId,
      capabilityId,
    );
    this.assertVersion(capability.version, dto.version);
    const impact = this.uninstallImpact(capability);
    return this.response(lang, 'capabilities.uninstall.previewed', {
      impact,
      impactToken: this.impactToken(impact),
      requiredConfirmation: 'UNINSTALL',
    });
  }

  async uninstall(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    capabilityId: string,
    dto: UninstallApplicationCapabilityDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockCapability(tx, applicationId, capabilityId);
      const current = await this.capability(tx, applicationId, capabilityId);
      this.assertVersion(current.version, dto.version);
      const impact = this.uninstallImpact(current);
      const impactToken = (
        dto as UninstallApplicationCapabilityDto & {
          impactToken?: string;
        }
      ).impactToken;
      if (!impactToken || impactToken !== this.impactToken(impact))
        throw new ConflictException({
          code: 'CAPABILITY_UNINSTALL_IMPACT_CHANGED',
          message:
            'Capability uninstall impact changed. Request a new preview.',
        });
      await tx.applicationCapabilityPanel.deleteMany({
        where: { capabilityId },
      });
      await tx.applicationCapabilityRole.deleteMany({
        where: { capabilityId },
      });
      const updated = await tx.applicationCapability.updateMany({
        where: {
          id: capabilityId,
          applicationId,
          version: dto.version,
          status: { not: ApplicationCapabilityStatus.UNINSTALLED },
        },
        data: {
          status: ApplicationCapabilityStatus.UNINSTALLED,
          config: Prisma.JsonNull,
          updatedBy: actor.id,
          uninstalledAt: new Date(),
          uninstalledBy: actor.id,
          activatedAt: null,
          suspendedAt: null,
          statusReason: 'UNINSTALLED',
          lastValidation: Prisma.JsonNull,
          lastValidatedAt: new Date(),
          lastValidationValid: false,
          version: { increment: 1 },
        },
      });
      this.assertUpdated(updated.count);
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.changed(
        tx,
        application.workspaceId,
        applicationId,
        actor.id,
        capabilityId,
        'UNINSTALLED',
        impact,
      );
    });
    return this.response(lang, 'capabilities.uninstalled', {
      id: capabilityId,
      status: ApplicationCapabilityStatus.UNINSTALLED,
    });
  }

  private write(actor: AuthenticatedUser, applicationId: string) {
    return this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
  }

  private definition(capabilityKey: string) {
    const definition = this.registry.definition(capabilityKey);
    if (!definition)
      throw new NotFoundException({
        code: 'CAPABILITY_NOT_FOUND',
        message: 'Capability catalog item was not found.',
      });
    return definition;
  }

  private assertInstallable(definition: CapabilityDefinition) {
    if (!definition.platformEnabled)
      throw new ConflictException({
        code: 'CAPABILITY_PLATFORM_DISABLED',
        message:
          'This capability is disabled by the platform and cannot be installed or activated.',
        errors: [
          {
            capabilityKey: definition.key,
            platformEnabled: false,
          },
        ],
      });
    if (!definition.installable || !definition.providerRegistered)
      throw new ConflictException({
        code: 'CAPABILITY_NOT_INSTALLABLE',
        message:
          'This catalog item has no operational provider and cannot be installed.',
        errors: [
          {
            capabilityKey: definition.key,
            availability: definition.availability,
            providerRegistered: definition.providerRegistered,
          },
        ],
      });
  }

  private assertConfig(
    definition: CapabilityDefinition,
    config: Record<string, unknown>,
  ) {
    const issues = this.registry.validateConfig(definition, config);
    if (issues.length)
      throw new BadRequestException({
        code: 'CAPABILITY_CONFIG_INVALID',
        message: 'Capability configuration is invalid.',
        errors: issues,
      });
  }

  private candidate(
    application: {
      id: string;
      accessMode: CapabilityEligibilityCandidate['accessMode'];
    },
    definition: CapabilityDefinition,
    config: Record<string, unknown> | undefined,
    panelIds: string[] | undefined,
    roleBindings:
      Array<{ roleId: string; scope: CapabilityAudienceScope }> | undefined,
  ): CapabilityEligibilityCandidate {
    return {
      applicationId: application.id,
      accessMode: application.accessMode,
      capabilityKey: definition.key,
      manifestVersion: definition.currentVersion,
      config: config ?? {},
      panelIds: panelIds ?? [],
      roleBindings: roleBindings ?? [],
    };
  }

  private async createBindings(
    tx: Prisma.TransactionClient,
    applicationId: string,
    capabilityId: string,
    actorId: string,
    panelIds: string[],
    roleBindings: Array<{
      roleId: string;
      scope: CapabilityAudienceScope;
    }>,
  ) {
    if (panelIds.length)
      await tx.applicationCapabilityPanel.createMany({
        data: panelIds.map((panelId) => ({
          applicationId,
          capabilityId,
          panelId,
          assignedBy: actorId,
        })),
      });
    if (roleBindings.length)
      await tx.applicationCapabilityRole.createMany({
        data: roleBindings.map(({ roleId, scope }) => ({
          applicationId,
          capabilityId,
          roleId,
          scope,
          assignedBy: actorId,
        })),
      });
  }

  private async capability(
    db: PrismaService | Prisma.TransactionClient,
    applicationId: string,
    capabilityId: string,
  ) {
    const capability = await db.applicationCapability.findFirst({
      where: {
        id: capabilityId,
        applicationId,
        status: { not: ApplicationCapabilityStatus.UNINSTALLED },
      },
      include: capabilityInclude,
    });
    if (!capability)
      throw new NotFoundException({
        code: 'APPLICATION_CAPABILITY_NOT_FOUND',
        message: 'Application capability was not found.',
      });
    return capability;
  }

  private assertConfigurable(status: ApplicationCapabilityStatus) {
    if (
      status !== ApplicationCapabilityStatus.DRAFT &&
      status !== ApplicationCapabilityStatus.SUSPENDED
    )
      throw new ConflictException({
        code: 'CAPABILITY_MUST_BE_SUSPENDED',
        message:
          'Suspend an active capability before changing its configuration or bindings.',
      });
  }

  private assertVersion(actual: number, expected: number) {
    if (actual !== expected)
      throw new ConflictException({
        code: 'CAPABILITY_VERSION_CONFLICT',
        message: 'Capability was changed by another request.',
      });
  }

  private assertUpdated(count: number) {
    if (!count)
      throw new ConflictException({
        code: 'CAPABILITY_VERSION_CONFLICT',
        message: 'Capability was changed by another request.',
      });
  }

  private uninstallImpact(capability: CapabilityRecord) {
    return {
      capabilityId: capability.id,
      capabilityKey: capability.capabilityKey,
      version: capability.version,
      status: capability.status,
      panelBindingsRemoved: capability.panelBindings.length,
      roleBindingsRemoved: capability.roleBindings.length,
      configurationPurged: capability.config !== null,
      immediateRuntimeRevocation: true,
    };
  }

  private impactToken(impact: Record<string, unknown>) {
    return createHash('sha256').update(JSON.stringify(impact)).digest('hex');
  }

  private async lockApplication(
    tx: Prisma.TransactionClient,
    applicationId: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Application"
      WHERE "id" = ${applicationId}::uuid AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'APPLICATION_NOT_FOUND',
        message: 'Application was not found.',
      });
  }

  private async lockCapability(
    tx: Prisma.TransactionClient,
    applicationId: string,
    capabilityId: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "ApplicationCapability"
      WHERE "id" = ${capabilityId}::uuid
        AND "applicationId" = ${applicationId}::uuid
        AND "status" <> 'UNINSTALLED'
      FOR UPDATE
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'APPLICATION_CAPABILITY_NOT_FOUND',
        message: 'Application capability was not found.',
      });
  }

  private async changed(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    applicationId: string,
    actorId: string,
    capabilityId: string,
    action:
      | 'INSTALLED'
      | 'CONFIGURED'
      | 'BINDINGS_UPDATED'
      | 'ACTIVATED'
      | 'SUSPENDED'
      | 'UNINSTALLED',
    details: Record<string, unknown>,
  ) {
    await this.mutation.audit(tx, {
      actorId,
      workspaceId,
      applicationId,
      action: `APPLICATION_CAPABILITY_${action}`,
      resource: 'ApplicationCapability',
      resourceId: capabilityId,
      newValue: details as Prisma.InputJsonObject,
    });
    await this.mutation.event(
      tx,
      `application.capability.${action.toLowerCase().replace('_', '-')}.v1`,
      'ApplicationCapability',
      capabilityId,
      {
        workspaceId,
        applicationId,
        actorId,
        capabilityId,
        ...details,
      },
    );
  }

  private present(lang: string, capability: CapabilityRecord) {
    const definition = this.registry.definition(capability.capabilityKey);
    return {
      id: capability.id,
      applicationId: capability.applicationId,
      capabilityKey: capability.capabilityKey,
      manifestVersion: capability.manifestVersion,
      displayName: capability.displayName,
      status: capability.status,
      config: capability.config,
      version: capability.version,
      installedBy: capability.installedBy,
      updatedBy: capability.updatedBy,
      installedAt: capability.installedAt,
      updatedAt: capability.updatedAt,
      activatedAt: capability.activatedAt,
      suspendedAt: capability.suspendedAt,
      uninstalledAt: capability.uninstalledAt,
      statusReason: capability.statusReason,
      lastValidation: capability.lastValidation,
      lastValidatedAt: capability.lastValidatedAt,
      lastValidationValid: capability.lastValidationValid,
      definition: definition ? this.registry.present(definition, lang) : null,
      panelBindings: capability.panelBindings.map((binding) => ({
        panelId: binding.panelId,
        config: binding.config,
        version: binding.version,
        panel: binding.panel,
      })),
      roleBindings: capability.roleBindings.map((binding) => ({
        roleId: binding.roleId,
        scope: binding.scope,
        role: binding.role,
      })),
    };
  }

  private record(value: Prisma.JsonValue): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {};
  }

  private response(
    lang: string,
    messageKey: TranslationKey,
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
      service: 'capability-center',
      domain: 'application-capabilities',
    });
  }
}
