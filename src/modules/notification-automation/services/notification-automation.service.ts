import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  FileAssetStatus,
  NotificationAudience,
  NotificationAutomationRunStatus,
  NotificationAutomationTrigger,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import type { TranslationKey } from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { BillingDunningService } from '@/modules/billing/services/billing-dunning.service';
import {
  CreateNotificationAutomationRuleDto,
  ListNotificationAutomationRunsDto,
  UpdateNotificationAutomationRuleDto,
} from '@/modules/notification-automation/dto/notification-automation-rule.dto';
import { NotificationsService } from '@/modules/notifications/services/notifications.service';
import {
  isNotificationTemplateKey,
  renderNotificationTemplate,
} from '@/modules/notifications/templates/notification-templates';

type ExecutionResult = {
  matchedCount: number;
  recipientCount: number;
  emailSent: number;
};

@Injectable()
export class NotificationAutomationService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationAutomationService.name);
  private timer?: NodeJS.Timeout;
  private polling = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly billingDunning: BillingDunningService,
    private readonly requestContext: RequestContextService,
  ) {}

  onModuleInit() {
    const startup = setTimeout(() => void this.pollSafely(), 20_000);
    startup.unref();
    this.timer = setInterval(() => void this.pollSafely(), 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async list(lang: string) {
    const rules = await this.prisma.notificationAutomationRule.findMany({
      where: { deletedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        creator: { select: { id: true, username: true, email: true } },
        runs: { orderBy: { startedAt: 'desc' }, take: 1 },
      },
    });
    return this.response(lang, 'notifications.automation.list.success', {
      rules,
      triggerDefaults: this.triggerDefaults(),
    });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    dto: CreateNotificationAutomationRuleDto,
  ) {
    this.validateChannels(dto.sendInApp ?? true, dto.sendEmail ?? true);
    this.normalizeConfig(dto.trigger, dto.config ?? {});
    const exists = await this.prisma.notificationAutomationRule.findFirst({
      where: { trigger: dto.trigger, deletedAt: null },
      select: { id: true },
    });
    if (exists)
      throw new ConflictException({
        code: 'NOTIFICATION_AUTOMATION_TRIGGER_EXISTS',
        message: 'An automation rule already exists for this trigger.',
      });

    const rule = await this.prisma.$transaction(async (tx) => {
      const created = await tx.notificationAutomationRule.create({
        data: {
          name: dto.name.trim(),
          description: dto.description?.trim() || null,
          trigger: dto.trigger,
          templateKey: dto.templateKey,
          isActive: dto.isActive ?? false,
          sendInApp: dto.sendInApp ?? true,
          sendEmail: dto.sendEmail ?? true,
          intervalMinutes: dto.intervalMinutes ?? 60,
          cooldownMinutes: dto.cooldownMinutes ?? 1440,
          config: this.normalizeConfig(dto.trigger, dto.config ?? {}),
          nextRunAt: dto.isActive ? new Date() : null,
          createdBy: actor.id,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: 'NOTIFICATION_AUTOMATION_CREATED',
          resource: 'NotificationAutomationRule',
          resourceId: created.id,
          status: 'SUCCESS',
          ipAddress: this.requestContext.get()?.ip,
          newValue: { trigger: created.trigger, isActive: created.isActive },
        },
      });
      return created;
    });
    return this.response(lang, 'notifications.automation.created', { rule });
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateNotificationAutomationRuleDto,
  ) {
    const current = await this.rule(id);
    const sendInApp = dto.sendInApp ?? current.sendInApp;
    const sendEmail = dto.sendEmail ?? current.sendEmail;
    this.validateChannels(sendInApp, sendEmail);
    const trigger = dto.trigger ?? current.trigger;
    const config = this.normalizeConfig(
      trigger,
      dto.config ?? (current.config as Record<string, unknown>),
    );
    if (trigger !== current.trigger) {
      const duplicate = await this.prisma.notificationAutomationRule.findFirst({
        where: { id: { not: id }, trigger, deletedAt: null },
        select: { id: true },
      });
      if (duplicate)
        throw new ConflictException({
          code: 'NOTIFICATION_AUTOMATION_TRIGGER_EXISTS',
          message: 'An automation rule already exists for this trigger.',
        });
    }

    const rule = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.notificationAutomationRule.updateMany({
        where: { id, version: dto.version, deletedAt: null },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description.trim() || null }
            : {}),
          trigger,
          config,
          ...(dto.templateKey !== undefined
            ? { templateKey: dto.templateKey }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          sendInApp,
          sendEmail,
          ...(dto.intervalMinutes !== undefined
            ? { intervalMinutes: dto.intervalMinutes }
            : {}),
          ...(dto.cooldownMinutes !== undefined
            ? { cooldownMinutes: dto.cooldownMinutes }
            : {}),
          ...(dto.isActive === true ? { nextRunAt: new Date() } : {}),
          ...(dto.isActive === false ? { nextRunAt: null } : {}),
          version: { increment: 1 },
        },
      });
      if (!updated.count)
        throw new ConflictException({
          code: 'NOTIFICATION_AUTOMATION_VERSION_CONFLICT',
          message: 'The automation rule changed after it was loaded.',
        });
      const result = await tx.notificationAutomationRule.findUniqueOrThrow({
        where: { id },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: 'NOTIFICATION_AUTOMATION_UPDATED',
          resource: 'NotificationAutomationRule',
          resourceId: id,
          status: 'SUCCESS',
          ipAddress: this.requestContext.get()?.ip,
          oldValue: { version: current.version, isActive: current.isActive },
          newValue: { version: result.version, isActive: result.isActive },
        },
      });
      return result;
    });
    return this.response(lang, 'notifications.automation.updated', { rule });
  }

  async remove(lang: string, actor: AuthenticatedUser, id: string) {
    const current = await this.rule(id);
    const deletedAt = new Date();
    await this.prisma.$transaction([
      this.prisma.notificationAutomationRule.update({
        where: { id },
        data: {
          deletedAt,
          isActive: false,
          nextRunAt: null,
          version: { increment: 1 },
        },
      }),
      this.prisma.auditLog.create({
        data: {
          userId: actor.id,
          action: 'NOTIFICATION_AUTOMATION_DELETED',
          resource: 'NotificationAutomationRule',
          resourceId: id,
          status: 'SUCCESS',
          ipAddress: this.requestContext.get()?.ip,
          oldValue: { trigger: current.trigger, version: current.version },
        },
      }),
    ]);
    return this.response(lang, 'notifications.automation.deleted', {
      id,
      deletedAt,
    });
  }

  async run(lang: string, id: string, actorId?: string) {
    const result = await this.executeRule(id, actorId);
    return this.response(lang, 'notifications.automation.ran', result);
  }

  async runs(
    lang: string,
    id: string,
    query: ListNotificationAutomationRunsDto,
  ) {
    await this.rule(id);
    const runs = await this.prisma.notificationAutomationRun.findMany({
      where: { ruleId: id, ...(query.status ? { status: query.status } : {}) },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    return this.response(lang, 'notifications.automation.runs.success', {
      runs,
    });
  }

  private async pollSafely() {
    if (this.polling) return;
    this.polling = true;
    try {
      const due = await this.prisma.notificationAutomationRule.findMany({
        where: {
          isActive: true,
          deletedAt: null,
          OR: [{ nextRunAt: null }, { nextRunAt: { lte: new Date() } }],
        },
        select: { id: true },
        take: 25,
      });
      for (const rule of due) {
        try {
          await this.executeRule(rule.id);
        } catch (error) {
          this.logger.warn(
            `Automation rule ${rule.id} failed: ${this.errorMessage(error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.warn(`Automation poll failed: ${this.errorMessage(error)}`);
    } finally {
      this.polling = false;
    }
  }

  private async executeRule(id: string, actorId?: string) {
    const rule = await this.rule(id);
    if (!rule.isActive)
      throw new BadRequestException({
        code: 'NOTIFICATION_AUTOMATION_INACTIVE',
        message: 'Activate the automation rule before running it.',
      });
    const windowKey = this.windowKey(rule.cooldownMinutes);
    let run: { id: string };
    try {
      run = await this.prisma.notificationAutomationRun.create({
        data: { ruleId: rule.id, windowKey },
        select: { id: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.notificationAutomationRun.findFirst({
          where: { ruleId: rule.id, windowKey },
        });
        return { deduplicated: true, run: existing };
      }
      throw error;
    }

    try {
      const result = await this.evaluate(rule, actorId);
      const completedAt = new Date();
      const [completed] = await this.prisma.$transaction([
        this.prisma.notificationAutomationRun.update({
          where: { id: run.id },
          data: {
            status: NotificationAutomationRunStatus.SUCCEEDED,
            ...result,
            completedAt,
          },
        }),
        this.prisma.notificationAutomationRule.update({
          where: { id: rule.id },
          data: {
            lastRunAt: completedAt,
            nextRunAt: new Date(
              completedAt.getTime() + rule.intervalMinutes * 60_000,
            ),
            lastRunStatus: NotificationAutomationRunStatus.SUCCEEDED,
            lastError: null,
          },
        }),
      ]);
      return { deduplicated: false, run: completed };
    } catch (error) {
      const completedAt = new Date();
      const message = this.errorMessage(error).slice(0, 2000);
      await this.prisma.$transaction([
        this.prisma.notificationAutomationRun.update({
          where: { id: run.id },
          data: {
            status: NotificationAutomationRunStatus.FAILED,
            error: message,
            completedAt,
          },
        }),
        this.prisma.notificationAutomationRule.update({
          where: { id: rule.id },
          data: {
            lastRunAt: completedAt,
            nextRunAt: new Date(
              completedAt.getTime() + rule.intervalMinutes * 60_000,
            ),
            lastRunStatus: NotificationAutomationRunStatus.FAILED,
            lastError: message,
          },
        }),
      ]);
      throw error;
    }
  }

  private async evaluate(
    rule: Awaited<ReturnType<NotificationAutomationService['rule']>>,
    actorId?: string,
  ): Promise<ExecutionResult> {
    const creatorId = actorId ?? (await this.rootUserId());
    const config = this.normalizeConfig(
      rule.trigger,
      rule.config as Record<string, unknown>,
    );
    switch (rule.trigger) {
      case NotificationAutomationTrigger.BILLING_PAST_DUE: {
        const result = await this.billingDunning.runOnce(creatorId);
        return {
          matchedCount: result.marked,
          recipientCount: result.notified,
          emailSent: result.emailsSent,
        };
      }
      case NotificationAutomationTrigger.EMAIL_VERIFICATION_REMINDER:
        return this.emailVerification(rule, config, creatorId);
      case NotificationAutomationTrigger.WORKSPACE_STORAGE_THRESHOLD:
        return this.storageThreshold(rule, config, creatorId);
      case NotificationAutomationTrigger.OUTBOX_FAILURE:
        return this.outboxFailure(rule, config, creatorId);
    }
  }

  private async emailVerification(
    rule: { templateKey: string; sendInApp: boolean; sendEmail: boolean },
    config: Record<string, number>,
    creatorId: string,
  ) {
    const users = await this.prisma.user.findMany({
      where: {
        emailVerified: false,
        isActive: true,
        deletedAt: null,
        createdAt: {
          lte: new Date(Date.now() - config.minimumAccountAgeHours * 3_600_000),
        },
      },
      orderBy: { createdAt: 'asc' },
      take: config.maxRecipients,
      select: { id: true },
    });
    if (!users.length) return this.emptyResult();
    const rendered = this.render(rule.templateKey, {});
    const sent = await this.notifications.createForUsers({
      createdBy: creatorId,
      userIds: users.map(({ id }) => id),
      audience: NotificationAudience.SELECTED,
      ...rendered,
      sendInApp: rule.sendInApp,
      sendEmail: rule.sendEmail,
    });
    return {
      matchedCount: users.length,
      recipientCount: sent.recipientCount,
      emailSent: sent.emailSent,
    };
  }

  private async storageThreshold(
    rule: { templateKey: string; sendInApp: boolean; sendEmail: boolean },
    config: Record<string, number>,
    creatorId: string,
  ) {
    const grouped = await this.prisma.fileAsset.groupBy({
      by: ['workspaceId'],
      where: { status: FileAssetStatus.READY, deletedAt: null },
      _sum: { sizeBytes: true },
    });
    const threshold = BigInt(Math.floor(config.thresholdMb * 1024 * 1024));
    const matches = grouped
      .filter((item) => (item._sum.sizeBytes ?? 0n) >= threshold)
      .slice(0, config.maxWorkspaces);
    let recipientCount = 0;
    let emailSent = 0;
    for (const item of matches) {
      const workspace = await this.prisma.workspace.findFirst({
        where: { id: item.workspaceId, deletedAt: null },
        select: {
          name: true,
          memberships: {
            where: { role: WorkspaceMemberRole.OWNER, isActive: true },
            select: { userId: true },
          },
        },
      });
      if (!workspace?.memberships.length) continue;
      const usedMb = Number((item._sum.sizeBytes ?? 0n) / 1024n / 1024n);
      const rendered = this.render(rule.templateKey, {
        workspaceName: workspace.name,
        usedMb: String(usedMb),
      });
      const sent = await this.notifications.createForUsers({
        createdBy: creatorId,
        userIds: workspace.memberships.map(({ userId }) => userId),
        audience: NotificationAudience.SELECTED,
        ...rendered,
        sendInApp: rule.sendInApp,
        sendEmail: rule.sendEmail,
      });
      recipientCount += sent.recipientCount;
      emailSent += sent.emailSent;
    }
    return { matchedCount: matches.length, recipientCount, emailSent };
  }

  private async outboxFailure(
    rule: { templateKey: string; sendInApp: boolean; sendEmail: boolean },
    config: Record<string, number>,
    creatorId: string,
  ) {
    const since = new Date(Date.now() - config.lookbackMinutes * 60_000);
    const failedCount = await this.prisma.outboxEvent.count({
      where: { deadLetteredAt: { gte: since } },
    });
    if (failedCount < config.thresholdCount)
      return { ...this.emptyResult(), matchedCount: failedCount };
    const roots = await this.prisma.user.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        roles: { some: { role: { isRoot: true, isActive: true } } },
      },
      select: { id: true },
    });
    const rendered = this.render(rule.templateKey, {
      failedCount: String(failedCount),
    });
    const sent = await this.notifications.createForUsers({
      createdBy: creatorId,
      userIds: roots.map(({ id }) => id),
      audience: NotificationAudience.SELECTED,
      ...rendered,
      sendInApp: rule.sendInApp,
      sendEmail: rule.sendEmail,
    });
    return {
      matchedCount: failedCount,
      recipientCount: sent.recipientCount,
      emailSent: sent.emailSent,
    };
  }

  private render(templateKey: string, vars: Record<string, string>) {
    if (!isNotificationTemplateKey(templateKey))
      throw new BadRequestException({
        code: 'NOTIFICATION_TEMPLATE_UNKNOWN',
        message: 'The automation rule references an unknown template.',
      });
    return renderNotificationTemplate(templateKey, vars);
  }

  private async rule(id: string) {
    const rule = await this.prisma.notificationAutomationRule.findFirst({
      where: { id, deletedAt: null },
    });
    if (!rule)
      throw new NotFoundException({
        code: 'NOTIFICATION_AUTOMATION_NOT_FOUND',
        message: 'Notification automation rule was not found.',
      });
    return rule;
  }

  private async rootUserId() {
    const root = await this.prisma.user.findFirst({
      where: {
        isActive: true,
        deletedAt: null,
        roles: { some: { role: { isRoot: true, isActive: true } } },
      },
      select: { id: true },
    });
    if (!root)
      throw new NotFoundException({
        code: 'ROOT_USER_NOT_FOUND',
        message: 'An active Root user is required for system automation.',
      });
    return root.id;
  }

  private validateChannels(sendInApp: boolean, sendEmail: boolean) {
    if (!sendInApp && !sendEmail)
      throw new BadRequestException({
        code: 'NOTIFICATION_AUTOMATION_CHANNEL_REQUIRED',
        message: 'Enable at least one delivery channel.',
      });
  }

  private normalizeConfig(
    trigger: NotificationAutomationTrigger,
    input: Record<string, unknown>,
  ): Record<string, number> {
    switch (trigger) {
      case NotificationAutomationTrigger.EMAIL_VERIFICATION_REMINDER:
        return {
          minimumAccountAgeHours: this.number(
            input.minimumAccountAgeHours,
            24,
            1,
            720,
          ),
          maxRecipients: this.number(input.maxRecipients, 200, 1, 500),
        };
      case NotificationAutomationTrigger.WORKSPACE_STORAGE_THRESHOLD:
        return {
          thresholdMb: this.number(input.thresholdMb, 1024, 1, 1_000_000),
          maxWorkspaces: this.number(input.maxWorkspaces, 100, 1, 500),
        };
      case NotificationAutomationTrigger.OUTBOX_FAILURE:
        return {
          lookbackMinutes: this.number(input.lookbackMinutes, 60, 5, 10080),
          thresholdCount: this.number(input.thresholdCount, 1, 1, 10000),
        };
      case NotificationAutomationTrigger.BILLING_PAST_DUE:
        return {};
    }
  }

  private number(value: unknown, fallback: number, min: number, max: number) {
    const result = value === undefined ? fallback : Number(value);
    if (!Number.isInteger(result) || result < min || result > max)
      throw new BadRequestException({
        code: 'NOTIFICATION_AUTOMATION_CONFIG_INVALID',
        message: `Automation config value must be an integer between ${min} and ${max}.`,
      });
    return result;
  }

  private windowKey(cooldownMinutes: number) {
    return String(Math.floor(Date.now() / (cooldownMinutes * 60_000)));
  }

  private emptyResult(): ExecutionResult {
    return { matchedCount: 0, recipientCount: 0, emailSent: 0 };
  }

  private triggerDefaults() {
    return Object.values(NotificationAutomationTrigger).map((trigger) => ({
      trigger,
      config: this.normalizeConfig(trigger, {}),
    }));
  }

  private errorMessage(error: unknown) {
    return error instanceof Error ? error.message : 'Unknown automation error';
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
    });
  }
}
