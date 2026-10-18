import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateFieldDto,
  CreateModelDto,
  CreateRelationDto,
  ConfirmSchemaDeletionDto,
  UpdateFieldDto,
  UpdateModelDto,
  UpdateRelationDto,
  BackfillSchemaChangePlanDto,
  ExpectedSchemaChangePlanVersionDto,
  ProposeFieldChangeDto,
  QuerySchemaChangePlansDto,
} from '@/modules/data-schema/dto/data-schema.dto';
import { SchemaSqlExportDto } from '@/modules/data-schema/dto/schema-sql-export.dto';
import { FieldsService } from '@/modules/data-schema/services/fields.service';
import { ModelsService } from '@/modules/data-schema/services/models.service';
import { RelationsService } from '@/modules/data-schema/services/relations.service';
import { SchemaImpactService } from '@/modules/data-schema/services/schema-impact.service';
import { SchemaSqlExportService } from '@/modules/data-schema/services/schema-sql-export.service';
import { SchemaChangePlansService } from '@/modules/data-schema/services/schema-change-plans.service';

@ApiTags('Dashboard builder / Data schema')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId')
export class DataSchemaController {
  constructor(
    private readonly models: ModelsService,
    private readonly fields: FieldsService,
    private readonly relations: RelationsService,
    private readonly impact: SchemaImpactService,
    private readonly sqlExport: SchemaSqlExportService,
    private readonly schemaChanges: SchemaChangePlansService,
  ) {}

  @Get('schema-change-plans')
  listSchemaChangePlans(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() query: QuerySchemaChangePlansDto,
  ) {
    return this.schemaChanges.list(lang, actor, applicationId, query.modelId);
  }

  @Get('schema-change-plans/:planId')
  getSchemaChangePlan(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('planId', ParseUUIDPipe) planId: string,
  ) {
    return this.schemaChanges.get(lang, actor, applicationId, planId);
  }

  @Post('models/:modelId/fields/:fieldId/change-plans')
  proposeSchemaChange(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelId', ParseUUIDPipe) modelId: string,
    @Param('fieldId', ParseUUIDPipe) fieldId: string,
    @Body() dto: ProposeFieldChangeDto,
  ) {
    return this.schemaChanges.propose(
      lang,
      actor,
      applicationId,
      modelId,
      fieldId,
      dto,
    );
  }

  @Post('schema-change-plans/:planId/validate')
  @HttpCode(200)
  validateSchemaChange(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: ExpectedSchemaChangePlanVersionDto,
  ) {
    return this.schemaChanges.validate(lang, actor, applicationId, planId, dto);
  }

  @Post('schema-change-plans/:planId/backfill')
  @HttpCode(200)
  backfillSchemaChange(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: BackfillSchemaChangePlanDto,
  ) {
    return this.schemaChanges.backfill(lang, actor, applicationId, planId, dto);
  }

  @Post('schema-change-plans/:planId/retry')
  @HttpCode(200)
  retrySchemaChange(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: ExpectedSchemaChangePlanVersionDto,
  ) {
    return this.schemaChanges.retry(lang, actor, applicationId, planId, dto);
  }

  @Post('schema-change-plans/:planId/rollback')
  @HttpCode(200)
  rollbackSchemaChange(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: ExpectedSchemaChangePlanVersionDto,
  ) {
    return this.schemaChanges.rollback(lang, actor, applicationId, planId, dto);
  }

  @Post('schema/sql-export')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Generate normalized PostgreSQL DDL for the application schema or one relation',
  })
  exportSql(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: SchemaSqlExportDto,
  ) {
    return this.sqlExport.export(lang, actor, applicationId, dto);
  }

  @Get('models')
  listModels(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.models.list(lang, actor, applicationId);
  }

  @Post('models')
  createModel(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: CreateModelDto,
  ) {
    return this.models.create(lang, actor, applicationId, dto);
  }

  @Get('models/:modelId')
  getModel(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelId', ParseUUIDPipe) modelId: string,
  ) {
    return this.models.get(lang, actor, applicationId, modelId);
  }

  @Patch('models/:modelId')
  @HttpCode(200)
  updateModel(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelId', ParseUUIDPipe) modelId: string,
    @Body() dto: UpdateModelDto,
  ) {
    return this.models.update(lang, actor, applicationId, modelId, dto);
  }

  @Delete('models/:modelId')
  @HttpCode(200)
  removeModel(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelId', ParseUUIDPipe) modelId: string,
    @Body() dto: ConfirmSchemaDeletionDto,
  ) {
    return this.models.remove(lang, actor, applicationId, modelId, dto);
  }

  @Post('models/:modelId/deletion-impact')
  @HttpCode(200)
  previewModelDeletion(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelId', ParseUUIDPipe) modelId: string,
  ) {
    return this.impact.previewModel(lang, actor, applicationId, modelId);
  }

  @Post('models/:modelId/fields')
  createField(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelId', ParseUUIDPipe) modelId: string,
    @Body() dto: CreateFieldDto,
  ) {
    return this.fields.create(lang, actor, applicationId, modelId, dto);
  }

  @Patch('models/:modelId/fields/:fieldId')
  @HttpCode(200)
  updateField(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelId', ParseUUIDPipe) modelId: string,
    @Param('fieldId', ParseUUIDPipe) fieldId: string,
    @Body() dto: UpdateFieldDto,
  ) {
    return this.fields.update(
      lang,
      actor,
      applicationId,
      modelId,
      fieldId,
      dto,
    );
  }

  @Delete('models/:modelId/fields/:fieldId')
  @HttpCode(200)
  removeField(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelId', ParseUUIDPipe) modelId: string,
    @Param('fieldId', ParseUUIDPipe) fieldId: string,
    @Body() dto: ConfirmSchemaDeletionDto,
  ) {
    return this.fields.remove(
      lang,
      actor,
      applicationId,
      modelId,
      fieldId,
      dto,
    );
  }

  @Post('models/:modelId/fields/:fieldId/deletion-impact')
  @HttpCode(200)
  previewFieldDeletion(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelId', ParseUUIDPipe) modelId: string,
    @Param('fieldId', ParseUUIDPipe) fieldId: string,
  ) {
    return this.impact.previewField(
      lang,
      actor,
      applicationId,
      modelId,
      fieldId,
    );
  }

  @Get('relations')
  listRelations(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.relations.list(lang, actor, applicationId);
  }

  @Post('relations')
  createRelation(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: CreateRelationDto,
  ) {
    return this.relations.create(lang, actor, applicationId, dto);
  }

  @Patch('relations/:relationId')
  @HttpCode(200)
  updateRelation(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('relationId', ParseUUIDPipe) relationId: string,
    @Body() dto: UpdateRelationDto,
  ) {
    return this.relations.update(lang, actor, applicationId, relationId, dto);
  }

  @Delete('relations/:relationId')
  @HttpCode(200)
  removeRelation(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('relationId', ParseUUIDPipe) relationId: string,
    @Body() dto: ConfirmSchemaDeletionDto,
  ) {
    return this.relations.remove(lang, actor, applicationId, relationId, dto);
  }

  @Post('relations/:relationId/deletion-impact')
  @HttpCode(200)
  previewRelationDeletion(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('relationId', ParseUUIDPipe) relationId: string,
  ) {
    return this.impact.previewRelation(lang, actor, applicationId, relationId);
  }
}
