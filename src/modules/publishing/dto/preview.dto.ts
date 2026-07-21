import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class CreatePreviewTokenDto {
  @ApiPropertyOptional({ default: 300, minimum: 60, maximum: 900 })
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(900)
  ttlSeconds = 300;
}
