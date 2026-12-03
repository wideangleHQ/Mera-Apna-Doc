import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConsultationsModule } from '../consultations/consultations.module';
import { DoctorFilesModule } from '../doctors/doctor-files.module';
import { ReferralsModule } from '../referrals/referrals.module';
import { PatientAuthService } from './patient-auth.service';
import { PatientConsultationsService } from './patient-consultations.service';
import { PatientAuthController, PatientsController } from './patients.controller';
import { PatientsService } from './patients.service';

@Module({
  imports: [AuthModule, ReferralsModule, DoctorFilesModule, ConsultationsModule],
  controllers: [PatientAuthController, PatientsController],
  providers: [PatientAuthService, PatientsService, PatientConsultationsService],
})
export class PatientsModule {}
