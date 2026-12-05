/**
 * Regras puras da agenda real (Fase 3A). Sem React, sem armazenamento; testadas em
 * scripts/unit.test.mjs. Horários SEMPRE exibidos em America/Sao_Paulo (fuso da plataforma),
 * independentemente do fuso do aparelho.
 */

export const PLATFORM_TZ = "America/Sao_Paulo";

export type Weekday = "seg" | "ter" | "qua" | "qui" | "sex" | "sab" | "dom";
export const WEEKDAY_ORDER: Weekday[] = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"];
export const WEEKDAY_LABEL: Record<Weekday, string> = {
  seg: "Segunda",
  ter: "Terça",
  qua: "Quarta",
  qui: "Quinta",
  sex: "Sexta",
  sab: "Sábado",
  dom: "Domingo",
};

export type AvailabilityWindow = { weekday: Weekday; start: string; end: string };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

export function minutesOf(hhmm: string): number | null {
  if (!HHMM.test(hhmm)) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
}

/** Mesmas regras da API: início < fim, 15 em 15 minutos, sem sobreposição no mesmo dia. */
export function windowsIssue(windows: readonly AvailabilityWindow[]): string | null {
  if (windows.length > 28) return "Use no máximo 28 janelas.";
  const parsed = windows.map((w) => ({ w, s: minutesOf(w.start), e: minutesOf(w.end) }));
  for (const { w, s, e } of parsed) {
    if (s === null || e === null) return `${WEEKDAY_LABEL[w.weekday]}: use o formato HH:MM.`;
    if (e <= s) return `${WEEKDAY_LABEL[w.weekday]}: o fim precisa ser depois do início.`;
    if (s % 15 || e % 15) return `${WEEKDAY_LABEL[w.weekday]}: use horários de 15 em 15 minutos.`;
  }
  const sorted = [...parsed].sort(
    (a, b) => WEEKDAY_ORDER.indexOf(a.w.weekday) - WEEKDAY_ORDER.indexOf(b.w.weekday) || a.s! - b.s!,
  );
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    if (prev.w.weekday === cur.w.weekday && cur.s! < prev.e!) return `${WEEKDAY_LABEL[cur.w.weekday]}: há janelas sobrepostas.`;
  }
  return null;
}

const dayKeyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: PLATFORM_TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("pt-BR", { timeZone: PLATFORM_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayLabelFmt = new Intl.DateTimeFormat("pt-BR", { timeZone: PLATFORM_TZ, weekday: "long", day: "numeric", month: "long" });

/** "2026-12-02" no fuso da plataforma. */
export const dayKeyOf = (iso: string) => dayKeyFmt.format(new Date(iso));
/** "14:00" no fuso da plataforma. */
export const timeOf = (iso: string) => timeFmt.format(new Date(iso));
/** "quarta-feira, 2 de dezembro". */
export const dayLabelOf = (iso: string) => dayLabelFmt.format(new Date(iso));
/** "quarta-feira, 2 de dezembro · 14:00–15:00". */
export const lessonWhen = (startIso: string, endIso: string) => `${dayLabelOf(startIso)} · ${timeOf(startIso)}–${timeOf(endIso)}`;

const partsFmt = new Intl.DateTimeFormat("pt-BR", { timeZone: PLATFORM_TZ, weekday: "short", day: "numeric", month: "short" });

/** Partes para o bloco de data ("qua", "2", "dez"), sempre no fuso da plataforma. */
export function dateParts(iso: string): { weekday: string; day: string; month: string } {
  const get = (type: string) =>
    (partsFmt.formatToParts(new Date(iso)).find((p) => p.type === type)?.value ?? "").replace(".", "").toLowerCase();
  return { weekday: get("weekday"), day: get("day"), month: get("month") };
}

/** "quarta-feira, 2 de dezembro · 14:00" (fuso da plataforma); null sem horário. */
export function nextSlotLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  return `${dayLabelOf(iso)} · ${timeOf(iso)}`;
}

export type SlotItem = { iso: string; time: string };
export type SlotDay = { key: string; label: string; slots: SlotItem[] };

/** Agrupa inícios livres por dia (fuso da plataforma), em ordem. */
export function groupSlotsByDay(isos: readonly string[]): SlotDay[] {
  const days = new Map<string, SlotDay>();
  for (const iso of [...isos].sort()) {
    const key = dayKeyOf(iso);
    const day = days.get(key) ?? { key, label: dayLabelOf(iso), slots: [] };
    day.slots.push({ iso, time: timeOf(iso) });
    days.set(key, day);
  }
  return [...days.values()];
}

export type SlotPeriod = "manha" | "tarde" | "noite";
export const SLOT_PERIOD_LABEL: Record<SlotPeriod, string> = {
  manha: "Manhã",
  tarde: "Tarde",
  noite: "Noite",
};

/** Agrupa horários já filtrados para um dia no período de Brasília. */
export function groupSlotsByPeriod(slots: readonly SlotItem[]): Array<{ period: SlotPeriod; slots: SlotItem[] }> {
  const groups: Record<SlotPeriod, SlotItem[]> = { manha: [], tarde: [], noite: [] };
  for (const slot of slots) {
    const hour = Number(slot.time.slice(0, 2));
    const period: SlotPeriod = hour < 12 ? "manha" : hour < 18 ? "tarde" : "noite";
    groups[period].push(slot);
  }
  return (Object.keys(groups) as SlotPeriod[])
    .filter((period) => groups[period].length > 0)
    .map((period) => ({ period, slots: groups[period] }));
}

export type CalendarReturn = { kind: "code"; code: string; state: string } | { kind: "denied" } | { kind: "invalid" };

/** Lê o retorno do Google (?code&state ou ?error) sem confiar em nada além do formato. */
export function parseCalendarReturn(search: string): CalendarReturn {
  const p = new URLSearchParams(search);
  if (p.get("error")) return { kind: "denied" };
  const code = p.get("code") ?? "";
  const state = p.get("state") ?? "";
  if (code.length < 10 || code.length > 2048 || state.length < 20 || state.length > 2048) return { kind: "invalid" };
  return { kind: "code", code, state };
}

/** Só abre o Google se a URL de autorização for mesmo do Google (defesa contra resposta adulterada). */
export const isGoogleAuthorizationUrl = (url: string) => /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/.test(url);

/* --------------------------- horários extras e bloqueios (professor) --------------------------- */

export type ExceptionKind = "blocked" | "extra";
export type ExceptionDraft = { kind: ExceptionKind; startDate: string; startTime: string; endDate: string; endTime: string };

export const EXCEPTION_KIND_LABEL: Record<ExceptionKind, string> = { blocked: "Bloqueio", extra: "Horário extra" };

/**
 * "2026-12-20" + "08:00" no horário de Brasília → ISO com fuso. O Brasil não tem horário de verão
 * desde 2019, então -03:00 equivale a America/Sao_Paulo (mesma regra da API).
 */
export function saoPauloIso(date: string, time: string): string {
  return `${date}T${time === "24:00" ? "23:59" : time}:00-03:00`;
}

const MAX_BLOCK_MS = 31 * 86_400_000;
const MAX_EXTRA_MS = 12 * 3_600_000;
const MAX_AHEAD_MS = 120 * 86_400_000;

/** Mesmas regras da API e do banco; null = pode enviar. */
export function exceptionIssue(d: ExceptionDraft, now: Date = new Date()): string | null {
  const endDate = d.kind === "extra" ? d.startDate : d.endDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return "Informe a data.";
  const s = minutesOf(d.startTime);
  const e = minutesOf(d.endTime);
  if (s === null || e === null) return "Informe os horários.";
  if (s % 15 || e % 15) return "Use horários de 15 em 15 minutos.";
  const start = new Date(saoPauloIso(d.startDate, d.startTime)).getTime();
  const end = new Date(saoPauloIso(endDate, d.endTime)).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return "Data inválida.";
  if (end <= start) return "O fim precisa ser depois do início.";
  if (end <= now.getTime()) return "Escolha um período futuro.";
  if (start > now.getTime() + MAX_AHEAD_MS) return "Use datas dentro dos próximos 120 dias.";
  if (d.kind === "extra" && end - start > MAX_EXTRA_MS) return "Um horário extra pode ter até 12 horas.";
  if (d.kind === "blocked" && end - start > MAX_BLOCK_MS) return "Um bloqueio pode ter até 31 dias.";
  return null;
}

/** Corpo do POST /v1/me/availability/exceptions a partir do formulário. */
export function exceptionBody(d: ExceptionDraft, note: string) {
  const endDate = d.kind === "extra" ? d.startDate : d.endDate;
  const trimmed = note.trim();
  return {
    kind: d.kind,
    starts_at: saoPauloIso(d.startDate, d.startTime),
    ends_at: saoPauloIso(endDate, d.endTime),
    note: trimmed ? trimmed.slice(0, 120) : null,
  };
}

const shortDateFmt = new Intl.DateTimeFormat("pt-BR", { timeZone: PLATFORM_TZ, day: "2-digit", month: "2-digit" });

/** "sábado, 20 de dezembro · 08:00–12:00" ou, em dias diferentes, "20/12 08:00 → 23/12 18:00". */
export function exceptionWhen(startIso: string, endIso: string): string {
  if (dayKeyOf(startIso) === dayKeyOf(new Date(new Date(endIso).getTime() - 1).toISOString())) return lessonWhen(startIso, endIso);
  const short = (iso: string) => `${shortDateFmt.format(new Date(iso))} ${timeOf(iso)}`;
  return `${short(startIso)} → ${short(endIso)}`;
}

/* --------------------------------- formação verificada (público) --------------------------------- */

export type CredentialKind = "graduated" | "specialist" | "university_student" | "tutor";

/** Rótulo público da categoria do credenciamento aprovado. Formação em andamento nunca vira concluída. */
export const CREDENTIAL_LABEL: Record<CredentialKind, string> = {
  graduated: "Graduação concluída · verificada",
  specialist: "Especialização · verificada",
  university_student: "Graduação em andamento · verificada",
  tutor: "Tutor(a) · experiência verificada",
};
