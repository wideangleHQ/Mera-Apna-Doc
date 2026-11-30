import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NmcController } from './nmc.controller';
import { NmcService } from './nmc.service';

@Module({
  imports: [AuthModule],
  controllers: [NmcController],
  providers: [NmcService],
})
export class NmcModule {}
