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
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateWorkspaceDto,
  CreateWorkspaceInvitationDto,
  ListWorkspacesDto,
  RemoveWorkspaceMemberDto,
  TransferWorkspaceOwnershipDto,
  UpdateWorkspaceDto,
  UpdateWorkspaceMemberDto,
} from '@/modules/workspaces/dto/workspace.dto';
import { WorkspaceMembersService } from '@/modules/workspaces/services/workspace-members.service';
import { WorkspacesService } from '@/modules/workspaces/services/workspaces.service';

@ApiTags('Workspaces')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/workspaces')
export class WorkspacesController {
  constructor(
    private readonly workspaces: WorkspacesService,
    private readonly members: WorkspaceMembersService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List accessible workspaces' })
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListWorkspacesDto,
  ) {
    return this.workspaces.list(lang, actor, query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a workspace with owner membership' })
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateWorkspaceDto,
  ) {
    return this.workspaces.create(lang, actor, dto);
  }

  @Get(':id')
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.workspaces.get(lang, actor, id);
  }

  @Patch(':id')
  @HttpCode(200)
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWorkspaceDto,
  ) {
    return this.workspaces.update(lang, actor, id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.workspaces.remove(lang, actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  restore(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.workspaces.restore(lang, actor, id);
  }

  @Get(':id/members')
  listMembers(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.members.list(lang, actor, id);
  }

  @Patch(':id/members/:membershipId')
  @HttpCode(200)
  updateMember(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
    @Body() dto: UpdateWorkspaceMemberDto,
  ) {
    return this.members.update(lang, actor, id, membershipId, dto);
  }

  @Delete(':id/members/:membershipId')
  @HttpCode(200)
  removeMember(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
    @Body() dto: RemoveWorkspaceMemberDto,
  ) {
    return this.members.remove(lang, actor, id, membershipId, dto);
  }

  @Get(':id/invitations')
  listInvitations(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.members.invitations(lang, actor, id);
  }

  @Post(':id/invitations')
  invite(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateWorkspaceInvitationDto,
  ) {
    return this.members.invite(lang, actor, id, dto);
  }

  @Delete(':id/invitations/:invitationId')
  @HttpCode(200)
  revokeInvitation(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
  ) {
    return this.members.revoke(lang, actor, id, invitationId);
  }

  @Post(':id/transfer-ownership')
  @HttpCode(200)
  transferOwnership(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransferWorkspaceOwnershipDto,
  ) {
    return this.members.transfer(lang, actor, id, dto);
  }
}
