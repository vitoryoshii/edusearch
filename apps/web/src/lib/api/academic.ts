import { apiRequest } from "./client";
import type { Level } from "./types";

/**
 * Catálogo Acadêmico (público): GET /v1/catalog*, revalidado pelo servidor via ETag (versão do
 * catálogo). Sugestões de disciplina exigem sessão. Contrato: docs/academic-catalog.md
 */

export type AcademicSubject = {
  slug: string;
  name: string;
  category?: string | null;
  category_name?: string | null;
  /** Sinônimo que casou com a busca (ex.: "Cálculo I" → Cálculo Diferencial e Integral). */
  matched_alias?: string | null;
  /** Especialidade que casou com a busca (ex.: "TOEFL" → Inglês). */
  matched_specialty?: string | null;
};

export type AcademicCategory = { slug: string; name: string; description: string | null; subject_count: number; subjects: AcademicSubject[] };

export type AcademicTree = {
  version: number;
  categories: AcademicCategory[];
  levels: { code: Level; name: string }[];
  goals: { slug: string; name: string }[];
};

export type Page<T> = { items: T[]; total: number; limit: number; offset: number };

export type AcademicSpecialty = { slug: string; name: string; subject: string | null };

export type SubjectRequest = {
  id: string;
  name: string;
  status: "pending" | "approved" | "rejected" | "duplicate";
  resolved_subject: string | null;
  created_at: string;
  resolved_at: string | null;
};

const qs = (params: Record<string, string | number | boolean | undefined>) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();

export const academicApi = {
  /** Só categorias com contagem: as disciplinas carregam sob demanda, por categoria. */
  tree: (signal?: AbortSignal) => apiRequest<AcademicTree>("/v1/catalog?include_subjects=false", { signal }),
  searchSubjects: (q: string, opts: { category?: string; limit?: number; offset?: number } = {}, signal?: AbortSignal) =>
    apiRequest<Page<AcademicSubject>>(`/v1/catalog/subjects?${qs({ q, category: opts.category, limit: opts.limit ?? 20, offset: opts.offset ?? 0 })}`, { signal }),
  specialties: (subjects: readonly string[], signal?: AbortSignal) =>
    apiRequest<Page<AcademicSpecialty>>(`/v1/catalog/specialties?${qs({ subjects: [...subjects].sort().join(","), limit: 100 })}`, { signal }),
  requestSubject: (body: { name: string; category?: string | null; note?: string | null }) =>
    apiRequest<SubjectRequest>("/v1/catalog/subject-requests", { method: "POST", body }),
  mySubjectRequests: (signal?: AbortSignal) => apiRequest<SubjectRequest[]>("/v1/me/subject-requests", { signal }),
};
