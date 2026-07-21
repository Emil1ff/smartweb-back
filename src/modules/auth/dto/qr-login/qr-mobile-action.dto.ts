import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class QrMobileActionDto {
  @ApiProperty({ description: 'Opaque token read from the QR deep link' })
  @IsString()
  @MinLength(32)
  challengeToken!: string;
}
