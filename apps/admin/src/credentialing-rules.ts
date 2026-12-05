/** Regras puras da Central de credenciamento (sem JSX: testáveis em Node). */

export type Row = Record<string, unknown>;
export type Requirement = {
  requirement: string;
  human_reviewable: boolean;
  document_kind: string | null;
  automated_evidence_id: number | null;
  human_review_id: string | null;
  last_human_result: string | null;
  last_human_review_current: boolean;
  satisfied: boolean;
};
export type HumanRule = { requirement: string; document_kind: string; allowed_methods: string[]; required_checks: string[] };
export type Dossier = {
  teacher_id: string;
  teacher_name: string;
  account_status: string;
  credential_status: string;
  profile: Row & { subjects: string[] };
  documents_current: Row[];
  requirements: { complete: boolean; job_id: string | null; items: Requirement[] };
  human_rules: HumanRule[];
  human_reviews: Row[];
  history: Row[];
  can_review: boolean;
  can_decide: boolean;
  can_revoke: boolean;
  permissions: { verify: boolean; approve: boolean; reject: boolean; suspend: boolean };
  require_distinct_approver: boolean;
};
export type Queue = { total: number; items: Row[] };
export type Decision = "approve" | "request-changes" | "reject" | "revoke";

export const FILTERS = [
  ["awaiting", "Aguardando revisão"],
  ["processing", "Em processamento automático"],
  ["changes_requested", "Correção solicitada"],
  ["approved", "Aprovados"],
  ["rejected", "Não aprovados"],
  ["suspended", "Suspensos/revogados"],
  ["all", "Todos (exceto rascunhos)"],
] as const;

export const REQUIREMENT_LABEL: Record<string, string> = {
  "registration.terms_current": "Termos vigentes aceitos",
  "registration.profile_complete": "Cadastro profissional completo",
  "registration.adult": "Maioridade declarada",
  "document.identity_valid": "Arquivo de identidade íntegro",
  "document.academic_valid": "Arquivo de formação íntegro",
  "identity.verified": "Identidade verificada",
  "academic.issuer_verified": "Formação confirmada na fonte",
};
export const METHOD_LABEL: Record<string, string> = {
  document_examination: "Exame documental pelo revisor",
  official_public_registry: "Registro público oficial",
  institution_confirmation: "Confirmação pela instituição",
  digital_certificate: "Certificado digital verificável",
};
export const CHECK_LABEL: Record<string, string> = {
  name_matches_profile: "Nome confere com o cadastro",
  document_authentic_features: "Elementos de autenticidade presentes",
  document_valid: "Documento dentro da validade",
  no_tampering_signs: "Sem sinais de adulteração",
  holder_matches_identity: "Titular confere com a identidade verificada",
  institution_recognized: "Instituição reconhecida",
  qualification_matches_declaration: "Formação confere com a declarada",
  source_confirms_record: "A fonte confirma o registro",
};
export const CHANGE_REASONS: Record<string, string> = {
  "document.identity_unreadable": "Documento de identidade ilegível",
  "document.identity_mismatch": "Identidade não confere com o cadastro",
  "document.identity_expired": "Documento de identidade vencido",
  "document.academic_unreadable": "Comprovante de formação ilegível",
  "document.academic_unverifiable": "Formação não verificável com o comprovante enviado",
  "document.academic_mismatch": "Formação não confere com a declarada",
  "profile.incomplete": "Perfil profissional incompleto",
  "profile.qualification_mismatch": "Qualificação do perfil diverge dos documentos",
};
export const REJECT_REASONS: Record<string, string> = {
  "verification.identity_not_confirmed": "Identidade não confirmada",
  "verification.qualification_not_confirmed": "Formação não confirmada",
  "verification.document_inconsistent": "Documentos inconsistentes",
  "verification.ineligible": "Fora dos critérios da plataforma",
};
export const REVOKE_REASONS: Record<string, string> = {
  "verification.credential_revoked_document": "Documento invalidado após aprovação",
  "verification.credential_revoked_conduct": "Conduta incompatível com a política",
  "verification.credential_revoked_request": "Solicitação do próprio professor",
};
export const KIND_LABEL: Record<string, string> = { identity: "Identidade", academic_proof: "Comprovante de formação", curriculum: "Currículo" };
export const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "neutral" | "primary"> = {
  approved: "success", pending_external: "warning", under_review: "primary", changes_requested: "warning",
  rejected: "danger", suspended: "danger", submitted: "neutral",
};
export const MIN_JUSTIFICATION = 20;
export const justificationOk = (value: string) => value.trim().length >= MIN_JUSTIFICATION && value.trim().length <= 500;

/** Requisito satisfeito por evidência automática, revisão humana vigente ou pendente. */
export function requirementSource(item: Requirement): "automated" | "human" | "pending" {
  if (item.automated_evidence_id != null) return "automated";
  if (item.human_review_id) return "human";
  return "pending";
}

/** Aprovação só é oferecida com todos os requisitos e permissão (o servidor confere de novo). */
export function canApprove(d: Pick<Dossier, "can_decide" | "permissions" | "requirements">): boolean {
  return d.can_decide && d.permissions.approve && d.requirements.complete;
}
