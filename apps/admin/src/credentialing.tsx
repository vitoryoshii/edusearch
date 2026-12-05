import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Card, Dialog, ErrorState, LoadingState } from "@edusearch/ui";

import { format } from "./display";
import { responseError } from "./operations";
import { Table } from "./trust";
import {
  CHANGE_REASONS,
  CHECK_LABEL,
  FILTERS,
  KIND_LABEL,
  METHOD_LABEL,
  MIN_JUSTIFICATION,
  REJECT_REASONS,
  REQUIREMENT_LABEL,
  REVOKE_REASONS,
  STATUS_TONE,
  canApprove,
  justificationOk,
  requirementSource,
  type Decision,
  type Dossier,
  type Queue,
  type Row,
} from "./credentialing-rules";

type Request = (path: string, init?: RequestInit) => Promise<Response>;
/** Central de credenciamento: fila, dossiê, evidência humana fundamentada e decisões auditadas. */
export function CredentialingCenter({ request }: { request: Request }) {
  const [filter, setFilter] = useState<string>("awaiting");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [queue, setQueue] = useState<Queue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [teacherId, setTeacherId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const limit = 25;

  useEffect(() => {
    const controller = new AbortController();
    setQueue(null);
    setError(null);
    const params = new URLSearchParams({ status: filter, limit: String(limit), offset: String(offset) });
    if (query) params.set("q", query);
    void request(`/v1/admin/trust/queue?${params}`, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(await responseError(r));
        const data = (await r.json()) as Queue;
        if (!controller.signal.aborted) setQueue(data);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Não foi possível carregar a fila.");
      });
    return () => controller.abort();
  }, [request, filter, query, offset, refresh]);

  const onFilter = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setFilter(String(form.get("status") ?? "awaiting"));
    setQuery(String(form.get("q") ?? "").trim());
    setOffset(0);
  };

  return (
    <div className="credentialing" data-testid="credentialing-center">
      <p className="lead">
        Revisão humana é fonte de verificação somente com evidência registrada por requisito. Aprovar exige todos os requisitos comprovados; enviar
        documento não é prova.
      </p>
      <form className="module-toolbar" onSubmit={onFilter} aria-label="Filtrar fila de credenciamento">
        <label>
          Situação
          <select name="status" defaultValue={filter}>
            {FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>
          Nome do professor
          <input name="q" maxLength={80} defaultValue={query} />
        </label>
        <Button type="submit" variant="secondary">Filtrar</Button>
        <Button type="button" variant="secondary" onClick={() => setRefresh((v) => v + 1)}>Atualizar</Button>
      </form>
      {notice && <p role="status" className="success-notice">{notice}</p>}
      {error && <ErrorState title="Fila indisponível" description={error} />}
      {!queue && !error && <LoadingState label="Carregando fila de credenciamento" />}
      {queue && (
        <>
          <p className="muted" aria-live="polite">{queue.total} dossiê(s) neste filtro.</p>
          <Table
            rows={queue.items.map((row) => ({ ...row, id: row.teacher_id }))}
            columns={["teacher_name", "status", "submitted_at", "human_reviews", "open_contestation"]}
            render={(row) => (
              <Button size="sm" variant="secondary" onClick={() => { setNotice(null); setTeacherId(String(row.teacher_id)); }}>
                Abrir dossiê
              </Button>
            )}
          />
          <footer className="pager">
            <Button variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>Anterior</Button>
            <span>{queue.items.length ? `${offset + 1}–${offset + queue.items.length} de ${queue.total}` : "Nenhum registro"}</span>
            <Button variant="secondary" disabled={offset + queue.items.length >= queue.total} onClick={() => setOffset(offset + limit)}>Próxima</Button>
          </footer>
        </>
      )}
      {teacherId && (
        <DossierDialog
          key={teacherId}
          request={request}
          teacherId={teacherId}
          onClose={() => setTeacherId(null)}
          onDone={(message) => { setNotice(message); setTeacherId(null); setRefresh((v) => v + 1); }}
        />
      )}
    </div>
  );
}

function DossierDialog({ request, teacherId, onClose, onDone }: { request: Request; teacherId: string; onClose: () => void; onDone: (message: string) => void }) {
  const [data, setData] = useState<Dossier | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [links, setLinks] = useState<Record<string, string>>({});
  const [opening, setOpening] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void request(`/v1/admin/trust/teachers/${encodeURIComponent(teacherId)}/review`, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(await responseError(r));
        const body = (await r.json()) as Dossier;
        if (!controller.signal.aborted) setData(body);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Não foi possível abrir o dossiê.");
      });
    return () => controller.abort();
  }, [request, teacherId, reload]);

  const openDocument = async (documentId: string) => {
    if (opening) return;
    setOpening(documentId);
    setError(null);
    try {
      const r = await request(`/v1/admin/trust/documents/${encodeURIComponent(documentId)}/signed-url`, { method: "POST" });
      if (!r.ok) { setError(await responseError(r)); return; }
      const body = (await r.json()) as { url: string };
      setLinks((prev) => ({ ...prev, [documentId]: body.url }));
      // A concessão expira no servidor; o link some da tela junto.
      window.setTimeout(() => setLinks((prev) => { const next = { ...prev }; delete next[documentId]; return next; }), 55_000);
    } catch {
      setError("Falha de rede ao solicitar o acesso ao documento.");
    } finally {
      setOpening(null);
    }
  };

  return (
    <>
    {/* Um modal por vez: o dossiê fecha enquanto a decisão é confirmada e reabre ao cancelar. */}
    <Dialog open={!decision} onClose={onClose} title="Dossiê de credenciamento" size="lg">
      <div className="dossier" data-testid="credential-dossier">
        {error && <div role="alert" className="inline-alert">{error}</div>}
        {notice && <p role="status" className="success-notice">{notice}</p>}
        {!data && !error && <LoadingState label="Carregando dossiê" />}
        {data && (
          <>
            <header className="dossier-head">
              <h2>{data.teacher_name}</h2>
              <Badge tone={STATUS_TONE[data.credential_status] ?? "neutral"}>{format("status", data.credential_status)}</Badge>
              {data.account_status === "suspended" && <Badge tone="danger">Conta suspensa</Badge>}
            </header>

            <section aria-labelledby="dossier-profile">
              <h3 id="dossier-profile">Perfil profissional</h3>
              <dl className="record-detail profile-grid">
                <div><dt>Formação declarada</dt><dd>{format("academic_background", data.profile.academic_background)}</dd></div>
                <div><dt>Disciplinas</dt><dd>{data.profile.subjects.length ? data.profile.subjects.join(", ") : "—"}</dd></div>
                <div><dt>Experiência</dt><dd>{format("experience", data.profile.experience)}</dd></div>
                <div><dt>Modalidade</dt><dd>{format("modality", data.profile.modality)}</dd></div>
                <div><dt>Preço por aula</dt><dd>{format("price_cents", data.profile.price_cents)}</dd></div>
                <div><dt>Publicado</dt><dd>{format("is_published", data.profile.is_published)}</dd></div>
                <div className="wide"><dt>Bio</dt><dd>{format("bio", data.profile.bio)}</dd></div>
              </dl>
            </section>

            <section aria-labelledby="dossier-requirements">
              <h3 id="dossier-requirements">Requisitos da política</h3>
              {!data.requirements.job_id && <p className="muted">A análise técnica automática deste envio ainda não terminou: nenhuma decisão é possível.</p>}
              <ul className="requirements" data-testid="requirements">
                {data.requirements.items.map((item) => {
                  const source = requirementSource(item);
                  return (
                    <li key={item.requirement}>
                      <span>{REQUIREMENT_LABEL[item.requirement] ?? item.requirement}</span>
                      <Badge tone={item.satisfied ? "success" : "warning"}>
                        {source === "automated" ? "Comprovado (automático)" : source === "human" ? "Comprovado (revisão humana)" : item.human_reviewable ? "Requer revisão humana" : "Pendente"}
                      </Badge>
                      {item.last_human_result && !item.human_review_id && (
                        <small className="muted">Última revisão: {format("result", item.last_human_result)}{item.last_human_review_current ? "" : " (documento substituído)"}</small>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>

            <section aria-labelledby="dossier-documents">
              <h3 id="dossier-documents">Documentos</h3>
              <p className="muted">Arquivos privados. O acesso gera registro de auditoria e um link válido por 60 segundos, apenas para você.</p>
              <Table
                rows={data.documents_current.map((d) => ({ ...d, kind: KIND_LABEL[String(d.kind)] ?? d.kind }))}
                columns={["kind", "version", "status", "inspection_status", "content_type", "uploaded_at"]}
                render={(row) => {
                  const id = String(row.id);
                  return links[id] ? (
                    <a href={links[id]} target="_blank" rel="noopener noreferrer">Abrir documento (expira em 60 s)</a>
                  ) : data.permissions.verify ? (
                    <Button size="sm" variant="secondary" disabled={!!opening} onClick={() => void openDocument(id)}>
                      {opening === id ? "Solicitando…" : "Visualizar"}
                    </Button>
                  ) : (
                    <span className="muted">Sem permissão</span>
                  );
                }}
              />
            </section>

            {data.can_review && (
              <EvidenceForm
                request={request}
                dossier={data}
                onSaved={() => { setNotice("Evidência registrada na trilha de auditoria."); setReload((v) => v + 1); }}
              />
            )}

            <section aria-labelledby="dossier-reviews">
              <h3 id="dossier-reviews">Revisões humanas registradas</h3>
              <Table rows={data.human_reviews} columns={["requirement", "method", "result", "document_version", "reference", "justification", "reviewer_name", "recorded_at"]} />
            </section>

            <section aria-labelledby="dossier-history">
              <h3 id="dossier-history">Histórico</h3>
              <Table rows={data.history} columns={["action", "from_status", "to_status", "detail", "actor_kind", "occurred_at"]} />
            </section>

            <div className="decision-bar" data-testid="decision-bar">
              {data.can_decide && (
                <>
                  <Button disabled={!canApprove(data)} onClick={() => setDecision("approve")} aria-describedby="approve-hint">Aprovar credenciamento</Button>
                  {data.permissions.reject && <Button variant="secondary" onClick={() => setDecision("request-changes")}>Solicitar correções</Button>}
                  {data.permissions.reject && <Button variant="secondary" onClick={() => setDecision("reject")}>Não aprovar</Button>}
                </>
              )}
              {data.can_revoke && <Button variant="secondary" onClick={() => setDecision("revoke")}>Suspender credenciamento</Button>}
              <Button variant="secondary" onClick={onClose}>Fechar</Button>
              {data.can_decide && !canApprove(data) && (
                <p id="approve-hint" className="muted">
                  {data.permissions.approve ? "Aprovação disponível quando todos os requisitos estiverem comprovados." : "Sua função não aprova credenciamentos."}
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </Dialog>
    {data && decision && (
      <DecisionDialog
        request={request}
        teacherId={data.teacher_id}
        kind={decision}
        onCancel={() => setDecision(null)}
        onDone={(message) => { setDecision(null); onDone(message); }}
      />
    )}
    </>
  );
}

function EvidenceForm({ request, dossier, onSaved }: { request: Request; dossier: Dossier; onSaved: () => void }) {
  const rules = dossier.human_rules;
  const [requirement, setRequirement] = useState(rules[0]?.requirement ?? "");
  const rule = rules.find((r) => r.requirement === requirement);
  const [method, setMethod] = useState(rule?.allowed_methods[0] ?? "");
  const [result, setResult] = useState("passed");
  const [checks, setChecks] = useState<string[]>([]);
  const [reference, setReference] = useState("");
  const [justification, setJustification] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const doc = dossier.documents_current
    .filter((d) => d.kind === rule?.document_kind)
    .sort((a, b) => Number(b.version) - Number(a.version))[0];

  const changeRequirement = (value: string) => {
    setRequirement(value);
    setMethod(rules.find((r) => r.requirement === value)?.allowed_methods[0] ?? "");
    setChecks([]);
  };
  const needsReference = method !== "document_examination";
  const complete = !!rule && rule.required_checks.every((c) => checks.includes(c));
  const valid = !!doc && !!method && justificationOk(justification) && (!needsReference || reference.trim().length >= 3) && (result !== "passed" || complete);

  const submit = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    if (!valid || lock.current || !doc) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await request(`/v1/admin/trust/teachers/${encodeURIComponent(dossier.teacher_id)}/evidence`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requirement, method, document_id: doc.id, result, checks,
          reference: needsReference ? reference.trim() : null, justification: justification.trim(),
        }),
      });
      if (!r.ok) { setError(await responseError(r)); return; }
      setChecks([]); setReference(""); setJustification("");
      onSaved();
    } catch {
      setError("Falha de rede. Atualize o dossiê antes de tentar novamente.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, [valid, doc, request, dossier.teacher_id, requirement, method, result, checks, needsReference, reference, justification, onSaved]);

  return (
    <section aria-labelledby="evidence-title" className="evidence">
      <h3 id="evidence-title">Registrar evidência humana</h3>
      <p className="muted">Abra o documento antes de registrar. Não copie números de CPF, RG ou do documento: use protocolo, URL do registro ou identificador do certificado.</p>
      <form className="evidence-form" onSubmit={(e) => void submit(e)} noValidate>
        <label>
          Requisito
          <select value={requirement} onChange={(e) => changeRequirement(e.target.value)}>
            {rules.map((r) => <option key={r.requirement} value={r.requirement}>{REQUIREMENT_LABEL[r.requirement] ?? r.requirement}</option>)}
          </select>
        </label>
        <label>
          Método de verificação
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            {rule?.allowed_methods.map((m) => <option key={m} value={m}>{METHOD_LABEL[m] ?? m}</option>)}
          </select>
        </label>
        <p className="muted wide">
          Documento conferido: {doc ? `${KIND_LABEL[String(doc.kind)] ?? String(doc.kind)} — versão ${String(doc.version)}` : "nenhum documento vigente"}
        </p>
        <fieldset className="wide">
          <legend>Resultado</legend>
          {(["passed", "failed", "inconclusive"] as const).map((value) => (
            <label key={value} className="radio">
              <input type="radio" name="evidence-result" value={value} checked={result === value} onChange={() => setResult(value)} />
              {value === "passed" ? "Comprovado" : value === "failed" ? "Não comprovado" : "Inconclusivo"}
            </label>
          ))}
        </fieldset>
        <fieldset className="wide">
          <legend>Conferências realizadas{result === "passed" ? " (todas obrigatórias para comprovar)" : ""}</legend>
          {rule?.required_checks.map((c) => (
            <label key={c} className="radio">
              <input type="checkbox" checked={checks.includes(c)} onChange={(e) => setChecks((prev) => e.target.checked ? [...prev, c] : prev.filter((x) => x !== c))} />
              {CHECK_LABEL[c] ?? c}
            </label>
          ))}
        </fieldset>
        {needsReference && (
          <label className="wide">
            Referência verificável da fonte
            <input value={reference} maxLength={300} onChange={(e) => setReference(e.target.value)} aria-describedby="reference-hint" />
            <small id="reference-hint" className="muted">Ex.: protocolo de consulta, URL do registro, identificador do certificado.</small>
          </label>
        )}
        <label className="wide">
          Justificativa ({MIN_JUSTIFICATION} a 500 caracteres)
          <textarea value={justification} minLength={MIN_JUSTIFICATION} maxLength={500} onChange={(e) => setJustification(e.target.value)} />
        </label>
        {error && <div role="alert" className="inline-alert wide">{error}</div>}
        <div className="wide">
          <Button type="submit" disabled={busy || !valid}>{busy ? "Registrando…" : "Registrar evidência"}</Button>
        </div>
      </form>
    </section>
  );
}

const DECISION_COPY: Record<Decision, { title: string; confirm: string; done: string }> = {
  approve: { title: "Aprovar credenciamento", confirm: "Confirmar aprovação", done: "Credenciamento aprovado e registrado na auditoria." },
  "request-changes": { title: "Solicitar correções", confirm: "Enviar solicitação", done: "Correções solicitadas ao professor." },
  reject: { title: "Não aprovar credenciamento", confirm: "Confirmar não aprovação", done: "Decisão de não aprovação registrada." },
  revoke: { title: "Suspender credenciamento aprovado", confirm: "Confirmar suspensão", done: "Credenciamento suspenso; o perfil saiu da vitrine." },
};

function DecisionDialog({ request, teacherId, kind, onCancel, onDone }: { request: Request; teacherId: string; kind: Decision; onCancel: () => void; onDone: (message: string) => void }) {
  const [justification, setJustification] = useState("");
  const [reasons, setReasons] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const copy = DECISION_COPY[kind];
  const options = kind === "reject" ? REJECT_REASONS : kind === "revoke" ? REVOKE_REASONS : null;
  const valid = justificationOk(justification) && (kind !== "request-changes" || reasons.length > 0) && (!options || !!reason);

  const submit = async () => {
    if (!valid || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    const body = kind === "request-changes" ? { reasons, justification: justification.trim() } : options ? { reason, justification: justification.trim() } : { justification: justification.trim() };
    try {
      const r = await request(`/v1/admin/trust/teachers/${encodeURIComponent(teacherId)}/${kind}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!r.ok) { setError(await responseError(r)); return; }
      onDone(copy.done);
    } catch {
      setError("Falha de rede. Atualize o dossiê antes de tentar novamente.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => { if (!lock.current) onCancel(); }}
      title={copy.title}
      description="A justificativa fica na trilha de auditoria e não é exibida ao professor."
      footer={<><Button onClick={() => void submit()} disabled={busy || !valid}>{busy ? "Enviando…" : copy.confirm}</Button><Button variant="secondary" disabled={busy} onClick={onCancel}>Cancelar</Button></>}
    >
      <div className="evidence-form" data-testid="decision-dialog">
        {kind === "request-changes" && (
          <fieldset className="wide">
            <legend>O que o professor precisa corrigir</legend>
            {Object.entries(CHANGE_REASONS).map(([value, label]) => (
              <label key={value} className="radio">
                <input type="checkbox" checked={reasons.includes(value)} onChange={(e) => setReasons((prev) => e.target.checked ? [...prev, value] : prev.filter((x) => x !== value))} />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        {options && (
          <label className="wide">
            Motivo
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Selecione</option>
              {Object.entries(options).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        )}
        <label className="wide" htmlFor="decision-justification">Justificativa ({MIN_JUSTIFICATION} a 500 caracteres)</label>
        <textarea id="decision-justification" className="wide" value={justification} minLength={MIN_JUSTIFICATION} maxLength={500} onChange={(e) => setJustification(e.target.value)} />
        {error && <div role="alert" className="inline-alert wide">{error}</div>}
      </div>
    </Dialog>
  );
}
