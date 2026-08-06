import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  BillingInvoiceStatus,
  BillingPlanStatus,
  PaymentProviderStatus,
  PaymentTransactionStatus,
  Prisma,
  WorkspaceSubscriptionStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  ConfirmManualPaymentDto,
  ListBillingTransactionsDto,
  ProviderVersionDto,
  SetWorkspaceCommerceDto,
  UpsertBillingPlanDto,
  UpsertPaymentProviderDto,
} from '@/modules/billing/dto/billing.dto';
import { CredentialVaultService } from '@/modules/billing/services/credential-vault.service';
import { PaymentProviderRegistryService } from '@/modules/billing/services/payment-provider-registry.service';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
  type TranslationKey,
} from '@/common/i18n/translations';

@Injectable()
export class PlatformBillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: CredentialVaultService,
    private readonly registry: PaymentProviderRegistryService,
    private readonly context: RequestContextService,
  ) {}

  async listProviders(lang: string) {
    const providers = await this.prisma.platformPaymentProvider.findMany({
      orderBy: [{ status: 'asc' }, { key: 'asc' }],
    });
    return this.success(lang, 'billing.providers.retrieved', {
      providers: providers.map((provider) => this.mapProvider(provider)),
      installedAdapters: this.registry.keys(),
    });
  }

  async listCheckoutProviders(lang: string) {
    const providers = await this.prisma.platformPaymentProvider.findMany({
      where: { status: PaymentProviderStatus.ACTIVE },
      select: {
        key: true,
        displayName: true,
        mode: true,
        publicConfig: true,
      },
      orderBy: [{ key: 'asc' }],
    });
    return this.success(lang, 'billing.providers.retrieved', {
      providers: providers.filter((provider) =>
        Boolean(this.registry.get(provider.key)),
      ),
    });
  }

  async upsertProvider(
    lang: string,
    actor: AuthenticatedUser,
    key: string,
    dto: UpsertPaymentProviderDto,
  ) {
    const providerKey = this.providerKey(key);
    const current = await this.prisma.platformPaymentProvider.findUnique({
      where: { key: providerKey },
    });
    if (current && dto.version && current.version !== dto.version)
      this.versionConflict('PAYMENT_PROVIDER_VERSION_CONFLICT');
    const credentialData =
      dto.secretKey !== undefined || dto.webhookSecret !== undefined
        ? this.vault.encrypt(providerKey, {
            ...(current ? this.vault.decrypt(providerKey, current) : {}),
            ...(dto.secretKey !== undefined
              ? { secretKey: dto.secretKey }
              : {}),
            ...(dto.webhookSecret !== undefined
              ? { webhookSecret: dto.webhookSecret }
              : {}),
          })
        : {};
    const provider = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.platformPaymentProvider.upsert({
        where: { key: providerKey },
        create: {
          key: providerKey,
          displayName: dto.displayName.trim(),
          mode: dto.mode,
          publicConfig: dto.publicConfig as Prisma.InputJsonValue | undefined,
          ...credentialData,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        update: {
          displayName: dto.displayName.trim(),
          mode: dto.mode,
          publicConfig: dto.publicConfig as Prisma.InputJsonValue | undefined,
          ...credentialData,
          ...(Object.keys(credentialData).length
            ? { credentialVersion: { increment: 1 } }
            : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });
      await this.audit(tx, actor.id, 'PAYMENT_PROVIDER_CONFIGURED', saved.id, {
        key: saved.key,
        mode: saved.mode,
        credentialChanged: Object.keys(credentialData).length > 0,
      });
      return saved;
    });
    return this.success(lang, 'billing.provider.saved', {
      provider: this.mapProvider(provider),
    });
  }

  async activateProvider(
    lang: string,
    actor: AuthenticatedUser,
    key: string,
    dto: ProviderVersionDto,
  ) {
    return this.providerStatus(lang, actor, key, dto, true);
  }

  async disableProvider(
    lang: string,
    actor: AuthenticatedUser,
    key: string,
    dto: ProviderVersionDto,
  ) {
    return this.providerStatus(lang, actor, key, dto, false);
  }

  async listPlans(lang: string, publicOnly = false) {
    const plans = await this.prisma.billingPlan.findMany({
      where: publicOnly
        ? { status: BillingPlanStatus.ACTIVE, isPublic: true }
        : undefined,
      orderBy: [{ amountMinor: 'asc' }, { code: 'asc' }],
    });
    return this.success(lang, 'billing.plans.retrieved', { plans });
  }

  async upsertPlan(
    lang: string,
    actor: AuthenticatedUser,
    code: string,
    dto: UpsertBillingPlanDto,
  ) {
    const planCode = this.planCode(code);
    const current = await this.prisma.billingPlan.findUnique({
      where: { code: planCode },
    });
    if (
      current?.isSystem &&
      current.code === 'FREE' &&
      dto.status === BillingPlanStatus.ARCHIVED
    )
      throw new ConflictException({
        code: 'SYSTEM_FREE_PLAN_REQUIRED',
        message: 'The system FREE fallback plan cannot be archived.',
      });
    if (current && dto.version && current.version !== dto.version)
      this.versionConflict('BILLING_PLAN_VERSION_CONFLICT');
    const plan = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.billingPlan.upsert({
        where: { code: planCode },
        create: {
          code: planCode,
          name: dto.name.trim(),
          description: dto.description?.trim(),
          amountMinor: dto.amountMinor,
          currency: dto.currency,
          interval: dto.interval,
          trialDays: dto.trialDays,
          status: dto.status,
          isPublic: dto.isPublic,
          entitlements: dto.entitlements as Prisma.InputJsonValue,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        update: {
          name: dto.name.trim(),
          description: dto.description?.trim(),
          amountMinor: dto.amountMinor,
          currency: dto.currency,
          interval: dto.interval,
          trialDays: dto.trialDays,
          status: dto.status,
          isPublic: dto.isPublic,
          entitlements: dto.entitlements as Prisma.InputJsonValue,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });
      await this.audit(tx, actor.id, 'BILLING_PLAN_CONFIGURED', saved.id, {
        code: saved.code,
        status: saved.status,
        amountMinor: saved.amountMinor,
      });
      await tx.outboxEvent.create({
        data: {
          eventType: 'platform.billing.plan.updated.v1',
          aggregateType: 'BillingPlan',
          aggregateId: saved.id,
          payload: {
            code: saved.code,
            status: saved.status,
            actorId: actor.id,
          },
        },
      });
      return saved;
    });
    return this.success(lang, 'billing.plan.saved', { plan });
  }

  async listCommerceWorkspaces(lang: string) {
    const workspaces = await this.prisma.workspace.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        commerceEnabled: true,
        version: true,
        updatedAt: true,
        _count: {
          select: {
            applications: { where: { deletedAt: null } },
            memberships: { where: { isActive: true } },
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: 200,
    });
    return this.success(lang, 'billing.commerce.workspaces.retrieved', {
      workspaces: workspaces.map((workspace) => ({
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        type: workspace.type,
        commerceEnabled: workspace.commerceEnabled,
        version: workspace.version,
        updatedAt: workspace.updatedAt,
        applicationCount: workspace._count.applications,
        memberCount: workspace._count.memberships,
      })),
    });
  }

  async setWorkspaceCommerce(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
    dto: SetWorkspaceCommerceDto,
  ) {
    const current = await this.prisma.workspace.findFirst({
      where: { id: workspaceId, deletedAt: null },
      select: {
        id: true,
        name: true,
        commerceEnabled: true,
        version: true,
      },
    });
    if (!current)
      throw new NotFoundException({
        code: 'WORKSPACE_NOT_FOUND',
        message: 'Workspace was not found.',
      });
    if (current.version !== dto.version)
      this.versionConflict('WORKSPACE_VERSION_CONFLICT');
    const workspace = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.workspace.update({
        where: { id: workspaceId },
        data: {
          commerceEnabled: dto.enabled,
          version: { increment: 1 },
        },
        select: {
          id: true,
          name: true,
          slug: true,
          commerceEnabled: true,
          version: true,
        },
      });
      await this.audit(
        tx,
        actor.id,
        'WORKSPACE_COMMERCE_TOGGLED',
        updated.id,
        {
          workspaceId: updated.id,
          commerceEnabled: updated.commerceEnabled,
        },
        updated.id,
      );
      await tx.outboxEvent.create({
        data: {
          eventType: 'platform.billing.commerce.updated.v1',
          aggregateType: 'Workspace',
          aggregateId: updated.id,
          payload: {
            workspaceId: updated.id,
            commerceEnabled: updated.commerceEnabled,
            actorId: actor.id,
          },
        },
      });
      return updated;
    });
    return this.success(lang, 'billing.commerce.workspace.updated', {
      workspace,
    });
  }

  async listTransactions(lang: string, query: ListBillingTransactionsDto) {
    const transactions = await this.prisma.paymentTransaction.findMany({
      include: {
        workspace: { select: { id: true, name: true, slug: true } },
        invoice: true,
        provider: { select: { key: true, displayName: true, mode: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: query.limit,
    });
    return this.success(lang, 'billing.transactions.retrieved', {
      transactions,
    });
  }

  async confirmManual(
    lang: string,
    actor: AuthenticatedUser,
    transactionId: string,
    dto: ConfirmManualPaymentDto,
  ) {
    const transaction = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`${transactionId}:manual-payment`})) IS NULL AS locked`;
      const current = await tx.paymentTransaction.findUnique({
        where: { id: transactionId },
        include: {
          provider: true,
          invoice: { include: { subscription: true, plan: true } },
        },
      });
      if (!current) this.missing('PAYMENT_TRANSACTION_NOT_FOUND');
      if (current.provider.key !== 'MANUAL')
        throw new ConflictException({
          code: 'MANUAL_CONFIRMATION_NOT_SUPPORTED',
          message: 'Only MANUAL transactions can be confirmed by Root.',
        });
      if (dto.version !== current.version)
        this.versionConflict('PAYMENT_TRANSACTION_VERSION_CONFLICT');
      if (current.status === PaymentTransactionStatus.SUCCEEDED) return current;
      if (!current.invoice?.subscription)
        throw new ConflictException({
          code: 'PAYMENT_SUBSCRIPTION_MISSING',
          message:
            'The transaction is not connected to a subscription invoice.',
        });
      const now = new Date();
      const plan = current.invoice.plan;
      const periodEnd = this.periodEnd(now, plan.interval);
      await tx.paymentTransaction.update({
        where: { id: current.id },
        data: {
          status: PaymentTransactionStatus.SUCCEEDED,
          succeededAt: now,
          version: { increment: 1 },
        },
      });
      await tx.billingInvoice.update({
        where: { id: current.invoice.id },
        data: { status: BillingInvoiceStatus.PAID, paidAt: now },
      });
      await tx.workspaceSubscription.update({
        where: { id: current.invoice.subscription.id },
        data: {
          planId: plan.id,
          providerId: current.providerId,
          status: WorkspaceSubscriptionStatus.ACTIVE,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
          version: { increment: 1 },
        },
      });
      await this.audit(
        tx,
        actor.id,
        'MANUAL_PAYMENT_CONFIRMED',
        current.id,
        {
          workspaceId: current.workspaceId,
          amountMinor: current.amountMinor,
        },
        current.workspaceId,
      );
      return tx.paymentTransaction.findUniqueOrThrow({
        where: { id: current.id },
        include: { invoice: true, provider: true },
      });
    });
    return this.success(lang, 'billing.manual.confirmed', {
      transaction,
    });
  }

  private async providerStatus(
    lang: string,
    actor: AuthenticatedUser,
    key: string,
    dto: ProviderVersionDto,
    activate: boolean,
  ) {
    const providerKey = this.providerKey(key);
    const current = await this.prisma.platformPaymentProvider.findUnique({
      where: { key: providerKey },
    });
    if (!current) this.missing('PAYMENT_PROVIDER_NOT_FOUND');
    if (current.version !== dto.version)
      this.versionConflict('PAYMENT_PROVIDER_VERSION_CONFLICT');
    const adapter = this.registry.get(providerKey);
    if (activate && !adapter)
      throw new UnprocessableEntityException({
        code: 'PAYMENT_PROVIDER_ADAPTER_MISSING',
        message: `No installed adapter can execute ${providerKey} payments.`,
      });
    if (activate && adapter) {
      const credentials = this.vault.decrypt(providerKey, current);
      if (adapter.requiresSecret && !credentials?.secretKey)
        throw new UnprocessableEntityException({
          code: 'PAYMENT_PROVIDER_CREDENTIALS_REQUIRED',
          message: 'Configure provider credentials before activation.',
        });
      await adapter.validateConfiguration({
        publicConfig: (current.publicConfig ?? {}) as Record<string, unknown>,
        credentials,
      });
    }
    const provider = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.platformPaymentProvider.update({
        where: { id: current.id },
        data: {
          status: activate
            ? PaymentProviderStatus.ACTIVE
            : PaymentProviderStatus.DISABLED,
          lastValidatedAt: activate ? new Date() : current.lastValidatedAt,
          lastErrorCode: null,
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      await this.audit(
        tx,
        actor.id,
        activate ? 'PAYMENT_PROVIDER_ACTIVATED' : 'PAYMENT_PROVIDER_DISABLED',
        updated.id,
        { key: updated.key, status: updated.status },
      );
      return updated;
    });
    return this.success(
      lang,
      activate ? 'billing.provider.activated' : 'billing.provider.disabled',
      { provider: this.mapProvider(provider) },
    );
  }

  private mapProvider(provider: {
    id: string;
    key: string;
    displayName: string;
    mode: unknown;
    status: unknown;
    publicConfig: unknown;
    credentialMask: string | null;
    credentialVersion: number;
    version: number;
    lastValidatedAt: Date | null;
    lastErrorCode: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: provider.id,
      key: provider.key,
      displayName: provider.displayName,
      mode: provider.mode,
      status: provider.status,
      publicConfig: provider.publicConfig,
      credentialsConfigured: Boolean(provider.credentialMask),
      credentialMask: provider.credentialMask,
      credentialVersion: provider.credentialVersion,
      adapterInstalled: Boolean(this.registry.get(provider.key)),
      version: provider.version,
      lastValidatedAt: provider.lastValidatedAt,
      lastErrorCode: provider.lastErrorCode,
      createdAt: provider.createdAt,
      updatedAt: provider.updatedAt,
    };
  }

  private audit(
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    resourceId: string,
    value: Prisma.InputJsonValue,
    workspaceId?: string,
  ) {
    return tx.auditLog.create({
      data: {
        userId: actorId,
        workspaceId,
        action,
        resource: 'Billing',
        resourceId,
        newValue: value,
        ipAddress: this.context.get()?.ip,
        status: 'SUCCESS',
      },
    });
  }

  private providerKey(value: string) {
    const key = value.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(key))
      throw new ConflictException({
        code: 'PAYMENT_PROVIDER_KEY_INVALID',
        message: 'Invalid provider key.',
      });
    return key;
  }

  private planCode(value: string) {
    const code = value.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(code))
      throw new ConflictException({
        code: 'BILLING_PLAN_CODE_INVALID',
        message: 'Invalid plan code.',
      });
    return code;
  }

  private periodEnd(start: Date, interval: 'MONTHLY' | 'YEARLY') {
    const end = new Date(start);
    if (interval === 'YEARLY') end.setUTCFullYear(end.getUTCFullYear() + 1);
    else end.setUTCMonth(end.getUTCMonth() + 1);
    return end;
  }

  private missing(code: string): never {
    throw new NotFoundException({
      code,
      message: 'Billing resource was not found.',
    });
  }

  private versionConflict(code: string): never {
    throw new ConflictException({
      code,
      message: 'Billing data changed after the client loaded it.',
    });
  }

  private success(
    lang: string,
    key: TranslationKey,
    data?: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: key,
      data,
      service: 'billing-service',
      domain: 'platform-billing',
    });
  }
}
