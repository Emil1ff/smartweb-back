import { AuthService } from '@/modules/auth/services/auth.service';

describe('AuthService OAuth two-factor gate', () => {
  const user = {
    id: 'user-id',
    username: 'oauth-user',
    email: 'oauth@example.com',
    phoneNumber: null,
    emailVerified: true,
    phoneVerified: false,
  };
  const auditCreate = jest.fn();
  const loginHistoryCreate = jest.fn();
  const userFindFirstOrThrow = jest.fn();
  const factorFindUnique = jest.fn();
  const transactionClient = {
    auditLog: { create: auditCreate },
    loginHistory: { create: loginHistoryCreate },
    user: { findFirstOrThrow: userFindFirstOrThrow },
    twoFactorSecret: { findUnique: factorFindUnique },
  };
  const transaction = jest.fn(
    (callback: (client: typeof transactionClient) => Promise<unknown>) =>
      callback(transactionClient),
  );
  const prisma = {
    $transaction: transaction,
  };
  const challenges = { create: jest.fn() };
  const outbox = { record: jest.fn() };
  const tokens = { issue: jest.fn() };
  const requestContext = {
    get: jest.fn(() => ({ ip: '127.0.0.1', userAgent: 'test-agent' })),
  };
  const service = new AuthService(
    prisma as never,
    {} as never,
    requestContext as never,
    challenges as never,
    outbox,
    tokens as never,
    {} as never,
    {} as never,
    {} as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    userFindFirstOrThrow.mockResolvedValue(user);
    challenges.create.mockResolvedValue({
      token: 'challenge-token',
      expiresIn: 300,
    });
    tokens.issue.mockResolvedValue({
      user,
      tokens: {
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        tokenType: 'Bearer',
        expiresIn: '15m',
        sessionId: 'session-id',
      },
    });
  });

  it('returns the standard short-lived challenge instead of OAuth tokens when 2FA is enabled', async () => {
    factorFindUnique.mockResolvedValue({ enabled: true });

    const result = await service.completeOAuthLogin('en', user.id);

    expect(result.data).toMatchObject({
      requiresTwoFactor: true,
      challengeToken: 'challenge-token',
      expiresIn: 300,
    });
    expect(challenges.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: user.id, language: 'en' }),
    );
    expect(tokens.issue).not.toHaveBeenCalled();
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest's asymmetric matcher is intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          action: 'AUTH_2FA_CHALLENGE_CREATED',
          userId: user.id,
        }),
      }),
    );
  });

  it('issues OAuth tokens normally when 2FA is not enabled', async () => {
    factorFindUnique.mockResolvedValue({ enabled: false });

    const result = await service.completeOAuthLogin('az', user.id);

    expect(result.data).toMatchObject({
      // Jest's asymmetric matcher is intentionally typed as `any`.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      tokens: expect.objectContaining({ sessionId: 'session-id' }),
    });
    expect(tokens.issue).toHaveBeenCalledWith(transactionClient, user, 'az');
    expect(challenges.create).not.toHaveBeenCalled();
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest's asymmetric matcher is intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ action: 'AUTH_GOOGLE_LOGIN_SUCCESS' }),
      }),
    );
  });
});
