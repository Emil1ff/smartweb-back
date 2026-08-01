import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateLandingSubmissionDto {
  @ApiProperty({ example: 'contact' })
  @IsString()
  @Matches(/^[a-z0-9_]+(?:-[a-z0-9_]+)*$/)
  @MaxLength(120)
  componentKey!: string;

  @ApiProperty({
    example: { name: 'Emil', email: 'emil@example.com', message: 'Salam' },
  })
  @IsObject()
  values!: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Spam trap. Real clients must leave this empty.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}
