/** Emitted after a doctor registration is committed. The owner notification (NOT-01) is created in the same transaction. */
export class DoctorRegisteredEvent {
  static readonly EVENT = 'doctor.registered';

  constructor(
    public readonly doctorId: string,
    public readonly doctorName: string,
    public readonly registeredAt: Date,
  ) {}
}

/**
 * Emitted after an NMC rejection + account deletion is committed.
 * Future consumers: consultation module (EC-22 — what happens to a rejected doctor's open paid consultations).
 */
export class DoctorNmcRejectedEvent {
  static readonly EVENT = 'doctor.nmc_rejected';

  constructor(
    public readonly doctorId: string,
    public readonly reason: string,
    public readonly deletedAt: Date,
  ) {}
}
