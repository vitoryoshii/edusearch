/**
 * Smart Match Engine V1 (GET /v1/match/teachers): recomendação DETERMINÍSTICA e explicada.
 * A nota (0–100), os pesos e os motivos vêm do servidor; o app só exibe.
 */
import { apiRequest } from "./client";
import { matchSearch } from "../matching";

export type MatchLevel = "fundamental" | "medio" | "tecnico" | "pre-vestibular" | "graduacao" | "pos-graduacao" | "concursos" | "livre";
export type MatchModality = "online" | "presencial" | "hibrido";
export type MatchWeekday = "seg" | "ter" | "qua" | "qui" | "sex" | "sab" | "dom";
export type MatchPeriod = "manha" | "tarde" | "noite";

export type MatchQuery = {
  subject: string;
  level?: MatchLevel | null;
  budget_max_cents?: number | null;
  modality?: MatchModality | null;
  weekdays?: MatchWeekday[];
  periods?: MatchPeriod[];
  use_profile?: boolean;
};

export type MatchResult = {
  teacher: {
    id: string;
    display_name: string;
    avatar_url: string | null;
    headline: string | null;
    modality: string | null;
    experience: string | null;
    price_cents: number;
    lesson_durations_minutes: number[];
  };
  score: number;
  breakdown: Record<"subject" | "availability" | "budget" | "experience" | "modality", number>;
  reasons: string[];
  next_slot: string | null;
};

export type MatchOut = {
  model_version: string;
  weights: Record<string, number>;
  criteria: {
    subject: string;
    level: MatchLevel | null;
    budget_max_cents: number | null;
    modality: MatchModality | null;
    weekdays: MatchWeekday[];
    periods: MatchPeriod[];
    from_profile: string[];
  };
  results: MatchResult[];
  total_candidates: number;
  suggestions: string[];
};

export const matchingApi = {
  teachers: (q: MatchQuery, signal?: AbortSignal) => apiRequest<MatchOut>(`/v1/match/teachers?${matchSearch(q)}`, { signal }),
};

export const BREAKDOWN_LABELS: Record<keyof MatchResult["breakdown"], string> = {
  subject: "Disciplina",
  availability: "Disponibilidade",
  budget: "Orçamento",
  experience: "Experiência",
  modality: "Modalidade",
};
