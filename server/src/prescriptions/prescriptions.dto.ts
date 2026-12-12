import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

const trimOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value ?? null);
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class MedicineDto {
  @ApiProperty({ example: 'Paracetamol', maxLength: 200 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional({ example: '500 mg', maxLength: 100 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(100)
  strength?: string | null;

  @ApiPropertyOptional({ example: 'Tablet', maxLength: 50 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(50)
  dosageForm?: string | null;

  @ApiPropertyOptional({ example: '1 tablet', maxLength: 100 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(100)
  dose?: string | null;

  @ApiProperty({ example: 'Three times a day after food', maxLength: 100 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  frequency!: string;

  @ApiProperty({ example: '5 days', maxLength: 100 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  duration!: string;

  @ApiPropertyOptional({ example: 'Oral', maxLength: 50 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(50)
  route?: string | null;

  @ApiPropertyOptional({ example: 'After food', maxLength: 50 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(50)
  timing?: string | null;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(300)
  instructions?: string | null;
}

/** The prescription body. Nothing about who/for whom — that is taken from the consultation on the server. */
export class PrescriptionContentDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(500)
  diagnosis?: string | null;

  @ApiProperty({ type: [MedicineDto], maxItems: 30 })
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => MedicineDto)
  medicines: MedicineDto[] = [];

  @ApiPropertyOptional({ type: [String], maxItems: 20 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  @Transform(({ value }) => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)).filter((v) => v !== '') : value))
  investigations?: string[];

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(2000)
  advice?: string | null;

  @ApiPropertyOptional({ example: 'Review after 5 days if fever persists', maxLength: 200 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(200)
  followUp?: string | null;
}

export class SaveDraftDto {
  @ApiProperty({ type: PrescriptionContentDto })
  @ValidateNested()
  @Type(() => PrescriptionContentDto)
  content!: PrescriptionContentDto;

  @ApiPropertyOptional({ description: 'Draft revision you edited; refused with DRAFT_CHANGED if it moved on' })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedRevision?: number;
}

export class IssuePrescriptionDto {
  @ApiPropertyOptional({ description: 'Draft revision being issued (recommended; protects against issuing a draft edited elsewhere)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedRevision?: number;

  @ApiPropertyOptional({ maxLength: 500, description: 'Required when amending an issued prescription' })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  amendmentReason?: string | null;
}

export const HISTORY_RANGES = ['all', '3m', '6m', 'custom'] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];

export class PrescriptionHistoryQuery {
  @ApiPropertyOptional({ description: 'Patient mobile number (digits, min 3) or name (min 2)', maxLength: 60 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  q?: string;

  @ApiPropertyOptional({ enum: HISTORY_RANGES, default: 'all' })
  @IsOptional()
  @IsIn(HISTORY_RANGES)
  range: HistoryRange = 'all';

  @ApiPropertyOptional({ description: 'Custom range start (YYYY-MM-DD)' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional({ description: 'Custom range end, inclusive (YYYY-MM-DD)' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;

  @ApiPropertyOptional({ enum: ['newest', 'oldest'], default: 'newest' })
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
