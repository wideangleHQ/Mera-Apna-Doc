import { ConflictException, Global, Injectable, Module, NotFoundException } from '@nestjs/common';
import { Consultation, ConsultationStatus, Prisma, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';

export type LifecycleActorRole = 'DOCTOR' | 'PATIENT' | 'SYSTEM';
export interface LifecycleActor {
  role: LifecycleActorRole;
  id: string | null;
}

/**
 * THE consultation state machine (SRS §8.2). Every status change in the system goes through transition();
 * nothing else writes consultations.status. Clients never send a status — they perform actions that may cause one.
 *
 * | From              | To               | Actor    | Trigger / preconditions                                          |
 * |-------------------|------------------|----------|------------------------------------------------------------------|
 * | NOT_ACTIVATED     | ACTIVE           | SYSTEM   | verified payment captured (payment settlement); assigns publicId |
 * | ACTIVE            | AWAITING_RESULTS | DOCTOR   | doctor requests tests                                            |
 * | AWAITING_RESULTS  | ACTIVE           | PATIENT  | patient submits results for a test request                       |
 * | AWAITING_RESULTS  | ACTIVE           | DOCTOR   | doctor cancels the last open test request                        |
 * | ACTIVE            | CLOSED_DOCTOR    | DOCTOR   | "End consultation" (no confirmation step, BR-20)                 |
 * | ACTIVE            | CLOSED_NO_ACTION | DOCTOR   | "No action needed – Close consult"                               |
 * | AWAITING_RESULTS  | CLOSED_DOCTOR    | DOCTOR   | as above; open test requests are cancelled (decision D4)         |
 * | AWAITING_RESULTS  | CLOSED_NO_ACTION | DOCTOR   | as above                                                         |
 * | AWAITING_RESULTS  | CLOSED_AUTO      | SYSTEM   | no results within the window of every open request (BR-19)      |
 * | CLOSED_*          | —                | —        | terminal: no reopening (no approved workflow)                    |
 */
const TRANSITIONS: Record<ConsultationStatus, Partial<Record<ConsultationStatus, readonly LifecycleActorRole[]>>> = {
  NOT_ACTIVATED: { ACTIVE: ['SYSTEM'] },
  ACTIVE: { AWAITING_RESULTS: ['DOCTOR'], CLOSED_DOCTOR: ['DOCTOR'], CLOSED_NO_ACTION: ['DOCTOR'] },
  AWAITING_RESULTS: {
    ACTIVE: ['PATIENT', 'DOCTOR'],
    CLOSED_DOCTOR: ['DOCTOR'],
    CLOSED_NO_ACTION: ['DOCTOR'],
    CLOSED_AUTO: ['SYSTEM'],
  },
  CLOSED_DOCTOR: {},
  CLOSED_NO_ACTION: {},
  CLOSED_AUTO: {},
};

export const CLOSED_STATUSES: readonly ConsultationStatus[] = ['CLOSED_DOCTOR', 'CLOSED_NO_ACTION', 'CLOSED_AUTO'];
export const OPEN_STATUSES: readonly ConsultationStatus[] = ['ACTIVE', 'AWAITING_RESULTS'];

export const isClosed = (s: ConsultationStatus) => CLOSED_STATUSES.includes(s);
export const isOpen = (s: ConsultationStatus) => OPEN_STATUSES.includes(s);

export function canTransition(from: ConsultationStatus, to: ConsultationStatus, actor: LifecycleActorRole): boolean {
  return TRANSITIONS[from][to]?.includes(actor) ?? false;
}

export interface TransitionOptions {
  reason?: string | null;
  data?: Prisma.InputJsonValue;
  /** Extra columns written atomically with the status (e.g. publicId at activation, closure record). */
  fields?: Prisma.ConsultationUpdateManyMutationInput;
}

/**
 * Centralised, transactional consultation state transitions.
 * Callers must run inside a transaction and lock the row first with lock() — this keeps the established lock order
 * (consultation row before payment row) and makes concurrent actions serialise instead of racing.
 */
@Injectable()
export class ConsultationLifecycleService {
  constructor(private readonly audit: AuditService) {}

  /** SELECT … FOR UPDATE, then read. Throws 404 if absent. */
  async lock(tx: Prisma.TransactionClient, consultationId: string): Promise<Consultation> {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM consultations WHERE id = ${consultationId}::uuid FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException({ code: 'CONSULTATION_NOT_FOUND', message: 'Consultation not found.' });
    return tx.consultation.findUniqueOrThrow({ where: { id: consultationId } });
  }

  async transition(
    tx: Prisma.TransactionClient,
    current: Consultation,
    to: ConsultationStatus,
    actor: LifecycleActor,
    opts: TransitionOptions = {},
  ): Promise<Consultation> {
    if (!canTransition(current.status, to, actor.role)) {
      throw new ConflictException({
        code: isClosed(current.status) ? 'CONSULTATION_CLOSED' : 'INVALID_TRANSITION',
        message: isClosed(current.status)
          ? 'This consultation is closed.'
          : `A consultation that is ${current.status} cannot become ${to}.`,
      });
    }
    // Conditional update: succeeds only if nobody changed the status since it was read (belt and braces with the lock).
    const { count } = await tx.consultation.updateMany({
      where: { id: current.id, status: current.status },
      data: { ...(opts.fields ?? {}), status: to },
    });
    if (count !== 1) {
      throw new ConflictException({ code: 'CONCURRENT_MODIFICATION', message: 'The consultation changed meanwhile. Please retry.' });
    }
    await this.recordEvent(tx, current.id, 'STATUS_CHANGED', actor, {
      fromStatus: current.status,
      toStatus: to,
      reason: opts.reason ?? null,
      data: opts.data,
    });
    await this.audit.record(
      {
        action: AuditAction.CONSULTATION_STATUS_CHANGED,
        actorRole: actor.role === 'SYSTEM' ? null : (actor.role as UserRole),
        actorId: actor.id,
        targetType: 'Consultation',
        targetId: current.id,
        metadata: { from: current.status, to, actorRole: actor.role, actorId: actor.id },
      },
      tx,
    );
    return tx.consultation.findUniqueOrThrow({ where: { id: current.id } });
  }

  /** Append a timeline entry (append-only table). */
  async recordEvent(
    tx: Prisma.TransactionClient,
    consultationId: string,
    type: string,
    actor: LifecycleActor,
    extra: { fromStatus?: ConsultationStatus; toStatus?: ConsultationStatus; reason?: string | null; data?: Prisma.InputJsonValue } = {},
  ): Promise<void> {
    await tx.consultationEvent.create({
      data: {
        consultationId,
        type,
        fromStatus: extra.fromStatus ?? null,
        toStatus: extra.toStatus ?? null,
        actorRole: actor.role,
        actorId: actor.id,
        reason: extra.reason ?? null,
        data: extra.data,
      },
    });
  }
}

/** Global so payments (activation) and consultations (everything else) share one state machine without import cycles. */
@Global()
@Module({ providers: [ConsultationLifecycleService], exports: [ConsultationLifecycleService] })
export class ConsultationLifecycleModule {}
