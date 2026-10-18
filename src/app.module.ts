import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from '@/app.controller';
import { AppService } from '@/app.service';
import { appConfig } from '@/config/app.config';
import { databaseConfig } from '@/config/database.config';
import { jwtConfig } from '@/config/jwt.config';
import { PrismaModule } from '@/database/prisma.module';
import { AuditModule } from '@/modules/audit/audit.module';
import { AuthModule } from '@/modules/auth/auth.module';
import { PermissionsModule } from '@/modules/permissions/permissions.module';
import { RolesModule } from '@/modules/roles/roles.module';
import { UsersModule } from '@/modules/users/users.module';
import { WorkspacesModule } from '@/modules/workspaces/workspaces.module';
import { LiveModule } from '@/modules/live/live.module';
import { NotificationsModule } from '@/modules/notifications/notifications.module';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { BuilderModule } from '@/modules/builder/builder.module';
import { DataSchemaModule } from '@/modules/data-schema/data-schema.module';
import { PublishingModule } from '@/modules/publishing/publishing.module';
import { RecordsModule } from '@/modules/records/records.module';
import { ApplicationAccessModule } from '@/modules/application-access/application-access.module';
import { ApplicationSystemModule } from '@/modules/application-system/application-system.module';
import { APP_GUARD } from '@nestjs/core';
import { JwtAuthGuard } from '@/modules/auth/guards/jwt-auth.guard';
import { PermissionGuard } from '@/common/guards/permission.guard';
import { RoleGuard } from '@/common/guards/role.guard';
import { RootGuard } from '@/common/guards/root.guard';
import { validateEnvironment } from '@/config/validation/environment.validation';
import { authConfig } from '@/config/auth.config';
import { RequestContextMiddleware } from '@/common/middlewares/request-context.middleware';
import { RequestContextModule } from '@/common/request-context.module';
import { BullModule } from '@nestjs/bullmq';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { storageConfig } from '@/config/storage.config';
import { FilesModule } from '@/modules/files/files.module';
import { domainConfig } from '@/config/domain.config';
import { SystemModule } from '@/modules/system/system.module';
import { LandingModule } from '@/modules/landing/landing.module';
import { CapabilitiesModule } from '@/modules/capabilities/capabilities.module';
import { PlatformDashboardModule } from '@/modules/platform-dashboard/platform-dashboard.module';
import { DomainsModule } from '@/modules/domains/domains.module';
import { BillingModule } from '@/modules/billing/billing.module';
import { IntegrationsModule } from '@/modules/integrations/integrations.module';
import { AiBuilderModule } from '@/modules/ai-builder/ai-builder.module';
import { NotificationAutomationModule } from '@/modules/notification-automation/notification-automation.module';
import { PlatformMarketingModule } from '@/modules/platform-marketing/platform-marketing.module';
import { SmartCareModule } from '@/modules/smart-care/smart-care.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnvironment,
      load: [
        appConfig,
        authConfig,
        databaseConfig,
        jwtConfig,
        storageConfig,
        domainConfig,
      ],
    }),
    RequestContextModule,
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST ?? '127.0.0.1',
        port: Number(process.env.REDIS_PORT ?? 6379),
      },
    }),
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 120 }]),
    PrismaModule,
    AuthModule,
    UsersModule,
    RolesModule,
    PermissionsModule,
    AuditModule,
    WorkspacesModule,
    LiveModule,
    NotificationsModule,
    ApplicationsModule,
    BuilderModule,
    DataSchemaModule,
    PublishingModule,
    RecordsModule,
    ApplicationAccessModule,
    ApplicationSystemModule,
    FilesModule,
    SystemModule,
    LandingModule,
    CapabilitiesModule,
    PlatformDashboardModule,
    BillingModule,
    NotificationAutomationModule,
    IntegrationsModule,
    AiBuilderModule,
    DomainsModule,
    PlatformMarketingModule,
    SmartCareModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    RequestContextMiddleware,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RoleGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_GUARD, useClass: RootGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('{*path}');
  }
}
