import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { FamilyRelationship, Gender, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { RequestContext } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { isLanguageLocked } from './language-lock';
import { FamilyMemberView, PatientProfileView, toFamilyMemberView, toPatientProfile } from './patient.presenter';

/** Sanity cap so a profile cannot be filled with thousands of records. */
export const MAX_FAMILY_MEMBERS = 20;

export interface FamilyMemberInput {
  name: string;
  relationship: FamilyRelationship;
  dateOfBirth?: string | null;
  gender?: Gender | null;
}

interface FamilyMemberData {
  name?: string;
  relationship?: FamilyRelationship;
  dateOfBirth?: Date | null;
  gender?: Gender | null;
}

const familyMemberNotFound = () =>
  new NotFoundException({ code: 'FAMILY_MEMBER_NOT_FOUND', message: 'Family member not found.' });

/**
 * The signed-in patient's own profile and family members (PRO-01, PRO-02). Every query is scoped to the
 * patient id from the access token: another patient's records are indistinguishable from records that do not exist.
 * Family members are people the patient consults for — not accounts; they cannot sign in.
 */
@Injectable()
export class PatientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getProfile(patientId: string): Promise<PatientProfileView> {
    return toPatientProfile(await this.prisma.patient.findUniqueOrThrow({ where: { id: patientId } }));
  }

  async updateProfile(
    patientId: string,
    input: { name?: string | null; preferredLanguage?: string },
    ctx: RequestContext,
  ): Promise<PatientProfileView> {
    if (input.preferredLanguage !== undefined) {
      const current = await this.prisma.patient.findUniqueOrThrow({ where: { id: patientId }, select: { preferredLanguage: true } });
      if (input.preferredLanguage !== current.preferredLanguage && (await isLanguageLocked(this.prisma, patientId))) {
        throw new ConflictException({ code: 'LANGUAGE_LOCKED', message: 'Your language was chosen earlier and cannot be changed.' });
      }
    }
    const patient = await this.prisma.patient.update({
      where: { id: patientId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.preferredLanguage !== undefined ? { preferredLanguage: input.preferredLanguage } : {}),
      },
    });
    await this.audit.recordSafely({
      action: AuditAction.PATIENT_PROFILE_UPDATED,
      actorRole: UserRole.PATIENT,
      actorId: patientId,
      targetType: 'Patient',
      targetId: patientId,
      metadata: { fields: Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined) },
      ipAddress: ctx.ipAddress,
    });
    return toPatientProfile(patient);
  }

  async listFamily(patientId: string): Promise<FamilyMemberView[]> {
    const members = await this.prisma.familyMember.findMany({
      where: { patientId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    return members.map(toFamilyMemberView);
  }

  async getFamilyMember(patientId: string, id: string): Promise<FamilyMemberView> {
    const member = await this.prisma.familyMember.findFirst({ where: { id, patientId, deletedAt: null } });
    if (!member) throw familyMemberNotFound();
    return toFamilyMemberView(member);
  }

  async addFamilyMember(patientId: string, input: FamilyMemberInput, ctx: RequestContext): Promise<FamilyMemberView> {
    const member = await this.prisma.$transaction(async (tx) => {
      // Lock the patient row so concurrent adds cannot exceed the cap.
      await tx.$queryRaw`SELECT id FROM patients WHERE id = ${patientId}::uuid FOR UPDATE`;
      const count = await tx.familyMember.count({ where: { patientId, deletedAt: null } });
      if (count >= MAX_FAMILY_MEMBERS) {
        throw new ConflictException({
          code: 'FAMILY_MEMBER_LIMIT',
          message: `You can add up to ${MAX_FAMILY_MEMBERS} family members.`,
        });
      }
      const created = await tx.familyMember.create({
        data: { patientId, ...(this.toData(input) as Required<Pick<FamilyMemberData, 'name' | 'relationship'>> & FamilyMemberData) },
      });
      await this.audit.record(
        {
          action: AuditAction.FAMILY_MEMBER_ADDED,
          actorRole: UserRole.PATIENT,
          actorId: patientId,
          targetType: 'FamilyMember',
          targetId: created.id,
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return created;
    });
    return toFamilyMemberView(member);
  }

  async updateFamilyMember(
    patientId: string,
    id: string,
    input: Partial<FamilyMemberInput>,
    ctx: RequestContext,
  ): Promise<FamilyMemberView> {
    // updateMany with the owner in the filter: one statement that cannot touch another patient's record.
    const { count } = await this.prisma.familyMember.updateMany({
      where: { id, patientId, deletedAt: null },
      data: this.toData(input),
    });
    if (count !== 1) throw familyMemberNotFound();
    await this.audit.recordSafely({
      action: AuditAction.FAMILY_MEMBER_UPDATED,
      actorRole: UserRole.PATIENT,
      actorId: patientId,
      targetType: 'FamilyMember',
      targetId: id,
      ipAddress: ctx.ipAddress,
    });
    return this.getFamilyMember(patientId, id);
  }

  /**
   * Remove a family member from the patient's list. Soft delete: past consultations still show who they were for,
   * and new consultations can no longer be started for them.
   */
  async removeFamilyMember(patientId: string, id: string, ctx: RequestContext): Promise<void> {
    const { count } = await this.prisma.familyMember.updateMany({
      where: { id, patientId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (count !== 1) throw familyMemberNotFound();
    await this.audit.recordSafely({
      action: AuditAction.FAMILY_MEMBER_REMOVED,
      actorRole: UserRole.PATIENT,
      actorId: patientId,
      targetType: 'FamilyMember',
      targetId: id,
      ipAddress: ctx.ipAddress,
    });
  }

  private toData(input: Partial<FamilyMemberInput>): FamilyMemberData {
    const data: FamilyMemberData = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.relationship !== undefined) data.relationship = input.relationship;
    if (input.dateOfBirth !== undefined) data.dateOfBirth = input.dateOfBirth ? new Date(`${input.dateOfBirth}T00:00:00Z`) : null;
    if (input.gender !== undefined) data.gender = input.gender;
    return data;
  }

}
