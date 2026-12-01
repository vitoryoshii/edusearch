import assert from "node:assert/strict";
import { test } from "node:test";
import { teacherActions, justificationValid, responseError } from "../src/operations.ts";
test("approval requires server eligibility and approved Trust evidence", () => {
  const pending = { account_status: "active", verification_status: "pending", credential_status: "draft" };
  assert.deepEqual(teacherActions(pending), ["reject", "suspend"]);
  assert.deepEqual(teacherActions({ ...pending, credential_status: "approved", can_approve: false }), ["reject", "suspend"]);
  assert.deepEqual(teacherActions({ ...pending, credential_status: "approved", can_approve: true }), ["approve", "reject", "suspend"]);
  assert.deepEqual(teacherActions({ ...pending, account_status: "suspended" }), ["reactivate"]);
  assert.deepEqual(teacherActions({ ...pending, account_status: "onboarding" }), ["reject"]);
});
test("justification matches the Pydantic contract after trimming", () => {
  assert.equal(justificationValid("  a "), false);
  assert.equal(justificationValid("  abc  "), true);
  assert.equal(justificationValid("a".repeat(500)), true);
  assert.equal(justificationValid("a".repeat(501)), false);
});
test("422 distinguishes missing evidence from validation and stale states", async () => {
  assert.match(await responseError(Response.json({ code: "trust_credential_required" }, {status: 422})), /Trust Engine/);
  assert.match(await responseError(Response.json({ code: "teacher_transition_invalid" }, {status: 422})), /estado/);
  assert.match(await responseError(Response.json({ code: "validation_error", errors: [] }, {status: 422})), /3 a 500/);
  assert.match(await responseError(new Response("<html>bad gateway</html>", {status: 502})), /Tente novamente/);
  assert.match(await responseError(new Response("", {status: 403})), /permissão/);
});
