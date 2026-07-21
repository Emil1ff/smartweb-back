import { IsOptional, IsString, IsUUID } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RefreshTokenDto {
  @ApiProperty({ example: 'refresh_token_value' })
  @IsString()
  refreshToken!: string;

  @ApiPropertyOptional({ example: 'session_uuid' })
  @IsOptional()
  @IsUUID()
  sessionId?: string;
}
