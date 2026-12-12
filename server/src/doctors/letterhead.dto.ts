import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf, ValidateNested } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Repeatable entries: trimmed, blank rows dropped, order kept. */
const list = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v: unknown) => (typeof v === 'string' ? v.trim() : v)).filter((v) => v !== '') : value;

const PHONE = /^[0-9+()\-\s]{6,20}$/;

/** What a doctor may hide. Name and registration number are deliberately absent: they are always printed. */
export const HIDEABLE = [
  'specialization', 'qualifications', 'positions', 'fellowships', 'awards', 'email', 'location', 'phone1', 'phone2',
  'signatureText', 'logo', 'footerText',
] as const;
export type Hideable = (typeof HIDEABLE)[number];

export const ALIGNMENTS = ['left', 'center', 'right'] as const;
export const SPACINGS = ['compact', 'normal', 'relaxed'] as const;
export const LOGO_SIDES = ['left', 'right'] as const;
export const LOGO_SIZES = ['small', 'medium', 'large'] as const;

const Text = (max: number): PropertyDecorator => (target, key) => {
  Transform(trim)(target, key);
  IsString()(target, key);
  MaxLength(max)(target, key);
};
const Entries = (): PropertyDecorator => (target, key) => {
  Transform(list)(target, key);
  IsArray()(target, key);
  ArrayMaxSize(10)(target, key);
  IsString({ each: true })(target, key);
  MaxLength(150, { each: true })(target, key);
};

/** The doctor's letterhead: the printed details, the layout choices and the default consultation text. */
export class LetterheadDto {
  @ApiProperty() @Text(100) @MinLength(2) name!: string;
  @ApiProperty() @Text(100) specialization!: string;
  @ApiProperty({ type: [String] }) @Entries() qualifications!: string[];
  @ApiProperty({ type: [String] }) @Entries() positions!: string[];
  @ApiProperty({ type: [String] }) @Entries() fellowships!: string[];
  @ApiProperty({ type: [String] }) @Entries() awards!: string[];
  @ApiProperty() @Text(50) @MinLength(1) registrationNumber!: string;
  @ApiProperty() @Text(254) @ValidateIf((_, v) => v !== '') @IsEmail() email!: string;
  @ApiProperty() @Text(400) location!: string;
  @ApiProperty() @Text(20) @ValidateIf((_, v) => v !== '') @Matches(PHONE, { message: 'phone1 must be a phone number' }) phone1!: string;
  @ApiProperty() @Text(20) @ValidateIf((_, v) => v !== '') @Matches(PHONE, { message: 'phone2 must be a phone number' }) phone2!: string;
  @ApiProperty() @Text(100) signatureText!: string;

  @ApiProperty() @Text(2000) advice!: string;
  @ApiProperty({ description: 'One investigation per line' }) @Text(2000) investigations!: string;
  @ApiProperty() @Text(200) followUp!: string;

  @ApiProperty({ enum: HIDEABLE, isArray: true }) @IsArray() @IsIn(HIDEABLE, { each: true }) hidden!: Hideable[];
  @ApiProperty({ enum: ALIGNMENTS }) @IsIn(ALIGNMENTS) align!: (typeof ALIGNMENTS)[number];
  @ApiProperty({ enum: SPACINGS }) @IsIn(SPACINGS) spacing!: (typeof SPACINGS)[number];
  @ApiProperty() @IsBoolean() dividers!: boolean;
  @ApiProperty({ enum: LOGO_SIDES }) @IsIn(LOGO_SIDES) logoSide!: (typeof LOGO_SIDES)[number];
  @ApiProperty({ enum: LOGO_SIZES }) @IsIn(LOGO_SIZES) logoSize!: (typeof LOGO_SIZES)[number];
  @ApiProperty({ enum: ALIGNMENTS }) @IsIn(ALIGNMENTS) signatureAlign!: (typeof ALIGNMENTS)[number];
  @ApiProperty() @Text(300) footerText!: string;
}

/** The printed part, frozen into each issued version (default consultation text is not part of the header). */
export class PrintedLetterhead extends OmitType(LetterheadDto, ['advice', 'investigations', 'followUp'] as const) {}

export class SaveLetterheadDto {
  @ApiProperty({ type: LetterheadDto })
  @ValidateNested()
  @Type(() => LetterheadDto)
  letterhead!: LetterheadDto;

  @ApiPropertyOptional({ description: 'true: also use it for new prescriptions' })
  @IsOptional()
  @IsBoolean()
  publish?: boolean;
}

/** What is printed for a doctor who has not published a letterhead: their profile. */
export function defaultLetterhead(d: {
  name: string; department: string; registrationNumber: string; email?: string | null;
  qualifications?: string | null; clinicName?: string | null; clinicAddress?: string | null; clinicPhone?: string | null;
}): PrintedLetterhead {
  return {
    name: `Dr. ${d.name}`, specialization: d.department, qualifications: d.qualifications ? [d.qualifications] : [],
    positions: [], fellowships: [], awards: [], registrationNumber: d.registrationNumber, email: d.email ?? '',
    location: [d.clinicName, d.clinicAddress].filter(Boolean).join(', '), phone1: d.clinicPhone ?? '', phone2: '',
    signatureText: '', hidden: [], align: 'left', spacing: 'normal', dividers: true, logoSide: 'right', logoSize: 'medium',
    signatureAlign: 'right', footerText: '',
  };
}
