import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, acceptsNewConsultations, doctorCanAccess, doctorName, hasClinicOrPersonal, isMobile, rejectReason } from "./rules.ts";

test("profile needs clinic details or personal details; blanks do not count", () => {
  const p = { clinicName: "", clinicAddress: "", dateOfBirth: "", gender: "" };
  assert.equal(hasClinicOrPersonal(p), false);
  assert.equal(hasClinicOrPersonal({ ...p, clinicName: "A", clinicAddress: "   " }), false);
  assert.equal(hasClinicOrPersonal({ ...p, clinicName: "A", clinicAddress: "B" }), true);
  assert.equal(hasClinicOrPersonal({ ...p, dateOfBirth: "1980-01-01", gender: "MALE" }), true);
});

const now = Date.parse("2026-01-20T00:00:00Z");
const ago = (d: number) => new Date(now - d * DAY).toISOString();

test("only trial and active doctors take new consultations", () => {
  assert.deepEqual((["TRIAL", "ACTIVE", "BUFFER", "HARD_PAUSED"] as const).map(acceptsNewConsultations), [true, true, false, false]);
});

test("doctor access ends 7 days after closure", () => {
  assert.equal(doctorCanAccess({ status: "CLOSED_DOCTOR", closedAt: ago(6) }, now), true);
  assert.equal(doctorCanAccess({ status: "CLOSED_DOCTOR", closedAt: ago(7) }, now), false);
});

test("uploads: video and unknown types rejected", () => {
  const check = (type: string) => rejectReason({ name: "a", size: 1, type });
  assert.ok(check("video/mp4"));
  assert.ok(check("application/zip"));
  assert.equal(check("application/pdf"), null);
});

test("doctor prefix appears once; mobile formats", () => {
  assert.equal(doctorName("Dr. Asha Verma"), "Dr. Asha Verma");
  assert.equal(doctorName("Asha Verma"), "Dr. Asha Verma");
  assert.equal(isMobile("+91 98765 43210"), true);
  assert.equal(isMobile("12345"), false);
});
