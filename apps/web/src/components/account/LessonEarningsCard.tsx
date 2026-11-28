import { useQuery } from "@tanstack/react-query";
import { Card, ShieldIcon } from "@edusearch/ui";
import { describeError } from "../../lib/api/client";
import { lessonProtectionApi } from "../../lib/api/lessonProtection";
import { formatBRL } from "../../lib/payments";
import { useAccountUid } from "../../lib/query/hooks";
import { queryKeys } from "../../lib/query/keys";

const ROWS = [
  ["pending_completion_cents", "Pendente de conclusão", "Aulas pagas que ainda não foram concluídas."],
  ["blocked_cents", "Bloqueado", "Aulas contestadas, não realizadas ou canceladas, em análise."],
  ["eligible_cents", "Elegível", "Aulas concluídas."],
  ["withdrawn_cents", "Sacado", "Saques concluídos."],
  ["available_to_withdraw_cents", "Disponível para saque", "Elegível menos saques concluídos ou em andamento."],
] as const;

/** Parcela do professor por estado da Proteção de Aula. O saldo da subconta não é saldo sacável. */
export function LessonEarningsCard() {
  const uid = useAccountUid();
  const earnings = useQuery({
    queryKey: queryKeys.lessonEarnings(uid),
    queryFn: ({ signal }) => lessonProtectionApi.earnings(signal),
    enabled: !!uid,
  });
  return (
    <Card data-testid="lesson-earnings">
      <div className="flex items-center gap-2">
        <ShieldIcon className="h-5 w-5 text-primary" aria-hidden />
        <h2 className="font-semibold text-fg-strong">Proteção de Aula: seus valores</h2>
      </div>
      <p className="mt-1 text-sm text-fg-muted">
        O Pix pode creditar sua parcela na subconta na hora, mas ela só fica disponível para saque depois que a aula é concluída.
      </p>
      {earnings.error ? (
        <p className="mt-3 text-sm text-danger-text">{describeError(earnings.error)}</p>
      ) : !earnings.data ? (
        <p className="mt-3 text-sm text-fg-muted" role="status">Carregando valores…</p>
      ) : (
        <>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {ROWS.map(([key, label, hint]) => (
              <div key={key} className="rounded-lg border border-line p-3">
                <dt className="text-sm text-fg-muted">{label}</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums text-fg-strong" data-testid={`earnings-${key}`}>
                  {formatBRL(earnings.data[key])}
                </dd>
                <dd className="mt-1 text-xs text-fg-muted">{hint}</dd>
              </div>
            ))}
          </dl>
          {!earnings.data.withdrawals_enabled && (
            <p className="mt-3 text-sm text-fg-muted">Saques pela EduSearch ainda não estão habilitados.</p>
          )}
        </>
      )}
    </Card>
  );
}
