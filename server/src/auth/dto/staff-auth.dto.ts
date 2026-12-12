import { ApiProperty } from '@nestjs/swagger';
import { StaffRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { TokensResponse } from './auth-responses.dto';

export class StaffLoginDto {
  @ApiProperty({ example: 'verifier@meraapnadoc.in' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password: string;
}

export class StaffProfileResponse {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty() email: string;
  @ApiProperty({ enum: StaffRole }) role: StaffRole;
}

export class StaffAuthResponse {
  @ApiProperty({ type: StaffProfileResponse }) staff: StaffProfileResponse;
  @ApiProperty({ type: TokensResponse }) tokens: TokensResponse;
}

export class StaffResetRequestDto {
  @ApiProperty({ example: 'admin@meraapnadoc.in' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(254)
  email: string;
}

export class StaffResetConfirmDto {
  @ApiProperty({ description: 'The one-time token from the reset email link' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  token: string;

  @ApiProperty({ minLength: 12 })
  @IsString()
  @MinLength(12, { message: 'password must be at least 12 characters' })
  @MaxLength(128)
  password: string;
}
