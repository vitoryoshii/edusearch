import { useQuery } from "@tanstack/react-query";
import { Card } from "@edusearch/ui";
import { CHANNEL_ORDER, INSTITUTIONAL, INSTITUTIONAL_SIGNATURE } from "@edusearch/ui/institutional";
import { legalApi } from "../../lib/api/legal";
import { CONTACT_URL, LEGAL_DOCS, legalDocUrl, type LegalDocKey } from "../../lib/legalDocs";
import { useAccountUid } from "../../lib/query/hooks";

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

/**
 * Documentos jurídicos, histórico de aceites (registrado pelo servidor) e canais oficiais.
 * O histórico só mostra aceites reais; sem versão vigente, informa que nada foi aceito ainda.
 */
export function LegalCard() {
  const uid = useAccountUid();
  const legal = useQuery({
    queryKey: ["edusearch", "user", uid, "legal"],
    queryFn: ({ signal }) => legalApi.mine(signal),
    enabled: !!uid,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const acceptances = legal.data?.acceptances ?? [];
  return (
    <Card className="space-y-5" data-testid="legal-card">
      <div>
        <h3 className="font-semibold text-fg-strong">Documentos</h3>
        <ul className="mt-2 grid gap-x-4 sm:grid-cols-2">
          {(Object.keys(LEGAL_DOCS) as LegalDocKey[]).map((key) => (
            <li key={key}>
              <a href={legalDocUrl(key)} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm font-medium text-link underline underline-offset-4 hover:no-underline">
                {LEGAL_DOCS[key].label}
                <span className="sr-only"> (abre em nova aba)</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="font-semibold text-fg-strong">Seus aceites</h3>
        {acceptances.length ? (
          <ul className="mt-2 space-y-1 text-sm break-words text-fg" data-testid="legal-history">
            {acceptances.map((a) => (
              <li key={a.id}>
                {LEGAL_DOCS[(Object.keys(LEGAL_DOCS) as LegalDocKey[]).find((k) => LEGAL_DOCS[k].slug === a.document) ?? "terms"].label}, versão {a.version} —{" "}
                {a.acceptance_kind === "acknowledge" ? "ciência" : "aceite"} em {dateTime.format(new Date(a.accepted_at))}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-fg-muted">
            Nenhum aceite registrado. Os documentos estão em validação; quando uma versão entrar em vigor, pediremos o seu aceite aqui no aplicativo.
          </p>
        )}
      </div>
      <div>
        <h3 className="font-semibold text-fg-strong">Atendimento</h3>
        <ul className="mt-2 space-y-1 text-sm">
          {CHANNEL_ORDER.filter((k) => k !== "legal" && k !== "commercial").map((key) => (
            <li key={key} className="min-w-0">
              <span className="text-fg-muted">{INSTITUTIONAL.channels[key].label}: </span>
              <a href={`mailto:${INSTITUTIONAL.channels[key].email}`} className="inline-block min-h-9 py-1.5 font-medium break-all text-fg underline underline-offset-4 hover:text-link">
                {INSTITUTIONAL.channels[key].email}
              </a>
            </li>
          ))}
        </ul>
        <a href={CONTACT_URL} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-link underline underline-offset-4 hover:no-underline">
          Todos os canais
          <span className="sr-only"> (abre em nova aba)</span>
        </a>
      </div>
      <p className="border-t border-line pt-4 text-xs text-fg-muted" data-testid="institutional-signature">
        {INSTITUTIONAL_SIGNATURE}
      </p>
    </Card>
  );
}
