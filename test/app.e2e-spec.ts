import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '@/app.module';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { AUTH_MAIL_QUEUE } from '@/modules/auth/queues/auth-mail.types';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/en (GET)', () => {
    return request(app.getHttpServer())
      .get('/en')
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          success: true,
          language: 'en',
          service: 'smart-back',
          domain: 'Identity & IAM',
          message: 'IAM foundation is ready.',
        });
      });
  });

  afterAll(async () => {
    await app.get<Queue>(getQueueToken(AUTH_MAIL_QUEUE)).close();
    await app.close();
  });
});
