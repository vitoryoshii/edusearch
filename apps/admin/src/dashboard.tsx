import { Card } from "@edusearch/ui";
const metrics = [
  ["students", "Alunos", "Total de contas com papel de aluno"],
  ["teachers", "Professores", "Total de contas com papel de professor"],
  ["teachers_approved", "Professores aprovados", "Credenciamento aprovado"],
  ["teachers_pending", "Credenciamentos pendentes", "Aguardando análise"],
  ["lessons_scheduled", "Aulas agendadas", "Reservas criadas nos últimos 30 dias"],
  ["lessons_cancelled", "Aulas canceladas", "Reservas criadas nos últimos 30 dias"],
  ["payments_paid", "Pagamentos confirmados", "Cobranças criadas nos últimos 30 dias"],
  ["payments_pending", "Pagamentos pendentes", "Cobranças criadas nos últimos 30 dias"],
  ["confirmed_volume_cents", "Volume confirmado", "Cobranças pagas, criadas nos últimos 30 dias"],
  ["platform_commission_cents", "Comissão da plataforma", "Comissão de cobranças pagas no período"],
] as const;
export function Dashboard({ data }: { data: Record<string, unknown> }) {
  return <><div className="metrics">{metrics.map(([key, label, context]) => <Card key={key}><small>{label}</small><strong>{typeof data[key] !== "number" ? "—" : key.endsWith("cents") ? (data[key] / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : data[key].toLocaleString("pt-BR")}</strong><p className="metric-context">{context}</p></Card>)}</div><Card><h2>Pendências operacionais</h2><div className="operational-links"><a href="/teachers">Credenciamentos: {typeof data.teachers_pending === "number" ? data.teachers_pending : "indisponível"}</a><a href="/payments">Pagamentos pendentes no período: {typeof data.payments_pending === "number" ? data.payments_pending : "indisponível"}</a><a href="/trust">Abrir Trust Engine</a><a href="/protection">Abrir Proteção de Aula</a></div></Card></>;
}
