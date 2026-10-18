import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtSignOptions } from '@nestjs/jwt';
import { AuthController } from '@/modules/auth/controllers/auth.controller';
import { AuthService } from '@/modules/auth/services/auth.service';
import { BullModule } from '@nestjs/bullmq';
import { EmailVerificationService } from '@/modules/auth/services/verification/email-verification.service';
import {
  AUTH_MAIL_DEFAULT_JOB_OPTIONS,
  AUTH_MAIL_QUEUE,
} from '@/modules/auth/queues/auth-mail.types';
import { AuthMailProcessor } from '@/modules/auth/queues/processors/auth-mail.processor';
import { MailDeliveryService } from '@/modules/auth/mail/mail-delivery.service';
import { PasswordService } from '@/modules/auth/services/password/password.service';
import { GoogleOAuthService } from '@/modules/auth/services/oauth/google-oauth.service';
import { TwoFactorChallengeService } from '@/modules/auth/services/two-factor/two-factor-challenge.service';
import { TwoFactorService } from '@/modules/auth/services/two-factor/two-factor.service';
import { QrLoginService } from '@/modules/auth/services/qr-login/qr-login.service';
import { AuthProfileService } from '@/modules/auth/services/auth-profile.service';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';
import { PasswordController } from '@/modules/auth/controllers/password.controller';
import { VerificationController } from '@/modules/auth/controllers/verification.controller';
import { TwoFactorController } from '@/modules/auth/controllers/two-factor.controller';
import { QrLoginController } from '@/modules/auth/controllers/qr-login.controller';
import { OAuthController } from '@/modules/auth/controllers/oauth.controller';
import { SessionController } from '@/modules/auth/controllers/session.controller';
import { SessionService } from '@/modules/auth/services/sessions/session.service';
import { TokenService } from '@/modules/auth/services/tokens/token.service';
import { RefreshTokenService } from '@/modules/auth/services/tokens/refresh-token.service';
import { TokenRevocationService } from '@/modules/auth/services/tokens/token-revocation.service';
import { UserRegistrationService } from '@/modules/auth/services/user-registration.service';
import { AuthMailProducer } from '@/modules/auth/queues/producers/auth-mail.producer';
import { IntegrationsModule } from '@/modules/integrations/integrations.module';

@Module({
  imports: [
    ConfigModule,
    IntegrationsModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>(
          'jwt.accessSecret',
          'smart-back-access-secret',
        ),
        signOptions: {
          expiresIn: configService.get<string>(
            'jwt.accessExpiresIn',
            '15m',
          ) as JwtSignOptions['expiresIn'],
        },
      }),
    }),
    BullModule.registerQueue({
      name: AUTH_MAIL_QUEUE,
      defaultJobOptions: AUTH_MAIL_DEFAULT_JOB_OPTIONS,
    }),
  ],
  controllers: [
    AuthController,
    PasswordController,
    VerificationController,
    TwoFactorController,
    QrLoginController,
    OAuthController,
    SessionController,
  ],
  providers: [
    AuthService,
    EmailVerificationService,
    AuthMailProcessor,
    MailDeliveryService,
    PasswordService,
    GoogleOAuthService,
    TwoFactorChallengeService,
    TwoFactorService,
    QrLoginService,
    AuthProfileService,
    AuthOutboxService,
    SessionService,
    TokenService,
    RefreshTokenService,
    TokenRevocationService,
    UserRegistrationService,
    AuthMailProducer,
  ],
  exports: [
    AuthService,
    JwtModule,
    TokenService,
    AuthOutboxService,
    UserRegistrationService,
    AuthMailProducer,
    MailDeliveryService,
  ],
})
export class AuthModule {}
