import { Module } from '@nestjs/common';
import { ApplicationAccessModule } from '@/modules/application-access/application-access.module';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { BillingModule } from '@/modules/billing/billing.module';
import { FileAssetsController } from '@/modules/files/controllers/file-assets.controller';
import { FileAccessTokenService } from '@/modules/files/services/file-access-token.service';
import { FileAssetReferenceService } from '@/modules/files/services/file-asset-reference.service';
import { FileAssetsService } from '@/modules/files/services/file-assets.service';
import { FileSecurityService } from '@/modules/files/services/file-security.service';
import { LocalObjectStorageService } from '@/modules/files/services/local-object-storage.service';

@Module({
  imports: [ApplicationsModule, ApplicationAccessModule, BillingModule],
  controllers: [FileAssetsController],
  providers: [
    FileAssetsService,
    FileAssetReferenceService,
    FileAccessTokenService,
    FileSecurityService,
    LocalObjectStorageService,
  ],
  exports: [FileAssetReferenceService],
})
export class FilesModule {}
