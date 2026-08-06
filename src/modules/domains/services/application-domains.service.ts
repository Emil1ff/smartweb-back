import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DomainMappingStatus,
  DomainMappingType,
  DomainTlsStatus,
  DomainVerificationMethod,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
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
  CreateApplicationDomainDto,
  ListPlatformDomainsDto,
  RootDomainStatusDto,
  UpdateApplicationDomainDto,
  VerifyApplicationDomainDto,
} from '@/modules/domains/dto/application-domain.dto';
import { DnsLookupService } from '@/modules/domains/services/dns-lookup.service';
import { DomainNameService } from '@/modules/domains/services/domain-name.service';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';

const domainSelect = {
  id: true,
  applicationId: true,
  hostname: true,
  type: true,
  status: true,
  verificationMethod: true,
  verificationRecordName: true,
  verificationAttempts: true,
  tlsStatus: true,
  isPrimary: true,
  redirectToPrimary: true,
  verifiedAt: true,
  activatedAt: true,
  suspendedAt: true,
  lastCheckedAt: true,
  nextCheckAt: true,
  failureReasonCode: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.DomainMappingSelect;

@Injectable()
export class ApplicationDomainsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly names: DomainNameService,
    private readonly dns: DnsLookupService,
    private readonly config: ConfigService,
    private readonly entitlements: WorkspaceEntitlementService,
  ) {}

  async list(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.requireManager(actor, applicationId);
    const domains = await this.prisma.domainMapping.findMany({
      where: { applicationId, deletedAt: null },
      select: domainSelect,
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });
    return this.response(lang, 'domains.list.retrieved', {
      domains,
      routing: this.routingInstructions(),
    });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreateApplicationDomainDto,
  ) {
    const { application } = await this.requireManager(actor, applicationId);
    if (!actor.isRoot) {
      const enabled = await this.entitlements.allows(
        application.workspaceId,
        'custom_domain.enabled',
      );
      const maximum = await this.entitlements.limit(
        application.workspaceId,
        'custom_domain.max',
      );
      if (!enabled || maximum < 1)
        throw new HttpException(
          {
            code: 'CUSTOM_DOMAIN_PLAN_REQUIRED',
            message: 'Upgrade the workspace plan to connect a custom domain.',
          },
          HttpStatus.PAYMENT_REQUIRED,
        );
      const used = await this.prisma.domainMapping.count({
        where: {
          application: { workspaceId: application.workspaceId },
          type: DomainMappingType.CUSTOM,
          deletedAt: null,
        },
      });
      if (used >= maximum)
        throw new ConflictException({
          code: 'CUSTOM_DOMAIN_LIMIT_REACHED',
          message: `The workspace plan allows ${maximum} custom domain(s).`,
        });
    }
    const hostname = this.names.normalize(dto.hostname);
    const challenge = this.challenge(hostname);
    try {
      const domain = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, applicationId);
        const created = await tx.domainMapping.create({
          data: {
            applicationId,
            hostname,
            type: DomainMappingType.CUSTOM,
            status: DomainMappingStatus.PENDING_VERIFICATION,
            verificationMethod: DomainVerificationMethod.DNS_TXT,
            verificationTokenHash: challenge.hash,
            verificationRecordName: challenge.recordName,
            tlsStatus: DomainTlsStatus.NOT_REQUESTED,
            createdBy: actor.id,
          },
          select: domainSelect,
        });
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          applicationId,
          action: 'DOMAIN_ADDED',
          resource: 'DomainMapping',
          resourceId: created.id,
          newValue: {
            hostname,
            type: DomainMappingType.CUSTOM,
            status: created.status,
          },
        });
        await this.mutation.event(
          tx,
          'application.domain.verification_requested.v1',
          'DomainMapping',
          created.id,
          { applicationId, hostname, actorId: actor.id },
        );
        return created;
      });
      return this.response(lang, 'domains.created', {
        domain,
        verification: this.verificationInstructions(
          hostname,
          challenge.recordName,
          challenge.value,
        ),
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException({
          code: 'CUSTOM_DOMAIN_ALREADY_CLAIMED',
          message: 'This hostname is already claimed by another application.',
        });
      throw error;
    }
  }

  async rotateChallenge(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    domainId: string,
    dto: VerifyApplicationDomainDto,
  ) {
    const { application } = await this.requireManager(actor, applicationId);
    const current = await this.requireCustom(applicationId, domainId);
    if (current.status === DomainMappingStatus.ACTIVE)
      throw new ConflictException({
        code: 'CUSTOM_DOMAIN_ALREADY_ACTIVE',
        message: 'An active domain does not need a new verification challenge.',
      });
    const challenge = this.challenge(current.hostname);
    const domain = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.domainMapping.updateMany({
        where: {
          id: domainId,
          applicationId,
          version: dto.version,
          deletedAt: null,
        },
        data: {
          status: DomainMappingStatus.PENDING_VERIFICATION,
          verificationTokenHash: challenge.hash,
          verificationRecordName: challenge.recordName,
          verificationAttempts: 0,
          lastCheckedAt: null,
          nextCheckAt: null,
          failureReasonCode: null,
          version: { increment: 1 },
        },
      });
      if (!updated.count) this.versionConflict();
      const result = await tx.domainMapping.findUniqueOrThrow({
        where: { id: domainId },
        select: domainSelect,
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: 'DOMAIN_VERIFICATION_REQUESTED',
        resource: 'DomainMapping',
        resourceId: domainId,
        oldValue: { version: dto.version },
        newValue: { version: result.version, hostname: result.hostname },
      });
      return result;
    });
    return this.response(lang, 'domains.challenge.rotated', {
      domain,
      verification: this.verificationInstructions(
        current.hostname,
        challenge.recordName,
        challenge.value,
      ),
    });
  }

  async verify(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    domainId: string,
    dto: VerifyApplicationDomainDto,
  ) {
    const { application } = await this.requireManager(actor, applicationId);
    const current = await this.requireCustom(applicationId, domainId);
    if (current.version !== dto.version) this.versionConflict();
    if (current.status === DomainMappingStatus.ACTIVE)
      return this.response(lang, 'domains.verified', { domain: current });
    if (!current.verificationRecordName || !current.verificationTokenHash)
      throw new ConflictException({
        code: 'DOMAIN_CHALLENGE_MISSING',
        message: 'Rotate the verification challenge before checking DNS.',
      });
    if (current.nextCheckAt && current.nextCheckAt > new Date())
      throw new HttpException(
        {
          code: 'DOMAIN_VERIFICATION_COOLDOWN',
          message: 'Wait for the DNS verification cooldown before retrying.',
          retryAt: current.nextCheckAt,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );

    let values: string[] = [];
    try {
      values = (await this.dns.resolveTxt(current.verificationRecordName)).map(
        (parts) => parts.join(''),
      );
    } catch {
      values = [];
    }
    const matched = values.some((value) =>
      this.secureEqual(this.hash(value), current.verificationTokenHash!),
    );
    const cooldown = this.config.get<number>(
      'domain.verificationCooldownSeconds',
      30,
    );
    const now = new Date();
    const nextCheckAt = new Date(now.getTime() + cooldown * 1000);
    if (!matched) {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.domainMapping.updateMany({
          where: { id: domainId, version: dto.version, deletedAt: null },
          data: {
            status: DomainMappingStatus.VERIFICATION_FAILED,
            verificationAttempts: { increment: 1 },
            lastCheckedAt: now,
            nextCheckAt,
            failureReasonCode: 'DNS_TXT_NOT_FOUND',
            version: { increment: 1 },
          },
        });
        if (!updated.count) this.versionConflict();
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          applicationId,
          action: 'DOMAIN_VERIFICATION_FAILED',
          resource: 'DomainMapping',
          resourceId: domainId,
          newValue: {
            hostname: current.hostname,
            reason: 'DNS_TXT_NOT_FOUND',
          },
        });
      });
      throw new ConflictException({
        code: 'DOMAIN_DNS_VERIFICATION_FAILED',
        message:
          'The expected TXT record was not found. DNS propagation can take time.',
        retryAt: nextCheckAt,
      });
    }

    const domain = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, applicationId);
      const updated = await tx.domainMapping.updateMany({
        where: { id: domainId, version: dto.version, deletedAt: null },
        data: {
          status: DomainMappingStatus.ACTIVE,
          tlsStatus: DomainTlsStatus.PENDING,
          verifiedAt: now,
          activatedAt: now,
          suspendedAt: null,
          lastCheckedAt: now,
          nextCheckAt: null,
          failureReasonCode: null,
          verificationTokenHash: null,
          version: { increment: 1 },
        },
      });
      if (!updated.count) this.versionConflict();
      const result = await tx.domainMapping.findUniqueOrThrow({
        where: { id: domainId },
        select: domainSelect,
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: 'DOMAIN_VERIFIED',
        resource: 'DomainMapping',
        resourceId: domainId,
        newValue: { hostname: result.hostname, status: result.status },
      });
      await this.mutation.event(
        tx,
        'application.domain.activated.v1',
        'DomainMapping',
        domainId,
        { applicationId, hostname: result.hostname, actorId: actor.id },
      );
      return result;
    });
    return this.response(lang, 'domains.verified', { domain });
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    domainId: string,
    dto: UpdateApplicationDomainDto,
  ) {
    const { application } = await this.requireManager(actor, applicationId);
    if (dto.isPrimary === false)
      throw new BadRequestException({
        code: 'DOMAIN_PRIMARY_REPLACEMENT_REQUIRED',
        message:
          'Select another active domain instead of clearing the primary.',
      });
    const domain = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, applicationId);
      const current = await tx.domainMapping.findFirst({
        where: { id: domainId, applicationId, deletedAt: null },
      });
      if (!current) this.missing();
      if (current.version !== dto.version) this.versionConflict();
      if (dto.isPrimary && current.status !== DomainMappingStatus.ACTIVE)
        throw new ConflictException({
          code: 'DOMAIN_NOT_ACTIVE',
          message: 'Only an active domain can become primary.',
        });
      if (dto.isPrimary) {
        // Demoted hosts (usually the PLATFORM subdomain) should redirect to the
        // new primary so invitation/email links and hosted SPA hosts stay canonical.
        await tx.domainMapping.updateMany({
          where: { applicationId, isPrimary: true, deletedAt: null },
          data: {
            isPrimary: false,
            redirectToPrimary: true,
            version: { increment: 1 },
          },
        });
      }
      const result = await tx.domainMapping.update({
        where: { id: domainId },
        data: {
          ...(dto.isPrimary
            ? { isPrimary: true, redirectToPrimary: false }
            : {}),
          ...(dto.redirectToPrimary !== undefined
            ? {
                redirectToPrimary: current.isPrimary
                  ? false
                  : dto.redirectToPrimary,
              }
            : {}),
          version: { increment: 1 },
        },
        select: domainSelect,
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: dto.isPrimary ? 'DOMAIN_PRIMARY_CHANGED' : 'DOMAIN_UPDATED',
        resource: 'DomainMapping',
        resourceId: domainId,
        oldValue: {
          isPrimary: current.isPrimary,
          redirectToPrimary: current.redirectToPrimary,
          version: current.version,
        },
        newValue: {
          isPrimary: result.isPrimary,
          redirectToPrimary: result.redirectToPrimary,
          version: result.version,
        },
      });
      return result;
    });
    return this.response(lang, 'domains.updated', { domain });
  }

  async remove(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    domainId: string,
  ) {
    const { application } = await this.requireManager(actor, applicationId);
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, applicationId);
      const current = await tx.domainMapping.findFirst({
        where: { id: domainId, applicationId, deletedAt: null },
      });
      if (!current) this.missing();
      if (current.type !== DomainMappingType.CUSTOM)
        throw new BadRequestException({
          code: 'PLATFORM_DOMAIN_IMMUTABLE',
          message: 'The managed platform domain cannot be removed.',
        });
      await tx.domainMapping.update({
        where: { id: domainId },
        data: {
          status: DomainMappingStatus.SUSPENDED,
          isPrimary: false,
          redirectToPrimary: false,
          suspendedAt: new Date(),
          deletedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (current.isPrimary) {
        const fallback =
          (await tx.domainMapping.findFirst({
            where: {
              applicationId,
              id: { not: domainId },
              type: DomainMappingType.PLATFORM,
              status: DomainMappingStatus.ACTIVE,
              deletedAt: null,
            },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
          })) ??
          (await tx.domainMapping.findFirst({
            where: {
              applicationId,
              id: { not: domainId },
              status: DomainMappingStatus.ACTIVE,
              deletedAt: null,
            },
            orderBy: [{ createdAt: 'asc' }],
            select: { id: true },
          }));
        if (!fallback)
          throw new ConflictException({
            code: 'DOMAIN_PRIMARY_FALLBACK_MISSING',
            message: 'No active fallback domain is available.',
          });
        await tx.domainMapping.update({
          where: { id: fallback.id },
          data: {
            isPrimary: true,
            redirectToPrimary: false,
            version: { increment: 1 },
          },
        });
      }
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: 'DOMAIN_REMOVED',
        resource: 'DomainMapping',
        resourceId: domainId,
        oldValue: { hostname: current.hostname, isPrimary: current.isPrimary },
      });
      await this.mutation.event(
        tx,
        'application.domain.removed.v1',
        'DomainMapping',
        domainId,
        { applicationId, hostname: current.hostname, actorId: actor.id },
      );
    });
    return this.response(lang, 'domains.removed');
  }

  async platformList(lang: string, query: ListPlatformDomainsDto) {
    const domains = await this.prisma.domainMapping.findMany({
      where: {
        deletedAt: null,
        ...(query.status ? { status: query.status } : {}),
        ...(query.type ? { type: query.type } : {}),
        ...(query.search
          ? {
              OR: [
                { hostname: { contains: query.search, mode: 'insensitive' } },
                {
                  application: {
                    name: { contains: query.search, mode: 'insensitive' },
                  },
                },
              ],
            }
          : {}),
      },
      select: {
        ...domainSelect,
        application: {
          select: {
            id: true,
            name: true,
            slug: true,
            workspace: { select: { id: true, name: true, slug: true } },
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: Math.min(query.limit, 200),
    });
    return this.response(lang, 'domains.platform.list.retrieved', { domains });
  }

  rootSuspend(
    lang: string,
    actor: AuthenticatedUser,
    domainId: string,
    dto: RootDomainStatusDto,
  ) {
    return this.rootStatus(lang, actor, domainId, dto, false);
  }

  rootActivate(
    lang: string,
    actor: AuthenticatedUser,
    domainId: string,
    dto: RootDomainStatusDto,
  ) {
    return this.rootStatus(lang, actor, domainId, dto, true);
  }

  private async rootStatus(
    lang: string,
    actor: AuthenticatedUser,
    domainId: string,
    dto: RootDomainStatusDto,
    activate: boolean,
  ) {
    const domain = await this.prisma.$transaction(async (tx) => {
      const current = await tx.domainMapping.findFirst({
        where: { id: domainId, deletedAt: null },
        include: { application: { select: { workspaceId: true } } },
      });
      if (!current) this.missing();
      if (current.type !== DomainMappingType.CUSTOM)
        throw new BadRequestException({
          code: 'PLATFORM_DOMAIN_IMMUTABLE',
          message: 'Platform domains are managed by the platform lifecycle.',
        });
      if (current.version !== dto.version) this.versionConflict();
      if (activate && !current.verifiedAt)
        throw new ConflictException({
          code: 'DOMAIN_NOT_VERIFIED',
          message: 'An unverified domain cannot be activated.',
        });
      if (!activate && current.isPrimary) {
        const fallback =
          (await tx.domainMapping.findFirst({
            where: {
              applicationId: current.applicationId,
              id: { not: current.id },
              type: DomainMappingType.PLATFORM,
              status: DomainMappingStatus.ACTIVE,
              deletedAt: null,
            },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
          })) ??
          (await tx.domainMapping.findFirst({
            where: {
              applicationId: current.applicationId,
              id: { not: current.id },
              status: DomainMappingStatus.ACTIVE,
              deletedAt: null,
            },
            orderBy: [{ createdAt: 'asc' }],
            select: { id: true },
          }));
        if (!fallback)
          throw new ConflictException({
            code: 'DOMAIN_PRIMARY_FALLBACK_MISSING',
            message: 'No active fallback domain is available.',
          });
        await tx.domainMapping.update({
          where: { id: fallback.id },
          data: { isPrimary: true, version: { increment: 1 } },
        });
      }
      const result = await tx.domainMapping.update({
        where: { id: domainId },
        data: activate
          ? {
              status: DomainMappingStatus.ACTIVE,
              suspendedAt: null,
              failureReasonCode: null,
              version: { increment: 1 },
            }
          : {
              status: DomainMappingStatus.SUSPENDED,
              isPrimary: false,
              suspendedAt: new Date(),
              failureReasonCode: dto.reason ?? 'ROOT_SUSPENDED',
              version: { increment: 1 },
            },
        select: domainSelect,
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: current.application.workspaceId,
        applicationId: current.applicationId,
        action: activate ? 'DOMAIN_ACTIVATED' : 'DOMAIN_SUSPENDED',
        resource: 'DomainMapping',
        resourceId: domainId,
        oldValue: { status: current.status, version: current.version },
        newValue: {
          status: result.status,
          version: result.version,
          reason: dto.reason,
        },
      });
      return result;
    });
    return this.response(
      lang,
      activate ? 'domains.root.activated' : 'domains.root.suspended',
      { domain },
    );
  }

  private requireManager(actor: AuthenticatedUser, applicationId: string) {
    return this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
  }

  private async requireCustom(applicationId: string, domainId: string) {
    const domain = await this.prisma.domainMapping.findFirst({
      where: {
        id: domainId,
        applicationId,
        type: DomainMappingType.CUSTOM,
        deletedAt: null,
      },
      select: { ...domainSelect, verificationTokenHash: true },
    });
    if (!domain) this.missing();
    return domain;
  }

  private challenge(hostname: string) {
    const token = randomBytes(32).toString('base64url');
    const value = `smartweb-verification=${token}`;
    return {
      value,
      hash: this.hash(value),
      recordName: this.names.verificationRecord(hostname),
    };
  }

  private verificationInstructions(
    hostname: string,
    recordName: string,
    value: string,
  ) {
    return {
      ownership: { type: 'TXT', name: recordName, value },
      routing: {
        type: 'CNAME',
        name: hostname,
        value: this.names.cnameTarget(),
        apexAlternative: 'Use ALIAS, ANAME or provider CNAME flattening.',
      },
    };
  }

  private routingInstructions() {
    return {
      target: this.names.cnameTarget(),
      preferredRecordType: 'CNAME',
      apexAlternative: 'ALIAS_ANAME_OR_CNAME_FLATTENING',
    };
  }

  private hash(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }

  private secureEqual(left: string, right: string) {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private lock(tx: Prisma.TransactionClient, applicationId: string) {
    return tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`${applicationId}:domains`})) IS NULL AS locked`;
  }

  private versionConflict(): never {
    throw new ConflictException({
      code: 'DOMAIN_VERSION_CONFLICT',
      message: 'Domain settings changed after the client loaded them.',
    });
  }

  private missing(): never {
    throw new NotFoundException({
      code: 'DOMAIN_NOT_FOUND',
      message: 'Domain mapping was not found.',
    });
  }

  private response(
    lang: string,
    key: TranslationKey,
    data?: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: key,
      data,
      service: 'domain-service',
      domain: 'application-domains',
    });
  }
}
