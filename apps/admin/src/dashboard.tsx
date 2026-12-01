import { Card } from "@edusearch/ui";
const operational = [
  ["students", "Alunos", "Total de contas com papel de aluno"], ["teachers", "Professores", "Total de contas com papel de professor"],
  ["teachers_approved", "Perfis aprovados", "Perfis de professor aprovados"], ["teachers_pending", "Perfis pendentes", "Consulte o credenciamento no Trust Engine"],
  ["lessons_scheduled", "Aulas agendadas", "Reservas criadas nos últimos 30 dias"], ["lessons_cancelled", "Aulas canceladas", "Reservas criadas nos últimos 30 dias"],
] as const;
const financial = [
  ["transacted_volume_cents", "Volume transacionado", "Valor das cobranças que registraram pagamento"],
  ["platform_commission_cents", "Comissão bruta", "Comissão antes de tarifas e reversões"],
  ["gateway_fees_cents", "Tarifas registradas", "Soma das tarifas conhecidas do processador"],
  ["refunds_cents", "Estornos confirmados", "Valor integral de cobranças com estado reembolsado"],
  ["refunded_commission_cents", "Comissão revertida", "Comissão das cobranças reembolsadas"],
  ["net_revenue_cents", "Receita líquida calculada", "Comissão bruta − comissão revertida − tarifas registradas"],
] as const;
function value(raw: unknown, currency = false) {
  if (typeof raw !== "number") return "Indisponível";
  return currency ? (raw / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : raw.toLocaleString("pt-BR");
}
export function Dashboard({ data }: { data: Record<string, unknown> }) {
  const finance = data.finance && typeof data.finance === "object" ? data.finance as Record<string, unknown> : null;
  const environment = data.financial_environment === "sandbox" ? "Sandbox — valores de teste" : data.financial_environment === "production" ? "Produção" : "Ambiente não confirmado";
  return <>
    <h2 className="section-heading">Operação</h2><div className="metrics">{operational.map(([key, label, context]) => <Card key={key}><h3>{label}</h3><strong>{value(data[key])}</strong><p className="metric-context">{context}</p></Card>)}</div>
    <h2 className="section-heading">Financeiro · {environment}</h2>
    <p className="metric-context">Cobranças criadas nos últimos 30 dias. Valores calculados dos registros, sem equivalência com saldo disponível ou conciliação bancária.</p>
    {data.finance_available === true && finance ? <><div className="metrics">{financial.map(([key, label, context]) => <Card key={key}><h3>{label}</h3><strong>{value(finance[key], true)}</strong><p className="metric-context">{context}</p></Card>)}</div>
      <p className="metric-context">Pagamentos confirmados: {value(finance.payments_paid)} · Pendentes: {value(finance.payments_pending)} · Sem tarifa informada: {value(finance.fees_unknown_count)} · Em disputa: {value(finance.disputed_count)}. A receita líquida fica indisponível quando há tarifas desconhecidas ou disputas.</p>
    </> : <Card><p>Indicadores financeiros indisponíveis para esta conta ou versão da API. Nenhum total de ambientes misturados é exibido.</p></Card>}
    <Card><h2>Pendências operacionais</h2><div className="operational-links"><a href="/teachers">Perfis pendentes: {value(data.teachers_pending)}</a><a href="/trust">Consultar credenciamento</a><a href="/protection">Consultar Proteção de Aula</a></div></Card>
  </>;
}
