import { ApiProperty } from '@nestjs/swagger';
import { IsEmail } from 'class-validator';

export class RequestEmailVerificationDto {
  @ApiProperty({ example: 'vivex@example.com' })
  @IsEmail()
  email!: string;
}
