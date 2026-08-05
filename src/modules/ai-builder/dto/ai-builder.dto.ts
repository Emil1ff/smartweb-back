import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateAiBuilderSessionDto {
  @ApiPropertyOptional({ maxLength: 160 })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  title?: string;
}

export class SendAiBuilderMessageDto {
  @ApiProperty({ minLength: 1, maxLength: 8000 })
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  message!: string;
}

export class ApplyAiBuilderPlanDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedDraftRevision!: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Target dashboard panel. The default panel is used when omitted.',
  })
  @IsOptional()
  @IsUUID()
  panelId?: string;
}
