import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConsultationsModule } from '../consultations/consultations.module';
import { EnglishPrescriptionRenderer, PRESCRIPTION_RENDERERS } from './pdf/prescription-pdf';
import { DoctorPrescriptionHistoryController, DoctorPrescriptionsController, PatientPrescriptionsController } from './prescriptions.controller';
import { PrescriptionsService } from './prescriptions.service';

@Module({
  imports: [AuthModule, ConsultationsModule],
  controllers: [DoctorPrescriptionHistoryController, DoctorPrescriptionsController, PatientPrescriptionsController],
  providers: [
    PrescriptionsService,
    // Renderers by language. English is built in; other languages are added once fonts + reviewed translations exist.
    { provide: PRESCRIPTION_RENDERERS, useFactory: () => [new EnglishPrescriptionRenderer()] },
  ],
})
export class PrescriptionsModule {}
