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
  assert.match(await responseError(Response.json({ code: "trust_credential_required" }, {status: 422})), /Central de credenciamento/);
  assert.match(await responseError(Response.json({ code: "teacher_transition_invalid" }, {status: 422})), /estado/);
  assert.match(await responseError(Response.json({ code: "validation_error", errors: [] }, {status: 422})), /3 a 500/);
  assert.match(await responseError(new Response("<html>bad gateway</html>", {status: 502})), /Tente novamente/);
  assert.match(await responseError(new Response("", {status: 403})), /permissão/);
});
import { canApprove, justificationOk, requirementSource } from "../src/credentialing-rules.ts";
test("credentialing approval needs every requirement, permission and a decidable state", () => {
  const base = { can_decide: true, permissions: { verify: true, approve: true, reject: true, suspend: true }, requirements: { complete: true, job_id: "j", items: [] } };
  assert.equal(canApprove(base), true);
  assert.equal(canApprove({ ...base, requirements: { ...base.requirements, complete: false } }), false);
  assert.equal(canApprove({ ...base, permissions: { ...base.permissions, approve: false } }), false);
  assert.equal(canApprove({ ...base, can_decide: false }), false);
});
test("requirement source distinguishes automated, human and pending evidence", () => {
  const item = { requirement: "identity.verified", human_reviewable: true, document_kind: "identity", automated_evidence_id: null, human_review_id: null, last_human_result: null, last_human_review_current: false, satisfied: false };
  assert.equal(requirementSource(item), "pending");
  assert.equal(requirementSource({ ...item, human_review_id: "r1", satisfied: true }), "human");
  assert.equal(requirementSource({ ...item, automated_evidence_id: 7, satisfied: true }), "automated");
});
test("human decisions require a 20-500 character justification", () => {
  assert.equal(justificationOk("curta demais"), false);
  assert.equal(justificationOk("  " + "a".repeat(20) + "  "), true);
  assert.equal(justificationOk("a".repeat(501)), false);
});
test("Trust V2 errors surface the server message and self-review is explicit", async () => {
  assert.equal(await responseError(Response.json({ code: "trust_approval_requirements_unmet", detail: "Ainda há requisitos sem evidência suficiente." }, { status: 422 })), "Ainda há requisitos sem evidência suficiente.");
  assert.match(await responseError(Response.json({ code: "trust_self_review_forbidden", detail: "x" }, { status: 403 })), /próprio credenciamento/);
});
