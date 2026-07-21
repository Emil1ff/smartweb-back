import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class ConfirmEmailVerificationDto {
  @ApiProperty({ example: 'raw_verification_token_from_email' })
  @IsString()
  @MinLength(32)
  token!: string;
}
