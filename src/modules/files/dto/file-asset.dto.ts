import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FileAssetAccess } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UploadFileAssetDto {
  @ApiPropertyOptional({ enum: FileAssetAccess })
  @IsOptional()
  @IsEnum(FileAssetAccess)
  access: FileAssetAccess = FileAssetAccess.PRIVATE;

  @ApiPropertyOptional({
    description: 'Required for non-owner runtime uploads.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  modelKey?: string;

  @ApiPropertyOptional({ description: 'FILE/IMAGE/MULTIPLE_FILES field key.' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  fieldKey?: string;
}

export class CreateFileAccessUrlDto {
  @ApiPropertyOptional({ minimum: 30, maximum: 3600 })
  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(3600)
  ttlSeconds?: number;
}

export class DeleteFileAssetDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class FileAccessTokenQueryDto {
  @ApiProperty()
  @IsString()
  token!: string;
}
