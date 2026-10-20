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
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateApplicationDomainDto,
  DomainVersionDto,
  UpdateApplicationDomainDto,
  VerifyApplicationDomainDto,
} from '@/modules/domains/dto/application-domain.dto';
import { ApplicationDomainsService } from '@/modules/domains/services/application-domains.service';

@ApiTags('Application domains')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/domains')
export class ApplicationDomainsController {
  constructor(private readonly domains: ApplicationDomainsService) {}

  @Get()
  @ApiOperation({ summary: 'List platform and custom domains' })
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.domains.list(lang, actor, applicationId);
  }

  @Post()
  @ApiOperation({
    summary: 'Claim a custom domain and receive DNS instructions',
  })
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: CreateApplicationDomainDto,
  ) {
    return this.domains.create(lang, actor, applicationId, dto);
  }

  @Post(':domainId/challenge')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate a custom-domain verification challenge' })
  rotateChallenge(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('domainId', ParseUUIDPipe) domainId: string,
    @Body() dto: VerifyApplicationDomainDto,
  ) {
    return this.domains.rotateChallenge(
      lang,
      actor,
      applicationId,
      domainId,
      dto,
    );
  }

  @Post(':domainId/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Verify DNS ownership and activate routing' })
  verify(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('domainId', ParseUUIDPipe) domainId: string,
    @Body() dto: VerifyApplicationDomainDto,
  ) {
    return this.domains.verify(lang, actor, applicationId, domainId, dto);
  }

  @Patch(':domainId')
  @HttpCode(200)
  @ApiOperation({ summary: 'Set primary-domain and redirect preferences' })
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('domainId', ParseUUIDPipe) domainId: string,
    @Body() dto: UpdateApplicationDomainDto,
  ) {
    return this.domains.update(lang, actor, applicationId, domainId, dto);
  }

  @Delete(':domainId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Remove a custom domain and restore a safe primary',
  })
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('domainId', ParseUUIDPipe) domainId: string,
    @Body() dto: DomainVersionDto,
  ) {
    return this.domains.remove(lang, actor, applicationId, domainId, dto);
  }
}
