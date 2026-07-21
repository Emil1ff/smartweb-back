import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { Permissions } from '@/common/decorators/permissions.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { ListAuditLogsDto } from '@/modules/audit/dto/list-audit-logs.dto';
import { AuditService } from '@/modules/audit/services/audit.service';

@ApiTags('Audit')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Permissions('Audit.View')
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Query() query: ListAuditLogsDto,
  ) {
    return this.audit.list(lang, query);
  }
}
