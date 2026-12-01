import type { PickerState } from "./academic";

/**
 * Persistência automática das ESCOLHAS do catálogo durante o cadastro (aluno/professor): só slugs
 * de disciplinas, níveis e especialidades — nenhum dado pessoal. Fica no sessionStorage, separada
 * por papel e por conta, e é apagada ao salvar o perfil e ao sair da conta.
 */
const PREFIX = "edusearch-catalog-draft:";
const keyOf = (role: "student" | "teacher", uid: string) => `${PREFIX}${role}:${uid}`;
const isSlugs = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string" && /^[a-z0-9-]{1,60}$/.test(x));

export function loadCatalogDraft(role: "student" | "teacher", uid: string): PickerState | null {
  if (!uid) return null;
  try {
    const raw = window.sessionStorage.getItem(keyOf(role, uid));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PickerState>;
    const levels = v.levels && typeof v.levels === "object" ? v.levels : {};
    if (!isSlugs(v.subjects) || !isSlugs(v.specialties ?? []) || !Object.values(levels).every(isSlugs)) return null;
    return { subjects: v.subjects, levels: levels as PickerState["levels"], specialties: v.specialties ?? [] };
  } catch {
    return null;
  }
}

export function saveCatalogDraft(role: "student" | "teacher", uid: string, state: PickerState): void {
  if (!uid) return;
  try {
    window.sessionStorage.setItem(keyOf(role, uid), JSON.stringify(state));
  } catch {
    /* armazenamento indisponível (modo privado): segue só em memória */
  }
}

/** Troca de conta (ou saída): remove rascunhos de qualquer conta que não seja a atual. */
export function clearForeignCatalogDrafts(currentUid: string | null): void {
  try {
    for (const k of Object.keys(window.sessionStorage)) {
      if (k.startsWith(PREFIX) && (!currentUid || !k.endsWith(`:${currentUid}`))) window.sessionStorage.removeItem(k);
    }
  } catch {
    /* ignora */
  }
}

export function clearCatalogDrafts(uid?: string): void {
  try {
    for (const k of Object.keys(window.sessionStorage)) {
      if (k.startsWith(PREFIX) && (!uid || k.endsWith(`:${uid}`))) window.sessionStorage.removeItem(k);
    }
  } catch {
    /* ignora */
  }
}
