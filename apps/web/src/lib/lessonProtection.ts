/**
 * Regras de apresentação da Proteção de Aula (puras; testadas em scripts/unit.test.mjs).
 * Nenhuma regra de negócio é decidida aqui: prazos e ações permitidas vêm da API.
 */
import type { DeliveryStatus, DisputeReason, EarningState, LessonProtection, ProtectionEvent } from "./api/lessonProtection";

type Tone = "neutral" | "primary" | "success" | "warning" | "danger";

export const DELIVERY_META: Record<DeliveryStatus, { label: string; tone: Tone; description: string }> = {
  scheduled: { label: "Aula agendada", tone: "primary", description: "Pagamento confirmado. Faça o check-in perto do horário da aula." },
  in_progress: { label: "Aula em andamento", tone: "primary", description: "O professor já registrou presença." },
  awaiting_confirmation: {
    label: "Aguardando confirmação",
    tone: "warning",
    description: "A aula terminou. O valor do professor só é liberado após a confirmação do aluno ou a comprovação completa.",
  },
  completed: { label: "Aula concluída", tone: "success", description: "Realização confirmada." },
  not_held: { label: "Aula não realizada", tone: "danger", description: "Registramos a não realização. A equipe EduSearch analisa o caso." },
  disputed: { label: "Aula contestada", tone: "warning", description: "Contestação em análise pela equipe EduSearch." },
  cancelled: { label: "Aula cancelada", tone: "neutral", description: "A aula foi cancelada." },
};

export const EARNING_META: Record<EarningState, { label: string; tone: Tone }> = {
  pending_completion: { label: "Pendente de conclusão", tone: "warning" },
  blocked: { label: "Bloqueado", tone: "danger" },
  eligible: { label: "Elegível para saque", tone: "success" },
  refunded: { label: "Reembolsado ao aluno", tone: "neutral" },
};

const REASON_LABELS: Record<DisputeReason, string> = {
  teacher_absent: "O professor não compareceu",
  student_absent: "O aluno não compareceu",
  lesson_incomplete: "A aula não foi concluída",
  technical_issue: "Problema técnico impediu a aula",
  quality: "O conteúdo combinado não foi entregue",
  other: "Outro motivo",
};

export function reasonLabel(reason: DisputeReason): string {
  return REASON_LABELS[reason];
}

/** Motivos que cada papel pode informar (ausência é sempre da OUTRA parte). */
export function disputeReasons(role: "teacher" | "student", absence: boolean): DisputeReason[] {
  if (absence) return [role === "student" ? "teacher_absent" : "student_absent"];
  return ["lesson_incomplete", "technical_issue", "quality", "other"];
}

export const OUTCOME_LABELS: Record<string, string> = {
  student_confirmed: "Confirmada pelo aluno",
  evidence_window_elapsed: "Concluída com check-in dos dois, relato do professor e prazo de contestação encerrado",
  teacher_no_show: "Professor ausente (sem check-in até o fim da tolerância)",
  student_no_show: "Aluno ausente (sem check-in até o fim da tolerância)",
  admin_release: "Resolvida pela equipe EduSearch: aula considerada realizada",
  admin_refund_due: "Resolvida pela equipe EduSearch: reembolso devido ao aluno",
  lesson_cancelled: "Aula cancelada",
};

const EVENT_LABELS: Record<string, string> = {
  "protection.started": "Proteção de Aula iniciada",
  "attendance.checked_in": "Check-in registrado",
  "lesson.in_progress": "Aula em andamento",
  "lesson.awaiting_confirmation": "Aula terminou: aguardando confirmação",
  "lesson.completion_reported": "Professor informou a conclusão",
  "lesson.completed": "Aula concluída",
  "lesson.cancelled": "Aula cancelada",
  "dispute.opened": "Contestação aberta",
  "dispute.responded": "Resposta à contestação registrada",
  "dispute.resolved": "Contestação resolvida",
  "reschedule.proposed": "Novo horário proposto",
  "reschedule.accepted": "Novo horário aceito",
  "reschedule.declined": "Novo horário recusado",
};

const ACTOR_LABELS: Record<ProtectionEvent["actor_kind"], string> = {
  student: "Aluno",
  teacher: "Professor",
  service: "EduSearch (automático)",
  admin: "Equipe EduSearch",
};

export function eventLabel(e: ProtectionEvent): string {
  const base = EVENT_LABELS[e.event] ?? "Atualização";
  if (e.event === "attendance.checked_in" && e.detail.late === true) return `${base} (após a tolerância)`;
  return base;
}

export function actorLabel(kind: ProtectionEvent["actor_kind"]): string {
  return ACTOR_LABELS[kind];
}

export type Step = { key: string; label: string; done: boolean; current: boolean };

/** Linha do tempo honesta: cada passo só aparece como feito quando o servidor registrou o fato. */
export function protectionSteps(p: Pick<LessonProtection, "delivery_status" | "teacher_checked_in_at" | "student_checked_in_at" | "teacher_reported_at" | "completed_at">): Step[] {
  const done = {
    paid: true,
    teacher: !!p.teacher_checked_in_at,
    student: !!p.student_checked_in_at,
    report: !!p.teacher_reported_at,
    completed: p.delivery_status === "completed",
  };
  const steps: Omit<Step, "current">[] = [
    { key: "paid", label: "Pagamento confirmado", done: done.paid },
    { key: "teacher", label: "Check-in do professor", done: done.teacher },
    { key: "student", label: "Check-in do aluno", done: done.student },
    { key: "report", label: "Conclusão informada pelo professor", done: done.report },
    { key: "completed", label: "Aula concluída", done: done.completed },
  ];
  const firstOpen = steps.findIndex((s) => !s.done);
  const open = ["cancelled", "not_held", "disputed"].includes(p.delivery_status) ? -1 : firstOpen;
  return steps.map((s, i) => ({ ...s, current: i === open }));
}

/** Prazo de contestação formatado em horas restantes (sem arredondar para cima). */
export function hoursLeft(deadlineIso: string, now = Date.now()): number {
  return Math.max(0, Math.floor((new Date(deadlineIso).getTime() - now) / 3_600_000));
}

export function parseTopics(text: string): string[] {
  return text
    .split(/\n|;/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 20)
    .map((t) => t.slice(0, 120));
}
