-- RET-11 audit retention (client delegation 2026-12-05). The audit log stays append-only, with ONE exception: the
-- retention job may delete entries that are at least 365 days old (DPDP Rules 2025 r.8(3) floor), and only inside a
-- transaction that has set app.audit_prune = 'on'. UPDATE is never allowed; younger rows can never be deleted.
CREATE OR REPLACE FUNCTION audit_logs_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND current_setting('app.audit_prune', true) = 'on'
     AND OLD."created_at" < (now() - interval '365 days') THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER "audit_logs_append_only" ON "audit_logs";
CREATE TRIGGER "audit_logs_append_only"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_guard();
