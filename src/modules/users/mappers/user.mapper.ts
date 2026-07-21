import type { Prisma } from '@prisma/client';

export const userViewInclude = {
  profile: true,
  settings: { include: { language: true } },
  notificationPreferences: true,
  roles: { include: { role: true } },
} satisfies Prisma.UserInclude;

export type UserViewRecord = Prisma.UserGetPayload<{
  include: typeof userViewInclude;
}>;

export function mapUserView(user: UserViewRecord) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    phoneNumber: user.phoneNumber,
    emailVerified: user.emailVerified,
    phoneVerified: user.phoneVerified,
    isActive: user.isActive,
    isLocked: user.isLocked,
    lockoutEnd: user.lockoutEnd,
    deletedAt: user.deletedAt,
    profile: user.profile,
    settings: user.settings,
    notificationPreferences: user.notificationPreferences,
    roles: user.roles.map(({ role }) => ({
      id: role.id,
      name: role.name,
      code: role.normalizedName,
      priority: role.priority,
      isRoot: role.isRoot,
      isSystem: role.isSystem,
      isDefault: role.isDefault,
    })),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
