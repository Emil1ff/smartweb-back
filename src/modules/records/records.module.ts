import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { ApplicationAccessModule } from '@/modules/application-access/application-access.module';
import { RecordsController } from '@/modules/records/controllers/records.controller';
import { RecordAccessService } from '@/modules/records/services/record-access.service';
import { RecordQueryService } from '@/modules/records/services/record-query.service';
import { RecordRelationService } from '@/modules/records/services/record-relation.service';
import { RecordSchemaService } from '@/modules/records/services/record-schema.service';
import { RecordsService } from '@/modules/records/services/records.service';
import { FilesModule } from '@/modules/files/files.module';
import { RecordPrincipalService } from '@/modules/records/services/record-principal.service';
import { DataSchemaModule } from '@/modules/data-schema/data-schema.module';

@Module({
  imports: [
    ApplicationsModule,
    ApplicationAccessModule,
    FilesModule,
    DataSchemaModule,
  ],
  controllers: [RecordsController],
  providers: [
    RecordSchemaService,
    RecordAccessService,
    RecordPrincipalService,
    RecordRelationService,
    RecordQueryService,
    RecordsService,
  ],
  exports: [RecordQueryService, RecordsService],
})
export class RecordsModule {}
