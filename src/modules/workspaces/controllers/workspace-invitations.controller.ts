import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { AcceptWorkspaceInvitationDto } from '@/modules/workspaces/dto/workspace.dto';
import { WorkspaceMembersService } from '@/modules/workspaces/services/workspace-members.service';

@ApiTags('Workspace invitations')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/workspace-invitations')
export class WorkspaceInvitationsController {
  constructor(private readonly members: WorkspaceMembersService) {}

  @Post('accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept a workspace invitation' })
  accept(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: AcceptWorkspaceInvitationDto,
  ) {
    return this.members.accept(lang, actor, dto.token);
  }
}
