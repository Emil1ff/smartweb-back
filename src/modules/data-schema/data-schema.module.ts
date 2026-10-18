import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { DataSchemaController } from '@/modules/data-schema/controllers/data-schema.controller';
import { FieldsService } from '@/modules/data-schema/services/fields.service';
import { ModelsService } from '@/modules/data-schema/services/models.service';
import { RelationsService } from '@/modules/data-schema/services/relations.service';
import { SchemaSupportService } from '@/modules/data-schema/services/schema-support.service';
import { SchemaImpactService } from '@/modules/data-schema/services/schema-impact.service';
import { PostgresqlDdlRendererService } from '@/modules/data-schema/services/postgresql-ddl-renderer.service';
import { SchemaSqlExportService } from '@/modules/data-schema/services/schema-sql-export.service';
import { RecordValueService } from '@/modules/data-schema/services/record-value.service';
import { SchemaChangePlansService } from '@/modules/data-schema/services/schema-change-plans.service';

@Module({
  imports: [ApplicationsModule],
  controllers: [DataSchemaController],
  providers: [
    SchemaSupportService,
    ModelsService,
    FieldsService,
    RelationsService,
    SchemaImpactService,
    PostgresqlDdlRendererService,
    SchemaSqlExportService,
    RecordValueService,
    SchemaChangePlansService,
  ],
  exports: [RecordValueService, SchemaChangePlansService],
})
export class DataSchemaModule {}
