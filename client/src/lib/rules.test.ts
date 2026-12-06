import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, acceptsNewConsultations, doctorCanAccess, doctorName, isMobile, rejectReason, testWindowExpired } from "./rules.ts";

const now = Date.parse("2026-01-20T00:00:00Z");
const ago = (d: number) => new Date(now - d * DAY).toISOString();

test("only trial and active doctors take new consultations", () => {
  assert.deepEqual((["TRIAL", "ACTIVE", "BUFFER", "HARD_PAUSED"] as const).map(acceptsNewConsultations), [true, true, false, false]);
});

test("doctor access ends 7 days after closure", () => {
  assert.equal(doctorCanAccess({ status: "CLOSED_DOCTOR", closedAt: ago(6) }, now), true);
  assert.equal(doctorCanAccess({ status: "CLOSED_DOCTOR", closedAt: ago(7) }, now), false);
});

test("test window expires only when every open request is overdue", () => {
  const req = (daysAgo: number) => ({ id: "t", tests: "x", requestedAt: ago(9), dueAt: ago(daysAgo) });
  assert.equal(testWindowExpired({ status: "AWAITING_RESULTS", tests: [req(1)] }, now), true);
  assert.equal(testWindowExpired({ status: "AWAITING_RESULTS", tests: [req(1), req(-1)] }, now), false);
  assert.equal(testWindowExpired({ status: "ACTIVE", tests: [req(1)] }, now), false);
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
