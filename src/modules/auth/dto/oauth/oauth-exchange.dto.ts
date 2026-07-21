import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class OAuthExchangeDto {
  @ApiProperty({ description: 'Single-use OAuth handoff ticket' })
  @IsString()
  @MinLength(32)
  ticket!: string;
}
