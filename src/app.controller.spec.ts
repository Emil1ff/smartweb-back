import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from '@/app.controller';
import { AppService } from '@/app.service';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return the IAM status payload', () => {
      expect(appController.getStatus('en')).toEqual({
        success: true,
        language: 'en',
        service: 'smart-back',
        domain: 'Identity & IAM',
        message: 'IAM foundation is ready.',
        data: undefined,
      });
    });
  });
});
