import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class ResetPasswordDto {
  @ApiProperty({ example: 'raw_password_reset_token' })
  @IsString()
  @MinLength(32)
  token!: string;

  @ApiProperty({ example: 'NewStrongPass123!' })
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  @Matches(/[A-Za-z]/, { message: 'newPassword must contain a letter' })
  @Matches(/\d/, { message: 'newPassword must contain a number' })
  newPassword!: string;
}
