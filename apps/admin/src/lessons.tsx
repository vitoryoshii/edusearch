import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Card, Dialog, ErrorState, LoadingState } from "@edusearch/ui";
import { Table } from "./trust";

import { justificationValid, responseError } from "./operations";

type Request = (path: string, init?: RequestInit) => Promise<Response>;
type Row = Record<string, unknown>;
type Overview = {
  counts: Record<string, number>;
  open_disputes: number;
  needs_review: number;
  amounts: Record<string, number>;
  cases: Row[];
};

const STATUS_LABELS: Record<string, string> = {
  scheduled: "Agendadas",
  in_progress: "Em andamento",
  awaiting_confirmation: "Aguardando confirmação",
  completed: "Concluídas",
  not_held: "Não realizadas",
  disputed: "Contestadas",
  cancelled: "Canceladas",
};
const AMOUNT_LABELS: Record<string, string> = {
  pending_completion_cents: "Pendente de conclusão",
  blocked_cents: "Bloqueado",
  eligible_cents: "Elegível para saque",
  refunded_cents: "Reembolsado",
  platform_exposure_cents: "Exposição da plataforma",
};
const brl = (cents: unknown) =>
  typeof cents === "number" ? (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—";
// Nenhuma resolução executa estorno: "reembolso devido" só abre a solicitação para a operação.
const RESOLUTIONS = [
  ["release_to_teacher", "Aula realizada: liberar ao professor"],
  ["refund_due", "Não realizada: reembolso devido"],
] as const;

/** Aulas contestadas, não realizadas e sem evidência suficiente, com valores e auditoria. */
export function LessonProtectionMonitor({ request }: { request: Request }) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<Row | null>(null);
  const [action, setAction] = useState<{ lesson: string; resolution: string } | null>(null);
  const [justification, setJustification] = useState("");
  const [busy, setBusy] = useState(false);
  const mutationLock = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    void request("/v1/admin/lessons/protection", { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) {
          setError(r.status === 403 ? "Você não possui permissão para este módulo." : "Não foi possível carregar os dados.");
          return;
        }
        setData((await r.json()) as Overview);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Não foi possível carregar os dados.");
      });
    return () => controller.abort();
  }, [request, refresh]);

  const openCase = useCallback(
    async (lessonId: unknown) => {
      try {
      const r = await request(`/v1/admin/lessons/${String(lessonId)}/case`);
      if (r.ok) setDetail((await r.json()) as Row);
      else setError("Não foi possível abrir o caso.");
      } catch { setError("Falha de rede ao carregar as evidências."); }
    },
    [request],
  );

  const run = async () => {
    if (!action || mutationLock.current || !justificationValid(justification)) return;
    mutationLock.current = true;
    setBusy(true);
    try {
      const r = await request(`/v1/admin/lessons/${action.lesson}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolution: action.resolution, justification }),
      });
      if (!r.ok) {
        setError(
          r.status === 403
            ? "Você não possui permissão para resolver aulas."
            : r.status === 422
              ? "Resolução indisponível: a janela de contestação do aluno ainda está aberta ou o caso já foi resolvido."
              : "A ação não foi concluída.",
        );
        return;
      }
      setAction(null);
      setJustification("");
      setDetail(null);
      setNotice("Ação concluída e registrada na auditoria.");
      setRefresh((v) => v + 1);
    } catch {
      setError("Falha de rede. Atualize o registro antes de tentar novamente.");
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  };

  if (error && !data) return <ErrorState title="Dados indisponíveis" description={error} />;
  if (!data) return <LoadingState label="Carregando Proteção de Aula" />;
  return (
    <div className="trust" data-testid="lesson-protection-monitor">
      {error && !action && <ErrorState title="Operação não concluída" description={error} />}
      {notice && <p role="status" className="success-notice">{notice}</p>}
      <div className="metrics">
        <Card>
          <small>Contestações abertas</small>
          <strong>{data.open_disputes}</strong>
        </Card>
        <Card>
          <small>Sem evidência após o prazo</small>
          <strong>{data.needs_review}</strong>
        </Card>
        {Object.entries(data.counts).map(([key, value]) => (
          <Card key={key}>
            <small>{STATUS_LABELS[key] ?? key}</small>
            <strong>{value}</strong>
          </Card>
        ))}
      </div>
      <h2>Valores (parcela dos professores)</h2>
      <div className="metrics">
        {Object.entries(data.amounts).map(([key, value]) => (
          <Card key={key}>
            <small>{AMOUNT_LABELS[key] ?? key}</small>
            <strong>{brl(value)}</strong>
          </Card>
        ))}
      </div>
      <p>
        Exposição: parcela já creditada na subconta do professor pelo split imediato, sem aula concluída. Reembolsos e MED são debitados do saldo
        da EduSearch.
      </p>

      <h2>Casos para análise</h2>
      <Table
        rows={data.cases}
        columns={["subject", "teacher_name", "student_name", "delivery_status", "dispute_reason", "earning_state", "starts_at", "contest_deadline"]}
        render={(row) => (
          <>
            <Button size="sm" variant="secondary" onClick={() => void openCase(row.lesson_id)}>
              Evidências
            </Button>
            {RESOLUTIONS.map(([value, label]) => (
              <Button key={value} size="sm" variant="secondary" onClick={() => setAction({ lesson: String(row.lesson_id), resolution: value })}>
                {label}
              </Button>
            ))}
          </>
        )}
      />

      {detail && <Case detail={detail} onClose={() => setDetail(null)} />}
      {action && (
        <Dialog open onClose={() => { if (!busy) setAction(null); }} title="Confirmar resolução da aula">
          <Card>
            {error && <p role="alert">{error}</p>}
            <h2>{RESOLUTIONS.find(([v]) => v === action.resolution)?.[1]}</h2>
            <p>A justificativa fica registrada na auditoria e é exibida aos participantes. Nenhum estorno é executado automaticamente.</p>
            <textarea
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              placeholder="Justificativa obrigatória"
              minLength={3} maxLength={500}
              aria-label="Justificativa"
            />
            <Button onClick={() => void run()} disabled={busy || justification.trim().length < 3}>
              {busy ? "Enviando…" : "Confirmar"}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setAction(null)}>
              Cancelar
            </Button>
          </Card>
        </Dialog>
      )}
    </div>
  );
}

function Case({ detail, onClose }: { detail: Row; onClose: () => void }) {
  const payment = (detail.payment as Row) ?? {};
  const earning = (detail.earning as Row) ?? {};
  return (
    <Dialog open onClose={onClose} title="Caso da aula" size="lg">
      <Card className="dossier">
        <h2>
          {String(detail.subject)} <Badge tone="warning">{STATUS_LABELS[String(detail.delivery_status)] ?? String(detail.delivery_status)}</Badge>
        </h2>
        <p>
          {String(detail.teacher_name ?? "—")} (professor) · {String(detail.student_name ?? "—")} (aluno)
        </p>
        <p>
          Pagamento: {String(payment.status)} · {brl(payment.amount_cents)} · parcela {brl(earning.amount_cents)} ({String(earning.state ?? "—")},{" "}
          {String(earning.custody ?? "—")})
        </p>
        <h3>Presença (horários do servidor)</h3>
        <Table
          rows={[
            {
              id: "presence",
              teacher_checked_in_at: detail.teacher_checked_in_at,
              student_checked_in_at: detail.student_checked_in_at,
              teacher_reported_at: detail.teacher_reported_at,
              student_confirmed_at: detail.student_confirmed_at,
            },
          ]}
          columns={["teacher_checked_in_at", "student_checked_in_at", "teacher_reported_at", "student_confirmed_at"]}
        />
        <h3>Contestações e justificativas</h3>
        <Table
          rows={(detail.disputes as Row[]) ?? []}
          columns={["reason", "opened_by_role", "description", "counter_statement", "status", "resolution", "resolution_justification"]}
        />
        <h3>Eventos</h3>
        <Table rows={(detail.events as Row[]) ?? []} columns={["event", "actor_kind", "created_at"]} />
        <h3>Ledger de elegibilidade</h3>
        <Table rows={(detail.ledger as Row[]) ?? []} columns={["from_state", "to_state", "amount_cents", "actor", "reason", "created_at"]} />
        <h3>Solicitações de reembolso (não executadas aqui)</h3>
        <Table rows={(detail.refund_requests as Row[]) ?? []} columns={["status", "reason", "amount_cents", "created_at"]} />
        <Button variant="secondary" onClick={onClose}>
          Fechar
        </Button>
      </Card>
    </Dialog>
  );
}
