/** Documentos jurídicos: versões vigentes, pendências (inclusive reaceite) e aceite registrado. */
import { apiRequest } from "./client";

export type LegalDocument =
  | "termos-de-uso"
  | "politica-de-privacidade"
  | "politica-de-cookies"
  | "termos-do-professor"
  | "cancelamento-reembolso"
  | "protecao-de-aula"
  | "diretrizes-da-comunidade";

export type AcceptanceContext = "signup" | "student_onboarding" | "teacher_onboarding" | "credentialing" | "booking" | "reacceptance" | "account";

export type LegalVersion = {
  id: string;
  document: LegalDocument;
  title: string;
  url: string;
  version: string;
  status: "candidate" | "current" | "superseded";
  audience: "all" | "student" | "teacher";
  acceptance_kind: "accept" | "acknowledge" | "informative";
  requires_reacceptance: boolean;
  summary: string;
  effective_at: string | null;
};

export type LegalAcceptance = {
  id: string;
  document: LegalDocument;
  version: string;
  acceptance_kind: "accept" | "acknowledge";
  context: AcceptanceContext;
  accepted_at: string;
};

export type MyLegal = { current: LegalVersion[]; pending: LegalVersion[]; acceptances: LegalAcceptance[] };

export const legalApi = {
  mine: (signal?: AbortSignal) => apiRequest<MyLegal>("/v1/me/legal", { signal }),
  accept: (documents: LegalDocument[], context: AcceptanceContext) =>
    apiRequest<MyLegal>("/v1/me/legal/acceptances", { method: "POST", body: { documents, context } }),
};
