import type { DayPeriod, Difficulty, FinancialStatus, LessonStatus, Level, Methodology, PaymentStatus } from "./api/types";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatMoney = (cents: number) => brl.format(cents / 100);

const dateLong = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" });
const dateShort = new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "2-digit", month: "short" });
const dayMonth = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit" });
const time = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const formatDateLong = (iso: string) => cap(dateLong.format(new Date(iso)));
export const formatDateShort = (iso: string) => cap(dateShort.format(new Date(iso)).replace(/\./g, ""));
export const formatDayMonth = (iso: string) => dayMonth.format(new Date(iso));
export const formatTime = (iso: string) => time.format(new Date(iso));
export const formatTimeRange = (start: string, end: string) => `${formatTime(start)} – ${formatTime(end)}`;

export function formatMinutes(total: number) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export const LEVEL_LABELS: Record<Level, string> = {
  fundamental: "Ensino fundamental",
  medio: "Ensino médio",
  tecnico: "Ensino técnico",
  "pre-vestibular": "Pré-vestibular / ENEM",
  graduacao: "Graduação",
  "pos-graduacao": "Pós-graduação",
  concursos: "Concursos",
  livre: "Curso livre",
};

export const METHODOLOGY_LABELS: Record<Methodology, string> = {
  pratica: "Aulas práticas",
  teorica: "Base teórica",
  exercicios: "Resolução de exercícios",
  conversacao: "Conversação",
  projetos: "Projetos",
};

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  base: "Falta de base no conteúdo",
  exercicios: "Resolver exercícios e provas",
  pratica: "Aplicar na prática",
  fala: "Falar e me expressar",
  organizacao: "Organizar os estudos",
};

export const PERIOD_LABELS: Record<DayPeriod, string> = {
  manha: "Manhã",
  tarde: "Tarde",
  noite: "Noite",
};

export const STATUS_LABELS: Record<LessonStatus, string> = {
  pending_payment: "Aguardando pagamento",
  scheduled: "Confirmada",
  completed: "Concluída",
  cancelled: "Cancelada",
};

export const PAYMENT_LABELS: Record<PaymentStatus, string> = {
  creating: "Criando cobrança",
  pending: "Aguardando pagamento",
  processing: "Em processamento",
  confirmed: "Pagamento confirmado",
  expired: "Cobrança expirada",
  cancelled: "Cobrança cancelada",
  failed: "Falha no pagamento",
};

export const FINANCIAL_LABELS: Record<FinancialStatus, string> = {
  awaiting_payment: "Aguardando pagamento",
  confirmed: "Pagamento confirmado",
  cancelled: "Cancelada sem cobrança",
  cancelled_after_payment: "Cancelada após pagamento",
};

export const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"] as const;

export const options = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));
