import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class TwoFactorLoginDto {
  @ApiProperty()
  @IsString()
  @MinLength(32)
  challengeToken!: string;

  @ApiProperty({ example: '123456 or recovery-code' })
  @IsString()
  @MinLength(6)
  code!: string;
}
