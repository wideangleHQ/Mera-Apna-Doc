import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { PolicySettings, RetentionPolicy, buildRetentionPolicies, validatePolicies } from './retention-policies';

/**
 * Serves the retention catalogue. Policies are deployment-controlled (code + validated environment), never edited
 * through the API, so a policy change is always a reviewed release — no silent recalculation of past decisions.
 * Each deletion record stores the policy version and parameters that applied to it.
 */
@Injectable()
export class RetentionPolicyService implements OnModuleInit {
  private readonly settings: PolicySettings;
  private readonly catalogue: RetentionPolicy[];

  constructor(config: ConfigService<Env, true>) {
    this.settings = {
      mediaDeletionEnabled: config.get('RETENTION_MEDIA_DELETION_ENABLED', { infer: true }),
      mediaDeleteAfterDays: config.get('RETENTION_MEDIA_DELETE_AFTER_DAYS', { infer: true }),
      doctorAfterClosureDays: config.get('DOCTOR_CLOSED_VISIBILITY_DAYS', { infer: true }),
      patientGeneratedDays: config.get('PATIENT_GENERATED_DOCUMENT_ACCESS_DAYS', { infer: true }),
      doctorDocumentDeletionEnabled: config.get('RETENTION_DOCTOR_DOCUMENT_DELETION_ENABLED', { infer: true }),
      auditRetentionDays: config.get('AUDIT_LOG_RETENTION_DAYS', { infer: true }),
      timeZone: config.get('DAY_BOUNDARY_TIMEZONE', { infer: true }),
      monthlyReportsEnabled: config.get('MONTHLY_REPORT_TRIGGER_ENABLED', { infer: true }),
      reportTimeZone: config.get('JOBS_TIMEZONE', { infer: true }),
    };
    this.catalogue = buildRetentionPolicies(this.settings);
  }

  onModuleInit(): void {
    const issues = validatePolicies(this.catalogue, this.settings);
    if (issues.length) throw new Error(`Invalid retention policies:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
  }

  all(): RetentionPolicy[] {
    return this.catalogue;
  }

  find(id: string): RetentionPolicy | undefined {
    return this.catalogue.find((p) => p.id === id);
  }

  get(id: string): RetentionPolicy {
    const p = this.find(id);
    if (!p) throw new NotFoundException({ code: 'RETENTION_POLICY_NOT_FOUND', message: 'No such retention policy' });
    return p;
  }

  get settingsView(): Readonly<PolicySettings> {
    return this.settings;
  }

  /** Policies that may delete files automatically right now. */
  activeDeletionPolicies(): RetentionPolicy[] {
    return this.catalogue.filter((p) => p.deletionEnabled && p.deletion.kind === 'DELETE_FILE');
  }

  /** Parameters recorded with each deletion decision. */
  parametersOf(p: RetentionPolicy): Record<string, unknown> {
    if (p.deletion.kind === 'DELETE_FILE') {
      return { afterDays: p.deletion.afterDays, referenceEvent: p.deletion.referenceEvent, dayBoundary: `calendar day, ${this.settings.timeZone}`, doctorAfterClosureDays: this.settings.doctorAfterClosureDays };
    }
    return p.deletion.kind === 'PRUNE_RECORDS' ? { kind: p.deletion.kind, afterDays: p.deletion.afterDays } : { kind: p.deletion.kind };
  }
}
