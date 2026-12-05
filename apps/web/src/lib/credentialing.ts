/**
 * Credenciamento do professor (Trust Engine). Regras puras de apresentação — testadas em
 * scripts/unit.test.mjs. Nada aqui inventa progresso: o estado vem das evidências do servidor.
 */

export type CredentialStatus =
  | "draft"
  | "submitted"
  | "pending_external"
  | "under_review"
  | "changes_requested"
  | "approved"
  | "rejected"
  | "suspended";

export type EvidenceResult = "passed" | "failed" | "unavailable" | "inconclusive";

export const TEACHER_TERMS_VERSION = "teacher-terms-2026-11";
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const ACCEPTED_DOCUMENT_TYPES = ["application/pdf", "image/png", "image/jpeg"] as const;

export const STATUS_META: Record<
  CredentialStatus,
  { label: string; tone: "neutral" | "primary" | "success" | "warning" | "danger"; description: string }
> = {
  draft: { label: "Rascunho", tone: "neutral", description: "Preencha seus dados, envie os documentos e submeta para validação." },
  submitted: { label: "Em validação", tone: "primary", description: "Seus dados estão na fila de validação automática. Você pode sair desta página." },
  pending_external: {
    label: "Aguardando análise",
    tone: "warning",
    description:
      "Seus arquivos passaram pela verificação técnica automática. A confirmação de identidade e formação é feita pela equipe de credenciamento, com base em fontes verificáveis. Seu perfil não é publicado enquanto isso; você será avisado por e-mail.",
  },
  under_review: {
    label: "Em análise",
    tone: "warning",
    description: "A equipe de credenciamento está analisando seu dossiê. Seu perfil não é publicado até a decisão; você será avisado por e-mail.",
  },
  changes_requested: { label: "Correção necessária", tone: "danger", description: "Corrija os itens indicados abaixo e envie novamente." },
  approved: { label: "Credenciado", tone: "success", description: "Credenciamento aprovado. Seu perfil pode aparecer nas buscas e receber reservas." },
  rejected: { label: "Não aprovado", tone: "danger", description: "O credenciamento não foi aprovado após análise. Veja o motivo abaixo." },
  suspended: {
    label: "Suspenso",
    tone: "danger",
    description:
      "O credenciamento está suspenso: seu perfil não aparece nas buscas e não recebe novas reservas. Aulas e pagamentos anteriores continuam no seu histórico. Fale com o suporte.",
  },
};

export const RESULT_META: Record<EvidenceResult, { label: string; tone: "success" | "danger" | "warning" | "neutral" }> = {
  passed: { label: "Comprovado", tone: "success" },
  failed: { label: "Precisa de correção", tone: "danger" },
  unavailable: { label: "Fonte indisponível", tone: "warning" },
  inconclusive: { label: "Informativo", tone: "neutral" },
};

const REQUIREMENT_LABELS: Record<string, string> = {
  "registration.terms_current": "Termos profissionais aceitos",
  "registration.profile_complete": "Dados profissionais completos",
  "registration.adult": "Maioridade declarada",
  "registration.tax_id_declared": "CPF/CNPJ informado (não comprova identidade)",
  "document.identity_valid": "Documento de identidade",
  "document.academic_valid": "Comprovante acadêmico",
  "document.curriculum_valid": "Currículo",
  "identity.verified": "Identidade confirmada",
  "academic.issuer_verified": "Formação confirmada na fonte (registro oficial, instituição ou certificado digital)",
  "academic.digital_signature": "Assinatura digital do comprovante",
  "curriculum.experience_described": "Experiência descrita",
  "curriculum.summary_described": "Resumo do currículo",
  "fraud.no_duplicate_documents": "Documentos exclusivos da sua conta",
  "fraud.submission_velocity": "Frequência de envios",
};

const REASON_TEXT: Record<string, string> = {
  "registration.terms_outdated": "Aceite a versão atual dos termos profissionais.",
  "registration.profile_incomplete": "Complete instituição, formação, experiência e resumo do currículo.",
  "registration.underage": "É necessário ter 18 anos ou mais.",
  "document.identity_missing": "Envie um documento de identidade.",
  "document.academic_proof_missing": "Envie diploma, certificado ou comprovante de matrícula.",
  "document.inspection_unavailable": "Não foi possível verificar o arquivo. Envie-o novamente.",
  "document.content_mismatch": "O conteúdo do arquivo não corresponde ao tipo informado.",
  "document.reused_across_kinds": "Use arquivos diferentes para identidade e comprovante acadêmico.",
  "document.curriculum_not_provided": "Currículo opcional não enviado.",
  "identity.trusted_source_unavailable": "Sem confirmação automática disponível: a equipe de credenciamento faz esta verificação.",
  "identity.provider_error": "A fonte oficial não respondeu; tentaremos novamente.",
  "academic.trusted_source_unavailable": "Sem confirmação automática disponível: a equipe confirma a formação em registro oficial, com a instituição ou por certificado digital.",
  "academic.provider_error": "A instituição não respondeu; tentaremos novamente.",
  "academic.signature_present_not_validated": "Assinatura digital encontrada (ainda não validada).",
  "academic.signature_absent": "Sem assinatura digital no comprovante.",
  "fraud.document_reused_by_other_account": "Um documento já foi usado por outra conta e será revisado pela equipe.",
  "fraud.high_submission_velocity": "Muitos envios em pouco tempo.",
  "curriculum.experience_brief": "Descreva sua experiência com mais detalhes (opcional).",
  "curriculum.summary_brief": "Detalhe melhor o resumo do currículo (opcional).",
  "verification.human_review": "Decisão tomada em revisão humana.",
  "verification.all_requirements_proven": "Todos os requisitos obrigatórios foram comprovados.",
  "verification.contestation_open": "Contestação aberta.",
  "verification.decision_upheld": "A decisão anterior foi mantida após revisão.",
  "verification.changes_requested_by_review": "A revisão pediu correções no dossiê.",
  "verification.rejected_after_review": "Não aprovado após revisão.",
  "verification.reprocess_requested": "Validação reiniciada.",
  "verification.human_review_in_progress": "A equipe de credenciamento está analisando seu dossiê.",
  "verification.approved_after_human_review": "Credenciamento aprovado após análise da equipe.",
  // Correções pedidas na análise: o professor vê exatamente o que fazer.
  "document.identity_unreadable": "Envie uma nova foto ou PDF do documento de identidade, legível e completo (frente e verso).",
  "document.identity_mismatch": "O documento de identidade não confere com o nome do seu cadastro. Confira o nome no perfil ou envie o documento correto.",
  "document.identity_expired": "O documento de identidade está vencido. Envie um documento dentro da validade.",
  "document.academic_unreadable": "Envie uma nova cópia legível e completa do diploma, certificado ou comprovante.",
  "document.academic_unverifiable": "Não foi possível confirmar a formação com o comprovante enviado. Envie diploma com registro, certificado com assinatura digital ou declaração da instituição.",
  "document.academic_mismatch": "O comprovante não confere com a formação declarada. Ajuste a formação no cadastro ou envie o comprovante correspondente.",
  "profile.incomplete": "Complete os dados profissionais indicados no cadastro antes de reenviar.",
  "profile.qualification_mismatch": "A qualificação informada no cadastro diverge dos documentos. Ajuste o cadastro para refletir a formação comprovada.",
  "verification.identity_not_confirmed": "Não foi possível confirmar sua identidade.",
  "verification.qualification_not_confirmed": "Não foi possível confirmar sua formação.",
  "verification.document_inconsistent": "Os documentos apresentados são inconsistentes entre si ou com o cadastro.",
  "verification.ineligible": "O perfil não atende aos critérios atuais de credenciamento da plataforma.",
  "verification.credential_revoked_document": "Credenciamento suspenso após revisão de documento.",
  "verification.credential_revoked_conduct": "Credenciamento suspenso por descumprimento da política da plataforma.",
  "verification.credential_revoked_request": "Credenciamento suspenso a seu pedido.",
};

export function requirementLabel(code: string): string {
  return REQUIREMENT_LABELS[code] ?? code;
}

export function reasonText(code: string | null | undefined): string {
  if (!code) return "";
  return REASON_TEXT[code] ?? "Consulte os detalhes abaixo.";
}

/** Quando o professor pode editar dados e documentos. */
export function canEdit(status: CredentialStatus | null): boolean {
  return status === null || status === "draft" || status === "changes_requested";
}

/**
 * Versão vigente de um tipo de documento. Só a mais recente vale: um arquivo substituído nunca
 * volta a contar (o banco aplica a mesma regra à revisão humana e à aprovação).
 */
export function latestDocument<T extends { kind: string; version: number }>(documents: readonly T[], kind: string): T | undefined {
  return documents.filter((d) => d.kind === kind).reduce<T | undefined>((a, d) => (!a || d.version > a.version ? d : a), undefined);
}

export function hasRequiredDocuments(documents: readonly { kind: string; version: number; status: string }[]): boolean {
  const ok = (kind: string) => {
    const latest = latestDocument(documents, kind);
    return !!latest && latest.status !== "rejected";
  };
  return ok("identity") && ok("academic_proof");
}

type DocumentBadgeTone = "neutral" | "primary" | "success" | "warning" | "danger";

/**
 * Situação de um documento para o professor. Receber o arquivo (inspeção técnica) NÃO é
 * verificação de identidade ou formação: "Aceito" só aparece depois da decisão de credenciamento.
 */
export function documentBadge(
  latest: { version: number; status: "quarantined" | "accepted" | "rejected"; inspection_status: "pending" | "passed" | "failed" } | undefined,
): { label: string; tone: DocumentBadgeTone } {
  if (!latest) return { label: "Não enviado", tone: "neutral" };
  if (latest.status === "rejected") return { label: `Recusado (v${latest.version})`, tone: "danger" };
  if (latest.status === "accepted") return { label: `Aceito (v${latest.version})`, tone: "success" };
  if (latest.inspection_status === "passed") return { label: `Arquivo recebido (v${latest.version})`, tone: "primary" };
  return { label: "Em verificação técnica", tone: "warning" };
}

/** Resumo do credenciamento na revisão do cadastro, sempre a partir do estado do servidor. */
export function credentialSummary(status: CredentialStatus | null, documents: { kind: string; version: number; status: string }[]): string {
  if (status === null || status === "draft") {
    if (hasRequiredDocuments(documents)) return "Documentos recebidos — falta enviar para análise";
    return documents.length ? "Documentos incompletos" : "Documentos não enviados";
  }
  return STATUS_META[status].label;
}

/** Verifica o arquivo no navegador (o servidor confere o conteúdo real de novo). */
export function validateFile(file: { size: number; type: string }): string | null {
  if (file.size <= 0) return "O arquivo está vazio.";
  if (file.size > MAX_DOCUMENT_BYTES) return "O arquivo excede 10 MiB.";
  if (!(ACCEPTED_DOCUMENT_TYPES as readonly string[]).includes(file.type)) return "Envie PDF, PNG ou JPEG.";
  return null;
}

export function extensionFor(type: string): "pdf" | "png" | "jpg" {
  return type === "application/pdf" ? "pdf" : type === "image/png" ? "png" : "jpg";
}

/** Etapas visíveis da jornada, derivadas apenas do estado real. */
export function journeySteps(status: CredentialStatus | null, documentsReady: boolean) {
  const submittedOrLater = status !== null && status !== "draft" && status !== "changes_requested";
  return [
    { key: "dados", label: "Dados e termos", done: status !== null },
    { key: "documentos", label: "Documentos", done: documentsReady || submittedOrLater },
    { key: "validacao", label: "Validação", done: status === "approved" || status === "rejected" || status === "pending_external" || status === "under_review" },
    { key: "resultado", label: "Resultado", done: status === "approved" },
  ];
}
