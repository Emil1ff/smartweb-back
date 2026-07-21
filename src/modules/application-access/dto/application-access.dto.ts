import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ApplicationMembershipStatus } from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateApplicationInvitationDto {
  @ApiProperty({ example: 'member@example.com' })
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @ApiPropertyOptional({ default: 72, minimum: 1, maximum: 168 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(168)
  expiresInHours = 72;
}

export class AcceptApplicationInvitationDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  token!: string;
}

export class UpdateApplicationMemberDto {
  @ApiProperty({ enum: ApplicationMembershipStatus })
  @IsEnum(ApplicationMembershipStatus)
  status!: ApplicationMembershipStatus;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}
