import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Doctor, NmcStatus, Prisma, StoredFile, UserRole } from '@prisma/client';
import { toDoctorFileView } from '../doctors/doctor-files.service';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { TokenService } from '../auth/token.service';
import { doctorDisplayName } from '../doctors/doctor.presenter';
import { DoctorNmcRejectedEvent } from '../doctors/doctor.events';
import { FileStorageService } from '../file-storage/file-storage.service';
import { NotificationsService, NotificationType } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { ListNmcQuery, NmcReviewItem, NmcReviewPage } from './nmc.dto';

const REVIEW_INCLUDE = { photoFile: true, signatureFile: true } as const;

const toReviewItem = (d: Doctor & { photoFile?: StoredFile | null; signatureFile?: StoredFile | null }): NmcReviewItem => ({
  id: d.id,
  displayName: doctorDisplayName(d.name),
  department: d.department,
  mobile: d.mobile ?? d.deletedMobile ?? '',
  email: d.email,
  registrationNumber: d.registrationNumber,
  registrationAuthority: d.registrationAuthority,
  nmcStatus: d.nmcStatus,
  nmcRejectionReason: d.nmcRejectionReason,
  nmcReviewedAt: d.nmcReviewedAt ? d.nmcReviewedAt.toISOString() : null,
  nmcReviewedById: d.nmcReviewedById,
  registeredAt: d.createdAt.toISOString(),
  accountDeleted: !!d.deletedAt,
  photo: d.photoFile ? toDoctorFileView('photo', d.photoFile) : null,
  signature: d.signatureFile ? toDoctorFileView('signature', d.signatureFile) : null,
});

/**
 * Online NMC verification by the backend team (REG-07, OPS-01).
 * The doctor already uses the app while PENDING (REG-05); a decision is recorded once and is final.
 */
@Injectable()
export class NmcService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tokens: TokenService,
    private readonly notifications: NotificationsService,
    private readonly events: EventEmitter2,
    private readonly files: FileStorageService,
  ) {}

  async list(query: ListNmcQuery): Promise<NmcReviewPage> {
    const where: Prisma.DoctorWhereInput = {
      nmcStatus: query.status,
      // Rejected doctors are deleted; show them in the REJECTED list for the record.
      ...(query.status === NmcStatus.REJECTED ? {} : { deletedAt: null }),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { mobile: { contains: query.q } },
              { deletedMobile: { contains: query.q } },
              { email: { contains: query.q, mode: 'insensitive' } },
              { registrationNumber: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.doctor.findMany({
        where,
        include: REVIEW_INCLUDE,
        // Oldest pending first, so nobody waits at the back of the queue; decisions newest first.
        orderBy: query.status === NmcStatus.PENDING ? { createdAt: 'asc' } : { nmcReviewedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.doctor.count({ where }),
    ]);
    return { items: rows.map(toReviewItem), page: query.page, pageSize: query.pageSize, total };
  }

  async get(doctorId: string): Promise<NmcReviewItem> {
    const doctor = await this.prisma.doctor.findUnique({ where: { id: doctorId }, include: REVIEW_INCLUDE });
    if (!doctor) throw new NotFoundException('Doctor not found');
    return toReviewItem(doctor);
  }

  /** NMC verified → profile remains active. */
  async verify(doctorId: string, reviewer: AuthUser, ctx: RequestContext): Promise<NmcReviewItem> {
    const doctor = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.doctor.updateMany({
        where: { id: doctorId, nmcStatus: NmcStatus.PENDING, deletedAt: null },
        data: { nmcStatus: NmcStatus.VERIFIED, nmcReviewedAt: new Date(), nmcReviewedById: reviewer.id },
      });
      if (count !== 1) await this.explainNotPending(doctorId);
      await this.audit.record(
        {
          action: AuditAction.NMC_VERIFIED,
          actorRole: reviewer.role,
          actorId: reviewer.id,
          targetType: 'Doctor',
          targetId: doctorId,
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return tx.doctor.findUniqueOrThrow({ where: { id: doctorId }, include: REVIEW_INCLUDE });
    });
    return toReviewItem(doctor);
  }

  /**
   * NMC rejected → notify the doctor with the specific reason, then delete the account (REG-08, BR-18).
   * All in one transaction: status, notification, deletion, session revocation and audit succeed or fail together.
   *
   * "Deleted" here means: the doctor can no longer sign in or be found by mobile number (the number is freed so a
   * corrected re-registration is possible), all sessions end, and bank details are erased. The record itself is
   * kept for the audit trail and, later, for the consultation ledger (RET-06).
   */
  async reject(doctorId: string, reason: string, reviewer: AuthUser, ctx: RequestContext): Promise<NmcReviewItem> {
    const { doctor, notifications, erasedFileIds } = await this.prisma.$transaction(async (tx) => {
      const before = await tx.doctor.findUnique({ where: { id: doctorId } });
      const now = new Date();
      const { count } = await tx.doctor.updateMany({
        where: { id: doctorId, nmcStatus: NmcStatus.PENDING, deletedAt: null },
        data: {
          nmcStatus: NmcStatus.REJECTED,
          nmcRejectionReason: reason,
          nmcReviewedAt: now,
          nmcReviewedById: reviewer.id,
        },
      });
      if (count !== 1 || !before) await this.explainNotPending(doctorId);

      // 1. Notify (before deletion, as the flow requires) — NOT-02.
      const notifications = await this.notifications.create(tx, [{ role: UserRole.DOCTOR, id: doctorId }], {
        type: NotificationType.NMC_REJECTED,
        dedupeKey: `nmc-rejected:${doctorId}`,
        title: 'NMC verification unsuccessful',
        body: `Your medical registration could not be verified. Reason: ${reason}`,
        data: { reason, rejectedAt: now.toISOString() },
      });
      await this.audit.record(
        {
          action: AuditAction.NMC_REJECTED,
          actorRole: reviewer.role,
          actorId: reviewer.id,
          targetType: 'Doctor',
          targetId: doctorId,
          metadata: { reason },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );

      // 2. Delete the account.
      await tx.doctorBankDetails.deleteMany({ where: { doctorId } });
      // Photo and signature go too: unlinked now, storage objects removed after commit.
      const ownedFiles = await tx.storedFile.findMany({
        where: { doctorId, status: 'ACTIVE' },
        select: { id: true },
      });
      const erasedFileIds = ownedFiles.map((f) => f.id);
      const deleted = await tx.doctor.update({
        where: { id: doctorId },
        data: { deletedAt: now, deletedMobile: before!.mobile, mobile: null, photoFileId: null, signatureFileId: null },
      });
      await this.files.markForDeletion(tx, erasedFileIds);
      await this.tokens.revokeAllForSubject(UserRole.DOCTOR, doctorId, tx);
      await this.audit.record(
        {
          action: AuditAction.DOCTOR_ACCOUNT_DELETED,
          actorRole: reviewer.role,
          actorId: reviewer.id,
          targetType: 'Doctor',
          targetId: doctorId,
          metadata: { cause: 'NMC_REJECTED', filesErased: erasedFileIds.length },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return { doctor: deleted, notifications, erasedFileIds };
    });

    // After commit: live delivery to any open session, and a hook for modules that must react (e.g. EC-22,
    // a rejected doctor's open paid consultations — behaviour pending client decision).
    this.notifications.publish(notifications);
    await this.files.purge(erasedFileIds);
    this.events.emit(DoctorNmcRejectedEvent.EVENT, new DoctorNmcRejectedEvent(doctorId, reason, doctor.deletedAt!));

    return toReviewItem(doctor);
  }

  /** Throws the right error when a decision cannot be recorded because the doctor is not PENDING. */
  private async explainNotPending(doctorId: string): Promise<never> {
    const current = await this.prisma.doctor.findUnique({
      where: { id: doctorId },
      select: { nmcStatus: true, deletedAt: true },
    });
    if (!current) throw new NotFoundException('Doctor not found');
    if (current.deletedAt) throw new ConflictException('This doctor account has been deleted');
    throw new ConflictException(`NMC verification has already been recorded as ${current.nmcStatus}`);
  }
}
