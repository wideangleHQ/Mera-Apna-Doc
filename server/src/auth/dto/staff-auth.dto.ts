import { ApiProperty } from '@nestjs/swagger';
import { StaffRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';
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
