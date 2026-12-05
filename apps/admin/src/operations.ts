export type TeacherActionName = "approve" | "reject" | "suspend" | "reactivate";
export type TeacherAction = { id: string; next: TeacherActionName };
export function teacherActions(row: Record<string, unknown>): TeacherActionName[] {
  if (row.account_status === "suspended") return ["reactivate"];
  const actions: TeacherActionName[] = [];
  if (row.verification_status === "pending") {
    if (row.can_approve === true && row.credential_status === "approved") actions.push("approve");
    actions.push("reject");
  }
  if (row.account_status === "active") actions.push("suspend");
  return actions;
}
export function justificationValid(value: string): boolean {
  const length = value.trim().length;
  return length >= 3 && length <= 500;
}
export async function responseError(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  const error = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const messages: Record<string, string> = {
    trust_credential_required: "Aprovação bloqueada: conclua o credenciamento na Central de credenciamento. Só um credenciamento aprovado com evidências permite esta ação.",
    teacher_transition_invalid: "O estado do professor mudou ou não permite esta ação. Atualize a lista e confira o credenciamento.",
    admin_schema_update_required: "Este módulo aguarda a atualização revisada do banco. Os indicadores financeiros anteriores não serão exibidos.",
    teacher_not_found: "Professor não encontrado. Atualize a lista.",
  };
  if (response.status === 403 && error.code === "trust_self_review_forbidden") return "Ninguém pode revisar ou decidir o próprio credenciamento.";
  if (response.status === 403) return "Sua conta não possui permissão para esta operação.";
  if (response.status === 401) return "Sua sessão expirou. Entre novamente.";
  if (typeof error.code === "string" && messages[error.code]) return messages[error.code];
  // Regras do credenciamento (Trust V2): o servidor devolve código estável e mensagem em português.
  if (typeof error.code === "string" && error.code.startsWith("trust_") && typeof error.detail === "string") return error.detail;
  if (response.status === 422) return "Dados inválidos. Confira o identificador, o estado do registro e a justificativa (3 a 500 caracteres).";
  return "Não foi possível concluir a operação. Tente novamente ou contate o suporte.";
}
