import { Module } from '@nestjs/common';
import { DoctorFilesModule } from '../doctors/doctor-files.module';
import { DoctorInvitationsController, PublicInvitationController } from './invitations.controller';
import { InvitationsService } from './invitations.service';
import { DoctorReferralController, PublicReferralController } from './referrals.controller';
import { ReferralsService } from './referrals.service';

@Module({
  imports: [DoctorFilesModule],
  controllers: [DoctorReferralController, PublicReferralController, DoctorInvitationsController, PublicInvitationController],
  providers: [ReferralsService, InvitationsService],
  exports: [ReferralsService, InvitationsService],
})
export class ReferralsModule {}
