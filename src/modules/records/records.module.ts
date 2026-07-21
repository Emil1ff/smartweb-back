import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { RecordsController } from '@/modules/records/controllers/records.controller';
import { RecordAccessService } from '@/modules/records/services/record-access.service';
import { RecordQueryService } from '@/modules/records/services/record-query.service';
import { RecordRelationService } from '@/modules/records/services/record-relation.service';
import { RecordSchemaService } from '@/modules/records/services/record-schema.service';
import { RecordsService } from '@/modules/records/services/records.service';

@Module({
  imports: [ApplicationsModule],
  controllers: [RecordsController],
  providers: [
    RecordSchemaService,
    RecordAccessService,
    RecordRelationService,
    RecordQueryService,
    RecordsService,
  ],
})
export class RecordsModule {}
