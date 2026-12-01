import { useState } from "react";
import { teacherActions, type TeacherAction } from "./operations";
import { Button, Card, Dialog } from "@edusearch/ui";
type Row = Record<string, unknown>;
type Column = readonly [key: string, label: string];
const columns: Record<string, readonly Column[]> = {
  "/students": [["display_name", "Aluno"], ["status", "Situação"], ["created_at", "Cadastro"]],
  "/teachers": [["display_name", "Professor"], ["account_status", "Conta"], ["verification_status", "Perfil"], ["credential_status", "Trust Engine"], ["is_published", "Publicado"], ["price_cents", "Valor da aula"], ["created_at", "Cadastro"]],
  "/lessons": [["student_name", "Aluno"], ["teacher_name", "Professor"], ["subject", "Disciplina"], ["starts_at", "Início"], ["status", "Situação"], ["calendar_sync_status", "Agenda"], ["meet_available", "Meet disponível"]],
  "/payments": [["gateway_charge_id", "Cobrança"], ["status", "Situação"], ["amount_cents", "Valor"], ["commission_cents", "Comissão"], ["teacher_share_cents", "Parte do professor"], ["gateway_fee_cents", "Tarifa"], ["split_status", "Split"], ["environment", "Ambiente"], ["paid_at", "Pagamento"]],
  "/payout-accounts": [["display_name", "Professor"], ["sub_account_id", "Subconta"], ["tax_id_last4", "Documento (final)"], ["environment", "Ambiente"], ["status", "Situação"], ["updated_at", "Atualização"]],
  "/notifications": [["event_type", "Evento"], ["template_alias", "Template"], ["status", "Situação"], ["attempts", "Tentativas"], ["processed_at", "Processamento"], ["error_code", "Código do erro"]],
  "/audit": [["actor_id", "Responsável"], ["action", "Ação"], ["resource_type", "Recurso"], ["resource_id", "Identificador"], ["justification", "Justificativa"], ["result", "Resultado"], ["request_id", "Requisição"], ["created_at", "Data"]],
  "/administrators": [["display_name", "Administrador"], ["role", "Função"], ["active", "Ativo"], ["granted_at", "Concessão"], ["revoked_at", "Revogação"]],
};
import { format } from "./display";
export function ModuleTable({ path, rows, onTeacher }: { path: string; rows: Row[]; onTeacher?: (value: TeacherAction) => void }) {
  const [detail, setDetail] = useState<Row | null>(null);
  const fields = columns[path] ?? [];
  if (!rows.length) return <Card><h2>Nenhum registro encontrado</h2><p>Não há registros nesta página.</p></Card>;

  return <><div className="table-wrap" role="region" aria-label="Registros do módulo" tabIndex={0}><table><caption className="sr-only">Registros do módulo atual</caption><thead><tr>{fields.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}<th scope="col">Ações</th></tr></thead><tbody>{rows.map((row, index) => <tr key={String(row.id ?? row.teacher_id ?? row.user_id ?? index)}>{fields.map(([key]) => <td key={key}>{format(key, row[key])}</td>)}<td className="row-actions"><Button size="sm" variant="secondary" onClick={() => setDetail(row)}>Detalhes</Button>{onTeacher && teacherActions(row).map(next => <Button key={next} size="sm" variant={next === "approve" ? "primary" : "secondary"} onClick={() => onTeacher({ id: String(row.id), next })}>{({ approve: "Aprovar", reject: "Rejeitar", reactivate: "Reativar", suspend: "Suspender" })[next]}</Button>)}{onTeacher && row.verification_status === "pending" && row.can_approve !== true && <a href="/trust">Concluir credenciamento</a>}</td></tr>)}</tbody></table></div><Dialog open={!!detail} onClose={() => setDetail(null)} title="Detalhes do registro" size="lg"><dl className="record-detail">{detail && [["id" in (detail ?? {}) ? "id" : "teacher_id" in (detail ?? {}) ? "teacher_id" : "user_id", "Identificador"], ...fields].map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{format(key, detail[key])}</dd></div>)}</dl></Dialog></>;
}
