import { ConsultationStatus, Prisma } from '@prisma/client';

/** A patient's language is fixed once their first consultation has been paid for (initial setup is complete). */
export async function isLanguageLocked(db: Pick<Prisma.TransactionClient, 'consultation'>, patientId: string): Promise<boolean> {
  return (await db.consultation.count({ where: { patientId, status: { not: ConsultationStatus.NOT_ACTIVATED } } })) > 0;
}
