/** Learning Space V1 (GET /v1/me/learning e checklist). Só dados reais do aluno; sem IA. */
import { apiRequest } from "./client";

export type CompletedLesson = {
  lesson_id: string;
  subject: string;
  subject_name: string;
  teacher_name: string | null;
  starts_at: string;
  ends_at: string;
  completed_at: string | null;
  topics: string[];
  teacher_notes: string | null;
  learning_consent: boolean;
};
export type StudyItem = { id: string; title: string; subject: string | null; lesson_id: string | null; done: boolean; done_at: string | null; created_at: string };
export type Learning = {
  goal: string | null;
  preferred_weekdays: string[];
  preferred_periods: string[];
  progress: {
    lessons_completed: number;
    minutes_studied: number;
    distinct_topics: number;
    items_done: number;
    items_total: number;
    by_subject: { subject: string; subject_name: string; lessons_completed: number; minutes_studied: number; topics: string[] }[];
  };
  completed: CompletedLesson[];
  upcoming: { lesson_id: string; subject_name: string; teacher_name: string | null; starts_at: string; ends_at: string }[];
  plan: { day: string; weekday: string; period: "manha" | "tarde" | "noite"; focus: string }[];
  items: StudyItem[];
};

export const learningApi = {
  get: (signal?: AbortSignal) => apiRequest<Learning>("/v1/me/learning", { signal }),
  addItem: (body: { title: string; subject?: string | null; lesson_id?: string | null }) =>
    apiRequest<StudyItem>("/v1/me/study-items", { method: "POST", body }),
  setDone: (id: string, done: boolean) => apiRequest<StudyItem>(`/v1/me/study-items/${encodeURIComponent(id)}`, { method: "PUT", body: { done } }),
  remove: (id: string) => apiRequest<void>(`/v1/me/study-items/${encodeURIComponent(id)}`, { method: "DELETE" }),
};
