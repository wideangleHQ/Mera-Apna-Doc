import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { LegalHold, LegalHoldTarget, Prisma, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import { PrismaService, PrismaTx } from '../prisma/prisma.service';

export interface HoldScope {
  fileIds?: string[];
  consultationIds?: string[];
  patientIds?: string[];
  doctorIds?: string[];
}

type Db = PrismaService | PrismaTx;

/**
 * Legal holds: a hold on a file, a consultation, a patient or a doctor blocks every automatic deletion touching it.
 * Owner-only, always with a reason, audited; released once, never deleted (database trigger).
 */
@Injectable()
export class LegalHoldService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Active holds covering any of the given ids (checked inside the deletion transaction). */
  activeFor(db: Db, scope: HoldScope): Promise<LegalHold[]> {
    const or: Prisma.LegalHoldWhereInput[] = [];
    const add = (targetType: LegalHoldTarget, ids?: string[]) => ids?.length && or.push({ targetType, targetId: { in: ids } });
    add(LegalHoldTarget.STORED_FILE, scope.fileIds);
    add(LegalHoldTarget.CONSULTATION, scope.consultationIds);
    add(LegalHoldTarget.PATIENT, scope.patientIds);
    add(LegalHoldTarget.DOCTOR, scope.doctorIds);
    if (or.length === 0) return Promise.resolve([]);
    return db.legalHold.findMany({ where: { releasedAt: null, OR: or } });
  }

  async apply(input: { targetType: LegalHoldTarget; targetId: string; reason: string }, actor: { role: UserRole; id: string }): Promise<LegalHold> {
    await this.assertTargetExists(input.targetType, input.targetId);
    return this.prisma.$transaction(async (tx) => {
      let hold: LegalHold;
      try {
        hold = await tx.legalHold.create({ data: { targetType: input.targetType, targetId: input.targetId, reason: input.reason.trim(), appliedById: actor.id } });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw new ConflictException({ code: 'LEGAL_HOLD_ALREADY_ACTIVE', message: 'This record already has an active legal hold' });
        }
        throw err;
      }
      await this.audit.record(
        { action: AuditAction.LEGAL_HOLD_APPLIED, actorRole: actor.role, actorId: actor.id, targetType: 'LegalHold', targetId: hold.id, metadata: { on: input.targetType, onId: input.targetId, reason: hold.reason } },
        tx,
      );
      return hold;
    });
  }

  async release(id: string, reason: string, actor: { role: UserRole; id: string }): Promise<LegalHold> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.legalHold.updateMany({
        where: { id, releasedAt: null },
        data: { releasedAt: new Date(), releasedById: actor.id, releaseReason: reason.trim() },
      });
      if (count === 0) {
        const exists = await tx.legalHold.findUnique({ where: { id }, select: { id: true } });
        if (!exists) throw new NotFoundException({ code: 'LEGAL_HOLD_NOT_FOUND', message: 'Legal hold not found' });
        throw new ConflictException({ code: 'LEGAL_HOLD_ALREADY_RELEASED', message: 'This legal hold was already released' });
      }
      const hold = await tx.legalHold.findUniqueOrThrow({ where: { id } });
      await this.audit.record(
        { action: AuditAction.LEGAL_HOLD_RELEASED, actorRole: actor.role, actorId: actor.id, targetType: 'LegalHold', targetId: id, metadata: { on: hold.targetType, onId: hold.targetId, reason: hold.releaseReason } },
        tx,
      );
      return hold;
    });
  }

  async list(q: { active?: boolean; targetType?: LegalHoldTarget; page: number; pageSize: number }) {
    const where: Prisma.LegalHoldWhereInput = {
      ...(q.active === undefined ? {} : q.active ? { releasedAt: null } : { releasedAt: { not: null } }),
      ...(q.targetType ? { targetType: q.targetType } : {}),
    };
    const [total, items] = await Promise.all([
      this.prisma.legalHold.count({ where }),
      this.prisma.legalHold.findMany({ where, orderBy: { appliedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, items };
  }

  private async assertTargetExists(type: LegalHoldTarget, id: string) {
    const found =
      type === LegalHoldTarget.STORED_FILE
        ? await this.prisma.storedFile.findUnique({ where: { id }, select: { id: true } })
        : type === LegalHoldTarget.CONSULTATION
          ? await this.prisma.consultation.findUnique({ where: { id }, select: { id: true } })
          : type === LegalHoldTarget.PATIENT
            ? await this.prisma.patient.findUnique({ where: { id }, select: { id: true } })
            : await this.prisma.doctor.findUnique({ where: { id }, select: { id: true } });
    if (!found) throw new NotFoundException({ code: 'LEGAL_HOLD_TARGET_NOT_FOUND', message: 'Nothing to hold: the record does not exist' });
  }
}
