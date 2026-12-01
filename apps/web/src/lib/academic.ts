import type { AcademicCategory, AcademicSpecialty } from "./api/academic";
import type { Level } from "./api/types";

/**
 * Regras puras do seletor de disciplinas (testadas em scripts/unit.test.mjs).
 * A busca "oficial" é do servidor (sinônimos, sem acentos); estas funções cobrem o modo prévia e a
 * coerência do rascunho (remover disciplina remove seus níveis e especialidades).
 */

export const MAX_SUBJECTS = 20;
export const MAX_SPECIALTIES = 30;

/** "Matemática  Básica" → "matematica basica" (como private.catalog_key no banco). */
export const catalogKey = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");

/** Filtra as categorias pelo termo (modo prévia, sem API). Mantém só categorias com resultado. */
export function filterCategories(categories: readonly AcademicCategory[], term: string): AcademicCategory[] {
  const key = catalogKey(term);
  if (!key) return [...categories];
  return categories
    .map((c) => ({ ...c, subjects: c.subjects.filter((s) => catalogKey(s.name).includes(key) || s.slug.includes(key)) }))
    .filter((c) => c.subjects.length > 0);
}

export type PickerState = {
  subjects: string[];
  levels: Record<string, Level[]>;
  specialties: string[];
};

/** Liga/desliga uma disciplina. Ao remover, some com seus níveis e especialidades ligadas a ela. */
export function toggleSubject(state: PickerState, slug: string, specialtyIndex: ReadonlyMap<string, string | null>): PickerState {
  if (state.subjects.includes(slug)) {
    const { [slug]: _removed, ...levels } = state.levels;
    return {
      subjects: state.subjects.filter((s) => s !== slug),
      levels,
      specialties: state.specialties.filter((sp) => specialtyIndex.get(sp) !== slug),
    };
  }
  if (state.subjects.length >= MAX_SUBJECTS) return state;
  return { ...state, subjects: [...state.subjects, slug] };
}

export function toggleLevel(state: PickerState, subject: string, level: Level): PickerState {
  const current = state.levels[subject] ?? [];
  const next = current.includes(level) ? current.filter((l) => l !== level) : [...current, level];
  const levels = { ...state.levels };
  if (next.length) levels[subject] = next;
  else delete levels[subject];
  return { ...state, levels };
}

export function toggleSpecialty(state: PickerState, slug: string): PickerState {
  if (state.specialties.includes(slug)) return { ...state, specialties: state.specialties.filter((s) => s !== slug) };
  if (state.specialties.length >= MAX_SPECIALTIES) return state;
  return { ...state, specialties: [...state.specialties, slug] };
}

/** Especialidades agrupadas: gerais primeiro, depois por disciplina escolhida (na ordem escolhida). */
export function groupSpecialties(items: readonly AcademicSpecialty[], subjects: readonly string[]) {
  const general = items.filter((i) => i.subject === null);
  const bySubject = subjects
    .map((s) => ({ subject: s, items: items.filter((i) => i.subject === s) }))
    .filter((g) => g.items.length > 0);
  return { general, bySubject };
}
