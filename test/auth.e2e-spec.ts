/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import request from 'supertest';
import { authenticator } from 'otplib';
import { AppModule } from '@/app.module';
import { HttpExceptionFilter } from '@/common/filters/http-exception.filter';
import { PrismaService } from '@/database/prisma.service';
import { AUTH_MAIL_QUEUE } from '@/modules/auth/queues/auth-mail.types';
import { AuthMailProcessor } from '@/modules/auth/queues/processors/auth-mail.processor';
import type { Queue } from 'bullmq';

describe('Auth API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let mailQueue: Queue;
  const createdUserIds: string[] = [];
  const suffix = `${Date.now()}${Math.floor(Math.random() * 10000)}`;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AuthMailProcessor)
      .useValue({})
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    prisma = app.get(PrismaService);
    mailQueue = app.get<Queue>(getQueueToken(AUTH_MAIL_QUEUE));
  });

  afterAll(async () => {
    if (createdUserIds.length) {
      for (const userId of createdUserIds) {
        await prisma.outboxEvent.deleteMany({
          where: {
            OR: [
              { aggregateId: userId },
              { payload: { path: ['userId'], equals: userId } },
            ],
          },
        });
      }
      await prisma.auditLog.deleteMany({
        where: {
          OR: [
            { userId: { in: createdUserIds } },
            { resourceId: { in: createdUserIds } },
          ],
        },
      });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await mailQueue.drain(true);
    await mailQueue.close();
    await app.close();
  });

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function register(label: string) {
    const email = `${label}.${suffix}@example.test`;
    const password = 'Temporary12345!';
    const response = await request(app.getHttpServer())
      .post('/api/en/auth/register')
      .send({ username: `${label}${suffix}`, email, password })
      .expect(201);
    createdUserIds.push(response.body.data.user.id as string);
    return {
      email,
      password,
      userId: response.body.data.user.id as string,
      tokens: response.body.data.tokens as {
        accessToken: string;
        refreshToken: string;
      },
    };
  }

  function login(identifier: string, password: string) {
    return request(app.getHttpServer())
      .post('/api/en/auth/login')
      .send({ identifier, password });
  }

  it('covers credentials, profile, verification, password, refresh, logout and audit endpoints', async () => {
    const user = await register('authflow');
    await request(app.getHttpServer())
      .get('/api/en/auth/me')
      .set(auth(user.tokens.accessToken))
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/en/auth/audit?limit=10')
      .set(auth(user.tokens.accessToken))
      .expect(200);
    await login(user.email, 'wrong-password').expect(401);

    const loggedIn = await login(user.email, user.password).expect(200);
    const refreshed = await request(app.getHttpServer())
      .post('/api/en/auth/refresh')
      .send({ refreshToken: loggedIn.body.data.tokens.refreshToken })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/en/auth/verify-email/request')
      .send({ email: user.email })
      .expect(202);
    await request(app.getHttpServer())
      .post('/api/en/auth/verify-email/request')
      .send({ email: `missing.${suffix}@example.test` })
      .expect(202);
    const verifyJob = (
      await mailQueue.getJobs([
        'waiting',
        'delayed',
        'active',
        'completed',
        'failed',
      ])
    ).find((job) => job.name === 'verify-email');
    expect(verifyJob).toBeDefined();
    const verifyToken = new URL(
      String(verifyJob?.data.verificationUrl),
    ).searchParams.get('token');
    await request(app.getHttpServer())
      .post('/api/en/auth/verify-email/confirm')
      .send({ token: verifyToken })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/en/auth/verify-email/confirm')
      .send({ token: verifyToken })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/en/auth/forgot-password')
      .send({ email: user.email })
      .expect(202);
    await request(app.getHttpServer())
      .post('/api/en/auth/forgot-password')
      .send({ email: `missing.${suffix}@example.test` })
      .expect(202);
    const resetJob = (
      await mailQueue.getJobs([
        'waiting',
        'delayed',
        'active',
        'completed',
        'failed',
      ])
    ).find((job) => job.name === 'reset-password');
    const resetToken = new URL(
      String(resetJob?.data.resetUrl),
    ).searchParams.get('token');
    await request(app.getHttpServer())
      .post('/api/en/auth/reset-password')
      .send({ token: resetToken, newPassword: 'ResetPassword12345!' })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/en/auth/reset-password')
      .send({ token: resetToken, newPassword: 'AnotherPassword12345!' })
      .expect(400);

    const afterReset = await login(user.email, 'ResetPassword12345!').expect(
      200,
    );
    await request(app.getHttpServer())
      .post('/api/en/auth/change-password')
      .set(auth(afterReset.body.data.tokens.accessToken))
      .send({
        currentPassword: 'ResetPassword12345!',
        newPassword: 'ChangedPassword12345!',
      })
      .expect(200);
    const afterChange = await login(user.email, 'ChangedPassword12345!').expect(
      200,
    );
    await request(app.getHttpServer())
      .post('/api/en/auth/logout')
      .set(auth(afterChange.body.data.tokens.accessToken))
      .send({})
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/en/auth/refresh')
      .send({ refreshToken: refreshed.body.data.tokens.refreshToken })
      .expect(401);

    const events = await prisma.outboxEvent.findMany({
      where: {
        OR: [
          { aggregateId: user.userId },
          { payload: { path: ['userId'], equals: user.userId } },
        ],
      },
      select: { eventType: true },
    });
    expect(events.map((event) => event.eventType)).toEqual(
      expect.arrayContaining([
        'iam.auth.registered.v1',
        'iam.auth.login_succeeded.v1',
        'iam.auth.email_verified.v1',
        'iam.auth.password_reset_completed.v1',
        'iam.auth.password_changed.v1',
        'iam.auth.logged_out.v1',
      ]),
    );
  });

  it('allows only one parallel QR approval and one exchange', async () => {
    const mobile = await register('qrmobile');
    const created = await request(app.getHttpServer())
      .post('/api/en/auth/qr/sessions')
      .send({})
      .expect(201);
    const token = new URL(created.body.data.qrPayload).searchParams.get(
      'token',
    );
    const challengeId = created.body.data.challengeId as string;
    const browserSecret = created.body.data.browserSecret as string;
    await request(app.getHttpServer())
      .get(`/api/en/auth/qr/sessions/${challengeId}/status`)
      .set('x-qr-browser-secret', browserSecret)
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/en/auth/qr/scan')
      .set(auth(mobile.tokens.accessToken))
      .send({ challengeToken: token })
      .expect(200);

    const approvals = await Promise.all(
      [1, 2].map(() =>
        request(app.getHttpServer())
          .post('/api/en/auth/qr/approve')
          .set(auth(mobile.tokens.accessToken))
          .send({ challengeToken: token }),
      ),
    );
    expect(
      approvals.filter((response) => response.status === 200),
    ).toHaveLength(1);
    const exchanges = await Promise.all(
      [1, 2].map(() =>
        request(app.getHttpServer())
          .post('/api/en/auth/qr/exchange')
          .send({ challengeId, browserSecret }),
      ),
    );
    expect(
      exchanges.filter((response) => response.status === 200),
    ).toHaveLength(1);

    const denied = await request(app.getHttpServer())
      .post('/api/en/auth/qr/sessions')
      .send({})
      .expect(201);
    const deniedToken = new URL(denied.body.data.qrPayload).searchParams.get(
      'token',
    );
    await request(app.getHttpServer())
      .post('/api/en/auth/qr/scan')
      .set(auth(mobile.tokens.accessToken))
      .send({ challengeToken: deniedToken })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/en/auth/qr/deny')
      .set(auth(mobile.tokens.accessToken))
      .send({ challengeToken: deniedToken })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/en/auth/qr/exchange')
      .send({
        challengeId: denied.body.data.challengeId,
        browserSecret: denied.body.data.browserSecret,
      })
      .expect(409);
  });

  it('allows only one parallel 2FA challenge completion and supports recovery lifecycle', async () => {
    const user = await register('twofactor');
    const setup = await request(app.getHttpServer())
      .post('/api/en/auth/2fa/setup')
      .set(auth(user.tokens.accessToken))
      .send({})
      .expect(200);
    const secret = setup.body.data.secret as string;
    const enable = await request(app.getHttpServer())
      .post('/api/en/auth/2fa/enable')
      .set(auth(user.tokens.accessToken))
      .send({ code: authenticator.generate(secret) })
      .expect(200);
    expect(enable.body.data.recoveryCodes).toHaveLength(10);

    const challenge = await login(user.email, user.password).expect(200);
    expect(challenge.body.data.requiresTwoFactor).toBe(true);
    const challengeToken = challenge.body.data.challengeToken as string;
    const verifications = await Promise.all(
      [1, 2].map(() =>
        request(app.getHttpServer())
          .post('/api/en/auth/2fa/login-verify')
          .send({ challengeToken, code: authenticator.generate(secret) }),
      ),
    );
    expect(
      verifications.filter((response) => response.status === 200),
    ).toHaveLength(1);
    const successful = verifications.find(
      (response) => response.status === 200,
    )!;
    const accessToken = successful.body.data.tokens.accessToken as string;

    const factor = await prisma.twoFactorSecret.findUniqueOrThrow({
      where: { userId: user.userId },
      include: { recoveryCodes: { where: { used: false } } },
    });
    expect(factor.lastUsedAt).not.toBeNull();
    await prisma.twoFactorSecret.update({
      where: { id: factor.id },
      data: { lastUsedAt: new Date(0) },
    });
    const regenerated = await request(app.getHttpServer())
      .post('/api/en/auth/2fa/recovery-codes/regenerate')
      .set(auth(accessToken))
      .send({ password: user.password, code: authenticator.generate(secret) })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/en/auth/2fa/disable')
      .set(auth(accessToken))
      .send({
        password: user.password,
        code: regenerated.body.data.recoveryCodes[0],
      })
      .expect(200);
  });

  it('returns a controlled error when Google OAuth is not configured', async () => {
    await request(app.getHttpServer()).get('/api/en/auth/google').expect(503);
    await request(app.getHttpServer())
      .get(
        '/api/en/auth/google/callback?error=access_denied&error_description=cancelled&iss=https%3A%2F%2Faccounts.google.com&scope=openid%20email%20profile&authuser=0&prompt=consent',
      )
      .expect(503);
  });
});
