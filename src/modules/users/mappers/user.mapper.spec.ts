import { mapUserView } from '@/modules/users/mappers/user.mapper';

describe('mapUserView', () => {
  it('returns the public administration view without authentication secrets', () => {
    const source = {
      id: 'user-id',
      username: 'demo',
      email: 'demo@example.com',
      phoneNumber: null,
      emailVerified: false,
      phoneVerified: false,
      isActive: true,
      isLocked: false,
      lockoutEnd: null,
      deletedAt: null,
      profile: null,
      settings: null,
      notificationPreferences: null,
      roles: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      passwordHash: 'must-not-leak',
      securityStamp: 'must-not-leak',
      tokenVersion: 42,
    };

    const result = mapUserView(source as never) as Record<string, unknown>;
    expect(result.passwordHash).toBeUndefined();
    expect(result.securityStamp).toBeUndefined();
    expect(result.tokenVersion).toBeUndefined();
    expect(result.username).toBe('demo');
  });
});
