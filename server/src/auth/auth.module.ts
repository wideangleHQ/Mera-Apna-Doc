import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../config/env';
import { AuthController } from './auth.controller';
import { DoctorAuthController } from './doctor-auth.controller';
import { DoctorAuthService } from './doctor-auth.service';
import { JwtAuthGuard, RolesGuard } from './guards';
import { PasswordService } from './password.service';
import { StaffAuthController } from './staff-auth.controller';
import { StaffAuthService } from './staff-auth.service';
import { TokenService } from './token.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
      }),
    }),
  ],
  controllers: [DoctorAuthController, StaffAuthController, AuthController],
  providers: [PasswordService, TokenService, DoctorAuthService, StaffAuthService, JwtAuthGuard, RolesGuard],
  exports: [TokenService, PasswordService, JwtAuthGuard, RolesGuard],
})
export class AuthModule {}
