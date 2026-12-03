import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DocumentCategory } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsDate, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { DocumentSort } from './patient-documents.service';

const trimOrUndefined = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);
const toInt = ({ value }: { value: unknown }) => (value === undefined || value === '' ? undefined : Number(value));

/** multipart/form-data fields sent with the file. */
export class UploadDocumentDto {
  @ApiProperty({ enum: DocumentCategory })
  @IsEnum(DocumentCategory, { message: 'category must be one of: ' + Object.values(DocumentCategory).join(', ') })
  category!: DocumentCategory;

  @ApiPropertyOptional({ maxLength: 200, description: 'Defaults to the file name' })
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Upload for one of your family members' })
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsUUID()
  familyMemberId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Also attach it to this consultation (same person, in progress)' })
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsUUID()
  consultationId?: string;
}

export class ReplaceDocumentDto {
  @ApiPropertyOptional({ description: 'The version you are replacing; refused with VERSION_CONFLICT if it changed meanwhile' })
  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class UpdateDocumentDto {
  @ApiPropertyOptional({ enum: DocumentCategory })
  @IsOptional()
  @IsEnum(DocumentCategory)
  category?: DocumentCategory;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;
}

export class ShareDocumentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  consultationId!: string;
}

export class ListDocumentsQuery {
  @ApiPropertyOptional({ enum: DocumentCategory })
  @IsOptional()
  @IsEnum(DocumentCategory)
  category?: DocumentCategory;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  familyMemberId?: string;

  @ApiPropertyOptional({ description: 'true = only your own documents (not family members)' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  self?: boolean;

  @ApiPropertyOptional({ format: 'uuid', description: 'Only documents shared into this consultation' })
  @IsOptional()
  @IsUUID()
  consultationId?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'Uploaded on/after' })
  @IsOptional()
  @Transform(({ value }) => (value ? new Date(value) : undefined))
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ format: 'date-time', description: 'Uploaded on/before' })
  @IsOptional()
  @Transform(({ value }) => (value ? new Date(value) : undefined))
  @IsDate()
  to?: Date;

  @ApiPropertyOptional({ maxLength: 100, description: 'Search in titles' })
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: ['newest', 'oldest', 'title_asc', 'title_desc'], default: 'newest' })
  @IsOptional()
  @IsIn(['newest', 'oldest', 'title_asc', 'title_desc'])
  sort?: DocumentSort;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize: number = 20;
}

// ---------- response shapes (Swagger) ----------

class DocumentPersonDto {
  @ApiProperty({ enum: ['SELF', 'FAMILY_MEMBER'] }) type!: string;
  @ApiProperty({ nullable: true, format: 'uuid' }) familyMemberId!: string | null;
  @ApiProperty({ nullable: true }) name!: string | null;
}

export class DocumentSummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ enum: DocumentCategory }) category!: DocumentCategory;
  @ApiProperty({ enum: ['PATIENT_UPLOAD', 'DOCTOR_GENERATED'] }) source!: string;
  @ApiProperty({ enum: ['ACTIVE'] }) status!: string;
  @ApiProperty({ type: DocumentPersonDto }) person!: DocumentPersonDto;
  @ApiProperty() currentVersion!: number;
  @ApiProperty({ nullable: true, description: 'Sanitised original file name (display only)' }) fileName!: string | null;
  @ApiProperty() mimeType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty() needsRelevanceConfirmation!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class DocumentListDto {
  @ApiProperty({ type: [DocumentSummaryDto] }) items!: DocumentSummaryDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

class DocumentVersionDto {
  @ApiProperty() versionNo!: number;
  @ApiProperty({ nullable: true }) fileName!: string | null;
  @ApiProperty() mimeType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty({ enum: ['NOT_CHECKED', 'PASSED', 'FLAGGED'] }) contentCheck!: string;
  @ApiProperty({ enum: ['PATIENT', 'DOCTOR'] }) uploadedBy!: string;
  @ApiProperty({ format: 'date-time' }) uploadedAt!: string;
}

class DocumentShareDto {
  @ApiProperty({ format: 'uuid' }) consultationId!: string;
  @ApiProperty({ nullable: true }) consultationPublicId!: string | null;
  @ApiProperty() consultationStatus!: string;
  @ApiProperty() versionNo!: number;
  @ApiProperty({ format: 'date-time' }) sharedAt!: string;
}

export class DocumentDetailDto extends DocumentSummaryDto {
  @ApiProperty({ type: [DocumentVersionDto] }) versions!: DocumentVersionDto[];
  @ApiProperty({ type: [DocumentShareDto] }) sharedWith!: DocumentShareDto[];
}

export class ShareResultDto {
  @ApiProperty({ format: 'uuid' }) consultationId!: string;
  @ApiProperty({ format: 'uuid' }) consultationDocumentId!: string;
  @ApiProperty() versionNo!: number;
}
