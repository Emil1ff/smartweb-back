import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import type { LanguageCode } from '@/common/i18n/translations';
import type { RegisterDto } from '@/modules/auth/dto/credentials/register.dto';
import { personalBillingAccountKey } from '@/modules/billing/platform-billing-account-key';

export type PreparedUserRegistration = {
  username: string;
  email: string;
  phoneNumber?: string;
  firstName?: string;
  lastName?: string;
  passwordHash: string;
};

@Injectable()
export class UserRegistrationService {
  async prepare(dto: RegisterDto): Promise<PreparedUserRegistration> {
    return {
      username: dto.username.trim().toLowerCase(),
      email: dto.email.trim().toLowerCase(),
      phoneNumber: dto.phoneNumber,
      firstName: dto.firstName?.trim(),
      lastName: dto.lastName?.trim(),
      passwordHash: await bcrypt.hash(dto.password, 12),
    };
  }

  async create(
    tx: Prisma.TransactionClient,
    language: LanguageCode,
    input: PreparedUserRegistration,
  ) {
    const [languageRecord, defaultRole, freePlan] = await Promise.all([
      tx.language.findUnique({ where: { code: language } }),
      tx.role.findFirst({ where: { isDefault: true, isActive: true } }),
      tx.billingPlan.findFirst({ where: { code: 'FREE', status: 'ACTIVE' } }),
    ]);
    if (!defaultRole) throw new Error('Default role is not configured.');
    if (!freePlan) throw new Error('FREE billing plan is not configured.');

    const user = await tx.user.create({
      data: {
        username: input.username,
        email: input.email,
        phoneNumber: input.phoneNumber,
        passwordHash: input.passwordHash,
        defaultLanguageId: languageRecord?.id,
        profile: {
          create: {
            firstName: input.firstName,
            lastName: input.lastName,
          },
        },
        roles: { create: { roleId: defaultRole.id } },
        settings: { create: { languageId: languageRecord?.id } },
        notificationPreferences: { create: {} },
      },
    });
    await tx.platformBillingAccount.create({
      data: {
        key: personalBillingAccountKey(user.id),
        type: 'PERSONAL',
        name: `${user.username} personal`,
        ownerUserId: user.id,
        subscription: {
          create: {
            planId: freePlan.id,
            status: 'ACTIVE',
            currentPeriodStart: new Date(),
          },
        },
      },
    });
    return user;
  }
}
