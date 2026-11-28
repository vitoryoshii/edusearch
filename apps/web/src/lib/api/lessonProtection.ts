/**
 * Proteção de Aula EduSearch (Lesson Protection Engine). Todas as regras e prazos vêm do servidor:
 * o app só exibe o estado e as ações que a API diz estarem disponíveis agora.
 */
import { apiRequest } from "./client";

export type DeliveryStatus =
  | "scheduled"
  | "in_progress"
  | "awaiting_confirmation"
  | "completed"
  | "not_held"
  | "disputed"
  | "cancelled";

export type EarningState = "pending_completion" | "blocked" | "eligible" | "refunded";

export type DisputeReason = "teacher_absent" | "student_absent" | "lesson_incomplete" | "technical_issue" | "quality" | "other";

export type ProtectionEvent = {
  event: string;
  actor_kind: "student" | "teacher" | "service" | "admin";
  detail: Record<string, unknown>;
  created_at: string;
};

export type LessonProtection = {
  lesson_id: string;
  role: "teacher" | "student";
  delivery_status: DeliveryStatus;
  outcome_reason: string | null;
  starts_at: string;
  ends_at: string;
  policy: { version: string; early_checkin_minutes: number; checkin_tolerance_minutes: number; contest_window_hours: number };
  checkin_opens_at: string;
  contest_deadline: string;
  teacher_checked_in_at: string | null;
  student_checked_in_at: string | null;
  teacher_reported_at: string | null;
  student_confirmed_at: string | null;
  completed_at: string | null;
  resolution_justification: string | null;
  dispute: {
    id: string;
    status: "open" | "resolved";
    reason: DisputeReason;
    opened_by_role: "teacher" | "student";
    description: string;
    counter_statement: string | null;
    resolution: "release_to_teacher" | "refund_due" | "rescheduled" | null;
    resolution_justification: string | null;
    created_at: string;
    resolved_at: string | null;
  } | null;
  reschedule: { id: string; proposed_by_role: "teacher" | "student"; new_starts_at: string; new_ends_at: string; can_answer: boolean } | null;
  earning: { amount_cents: number; state: EarningState; eligible_at: string | null } | null;
  notes: { topics: string[]; notes: string | null; student_consent: boolean } | null;
  actions: {
    check_in: boolean;
    report_completion: boolean;
    confirm_completion: boolean;
    report_absence: boolean;
    dispute: boolean;
    respond_dispute: boolean;
    propose_reschedule: boolean;
  };
  events: ProtectionEvent[];
};

export type LessonEarnings = {
  environment: "sandbox" | "production";
  pending_completion_cents: number;
  blocked_cents: number;
  eligible_cents: number;
  refunded_cents: number;
  withdrawn_cents: number;
  withdrawal_pending_cents: number;
  available_to_withdraw_cents: number;
  withdrawals_enabled: boolean;
};

const path = (id: string, suffix = "") => `/v1/lessons/${encodeURIComponent(id)}${suffix}`;

export const lessonProtectionApi = {
  get: (id: string, signal?: AbortSignal) => apiRequest<LessonProtection>(path(id, "/protection"), { signal }),
  checkIn: (id: string) => apiRequest<LessonProtection>(path(id, "/check-in"), { method: "POST" }),
  reportCompletion: (id: string, body: { topics: string[]; notes: string | null }) =>
    apiRequest<LessonProtection>(path(id, "/completion-report"), { method: "POST", body }),
  confirm: (id: string, learningConsent: boolean) =>
    apiRequest<LessonProtection>(path(id, "/confirm"), { method: "POST", body: { learning_consent: learningConsent } }),
  dispute: (id: string, body: { reason: DisputeReason; description: string }) =>
    apiRequest<LessonProtection>(path(id, "/disputes"), { method: "POST", body }),
  respond: (id: string, statement: string) =>
    apiRequest<LessonProtection>(path(id, "/disputes/response"), { method: "POST", body: { statement } }),
  proposeReschedule: (id: string, startsAt: string) =>
    apiRequest<LessonProtection>(path(id, "/reschedule"), { method: "POST", body: { starts_at: startsAt } }),
  answerReschedule: (id: string, requestId: string, accept: boolean) =>
    apiRequest<LessonProtection>(path(id, `/reschedule/${encodeURIComponent(requestId)}`), { method: "POST", body: { accept } }),
  earnings: (signal?: AbortSignal) => apiRequest<LessonEarnings>("/v1/me/lesson-earnings", { signal }),
};
