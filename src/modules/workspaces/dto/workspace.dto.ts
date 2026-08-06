import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  Max,
  IsUUID,
} from 'class-validator';
import {
  ApplicationPanelMode,
  WorkspaceMemberRole,
  WorkspaceType,
} from '@prisma/client';

export enum WorkspaceCreateConflictResolution {
  RESTORE = 'RESTORE',
  CREATE_NEW = 'CREATE_NEW',
}

export class ListWorkspacesDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeDeleted = false;

  @ApiPropertyOptional({
    default: false,
    description:
      'When true, return only soft-deleted workspaces (overrides includeDeleted).',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  deletedOnly = false;
}

export class CreateWorkspaceDto {
  @ApiProperty({ example: 'Acme Studio' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'acme-studio' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(80)
  slug?: string;

  @ApiPropertyOptional({ enum: WorkspaceType, default: WorkspaceType.PERSONAL })
  @IsOptional()
  @IsEnum(WorkspaceType)
  type: WorkspaceType = WorkspaceType.PERSONAL;

  @ApiPropertyOptional({
    enum: ApplicationPanelMode,
    default: ApplicationPanelMode.SINGLE,
    description:
      'Immutable dashboard topology shared by applications in this workspace.',
  })
  @IsOptional()
  @IsEnum(ApplicationPanelMode)
  panelMode: ApplicationPanelMode = ApplicationPanelMode.SINGLE;

  @ApiPropertyOptional({
    enum: WorkspaceCreateConflictResolution,
    description:
      'Required only after an owned deleted workspace with the same name is reported.',
  })
  @IsOptional()
  @IsEnum(WorkspaceCreateConflictResolution)
  conflictResolution?: WorkspaceCreateConflictResolution;
}

export class UpdateWorkspaceDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class CreateWorkspaceInvitationDto {
  @ApiProperty({ example: 'member@example.com' })
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @ApiPropertyOptional({
    enum: [WorkspaceMemberRole.ADMIN, WorkspaceMemberRole.MEMBER],
    default: WorkspaceMemberRole.MEMBER,
  })
  @IsOptional()
  @IsIn([WorkspaceMemberRole.ADMIN, WorkspaceMemberRole.MEMBER])
  role: WorkspaceMemberRole = WorkspaceMemberRole.MEMBER;

  @ApiPropertyOptional({ default: 72, minimum: 1, maximum: 168 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(168)
  expiresInHours = 72;
}

export class AcceptWorkspaceInvitationDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  token!: string;
}

export class UpdateWorkspaceMemberDto {
  @ApiProperty({
    enum: [WorkspaceMemberRole.ADMIN, WorkspaceMemberRole.MEMBER],
  })
  @IsIn([WorkspaceMemberRole.ADMIN, WorkspaceMemberRole.MEMBER])
  role!: WorkspaceMemberRole;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class RemoveWorkspaceMemberDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class TransferWorkspaceOwnershipDto {
  @ApiProperty()
  @IsUUID('4')
  targetMembershipId!: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  targetVersion!: number;
}
