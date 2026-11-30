import { FLOW_DOCS, LEGAL_DOCS, legalDocUrl } from "../lib/legalDocs";

/**
 * Links jurídicos de um fluxo (reserva, cadastro de professor…). Só informa e dá acesso aos
 * documentos: não marca caixa nem registra aceite. O aceite versionado é feito em
 * LegalAcceptanceGate, e só para versões vigentes.
 */
export function LegalLinks({ flow, lead, className }: { flow: keyof typeof FLOW_DOCS; lead: string; className?: string }) {
  const docs = FLOW_DOCS[flow];
  return (
    <p className={className ?? "text-xs leading-relaxed text-fg-muted"} data-testid={`legal-links-${flow}`}>
      {lead}{" "}
      {docs.map((key, i) => (
        <span key={key}>
          {i > 0 && (i === docs.length - 1 ? " e " : ", ")}
          <a href={legalDocUrl(key)} target="_blank" rel="noreferrer" className="font-medium text-fg underline underline-offset-4 hover:text-link">
            {LEGAL_DOCS[key].label}
            <span className="sr-only"> (abre em nova aba)</span>
          </a>
        </span>
      ))}
      .
    </p>
  );
}
