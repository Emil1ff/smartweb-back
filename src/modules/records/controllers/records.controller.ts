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
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  AggregateRecordsDto,
  CreateRecordDto,
  QueryRecordPrincipalsDto,
  QueryRecordsDto,
  UpdateRecordDto,
  DeleteRecordDto,
} from '@/modules/records/dto/record.dto';
import { RecordQueryService } from '@/modules/records/services/record-query.service';
import { RecordsService } from '@/modules/records/services/records.service';

@ApiTags('Dynamic record engine')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/data/:modelKey')
export class RecordsController {
  constructor(
    private readonly records: RecordsService,
    private readonly query: RecordQueryService,
  ) {}

  @Get()
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelKey') modelKey: string,
  ) {
    return this.query.query(
      lang,
      actor,
      applicationId,
      modelKey,
      new QueryRecordsDto(),
    );
  }

  @Post('query')
  @HttpCode(200)
  search(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelKey') modelKey: string,
    @Body() dto: QueryRecordsDto,
  ) {
    return this.query.query(lang, actor, applicationId, modelKey, dto);
  }

  @Post('aggregate')
  @HttpCode(200)
  aggregate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelKey') modelKey: string,
    @Body() dto: AggregateRecordsDto,
  ) {
    return this.query.aggregate(lang, actor, applicationId, modelKey, dto);
  }

  @Get('principals')
  principals(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelKey') modelKey: string,
    @Query() dto: QueryRecordPrincipalsDto,
  ) {
    return this.records.principals(
      lang,
      actor,
      applicationId,
      modelKey,
      dto.action,
    );
  }

  @Post()
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelKey') modelKey: string,
    @Body() dto: CreateRecordDto,
  ) {
    return this.records.create(lang, actor, applicationId, modelKey, dto);
  }

  @Get(':recordId')
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelKey') modelKey: string,
    @Param('recordId', ParseUUIDPipe) recordId: string,
  ) {
    return this.records.get(lang, actor, applicationId, modelKey, recordId);
  }

  @Get(':recordId/relations/:relationKey')
  related(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelKey') modelKey: string,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Param('relationKey') relationKey: string,
  ) {
    return this.records.related(
      lang,
      actor,
      applicationId,
      modelKey,
      recordId,
      relationKey,
    );
  }

  @Patch(':recordId')
  @HttpCode(200)
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelKey') modelKey: string,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Body() dto: UpdateRecordDto,
  ) {
    return this.records.update(
      lang,
      actor,
      applicationId,
      modelKey,
      recordId,
      dto,
    );
  }

  @Delete(':recordId')
  @HttpCode(200)
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('modelKey') modelKey: string,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Body() dto: DeleteRecordDto,
  ) {
    return this.records.remove(
      lang,
      actor,
      applicationId,
      modelKey,
      recordId,
      dto.expectedVersion,
    );
  }
}
