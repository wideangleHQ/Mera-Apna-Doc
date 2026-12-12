import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { DoctorListState } from './consultation-queries.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimOrNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value;

export class UpdateSubmissionDto {
  @ApiProperty({ description: 'What the problem is (CON-02)', minLength: 3, maxLength: 2000 })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  problem!: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(2000)
  symptoms?: string | null;
}

export class TestItemDto {
  @ApiProperty({ example: 'Complete blood count (CBC)', maxLength: 200 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional({ description: 'Catalogue test this item was picked from. Omit for a custom test the doctor typed.' })
  @IsOptional()
  @IsUUID()
  catalogItemId?: string;
}

export class TestCatalogQuery {
  @ApiPropertyOptional({ maxLength: 60 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  q?: string;
}

export class CreateTestRequestDto {
  @ApiProperty({ type: [TestItemDto], minItems: 1, maxItems: 20 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TestItemDto)
  items!: TestItemDto[];

  @ApiPropertyOptional({ maxLength: 1000, description: 'Instructions for the patient' })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(1000)
  instructions?: string | null;
}

export class CancelTestRequestDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}

export class CloseConsultationDto {
  @ApiProperty({ enum: ['END', 'NO_ACTION'], description: 'END = "End consultation"; NO_ACTION = "No action needed – Close consult"' })
  @IsIn(['END', 'NO_ACTION'])
  type!: 'END' | 'NO_ACTION';

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(1000)
  reason?: string | null;
}

export class DoctorConsultationsQuery {
  @ApiPropertyOptional({ enum: ['open', 'active', 'awaiting_results', 'closed'], description: 'Default: open + recently closed' })
  @IsOptional()
  @IsIn(['open', 'active', 'awaiting_results', 'closed'])
  state?: DoctorListState;

  @ApiPropertyOptional({ description: 'Search my consultations by patient name or mobile number (min 2 characters)', maxLength: 60 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  q?: string;

  @ApiPropertyOptional({ enum: ['newest', 'oldest'], default: 'newest', description: 'By consultation creation date' })
  @IsOptional()
  @IsIn(['newest', 'oldest'])
  sort: 'newest' | 'oldest' = 'newest';

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize: number = 20;
}
