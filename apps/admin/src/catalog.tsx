import { useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Card, Dialog, ErrorState, LoadingState } from "@edusearch/ui";

type Request = (path: string, init?: RequestInit) => Promise<Response>;
type Row = Record<string, unknown>;
type Kind = "subjects" | "categories" | "specialties" | "aliases" | "levels" | "goals" | "requests";
type Page = { items: Row[]; total: number; limit: number; offset: number };

const TABS: [Kind, string][] = [
  ["subjects", "Disciplinas"],
  ["categories", "Categorias"],
  ["specialties", "Especialidades"],
  ["aliases", "Sinônimos"],
  ["requests", "Solicitações"],
  ["levels", "Níveis de ensino"],
  ["goals", "Objetivos"],
];
const COLUMNS: Record<Kind, [string, string][]> = {
  subjects: [["name", "Nome"], ["slug", "Slug"], ["category", "Categoria"], ["teachers", "Professores"], ["lessons", "Aulas"], ["sort_order", "Ordem"]],
  categories: [["name", "Nome"], ["slug", "Slug"], ["subjects", "Disciplinas"], ["sort_order", "Ordem"]],
  specialties: [["name", "Nome"], ["slug", "Slug"], ["subject_name", "Disciplina"], ["teachers", "Professores"], ["sort_order", "Ordem"]],
  aliases: [["alias", "Sinônimo"], ["subject_name", "Disciplina"]],
  levels: [["name", "Nome"], ["code", "Código"], ["sort_order", "Ordem"]],
  goals: [["name", "Nome"], ["slug", "Slug"], ["sort_order", "Ordem"]],
  requests: [["name", "Sugestão"], ["category", "Categoria sugerida"], ["requester", "Quem sugeriu"], ["note", "Observação"], ["created_at", "Recebida em"]],
};
const CREATABLE: Kind[] = ["subjects", "categories", "specialties", "aliases", "goals"];
const ERRORS: Record<string, string> = {
  catalog_duplicate: "Já existe um registro com este nome, slug ou sinônimo.",
  catalog_unpublish_forbidden: "Registro publicado não volta a rascunho: desative-o para ocultá-lo.",
  subject_request_resolved: "Esta sugestão já foi decidida.",
  admin_permission_required: "Você não possui permissão para esta ação.",
};
const fmt = (key: string, v: unknown) =>
  v === null || v === undefined || v === "" ? "—" : key.endsWith("_at") && typeof v === "string" ? new Date(v).toLocaleString("pt-BR") : String(v);

/**
 * Catálogo Acadêmico: categorias, disciplinas, especialidades, sinônimos, níveis, objetivos e
 * sugestões. Tudo é conferido e auditado no servidor (catalog.read / catalog.manage). Não há
 * exclusão de disciplina, categoria ou especialidade: desativar oculta da escolha e preserva
 * cadastros e aulas. Só sinônimos podem ser removidos.
 */
export function CatalogManager({ request }: { request: Request }) {
  const [kind, setKind] = useState<Kind>("subjects");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<"" | "true" | "false">("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const [resolving, setResolving] = useState<Row | null>(null);
  const [categories, setCategories] = useState<Row[]>([]);
  const [stats, setStats] = useState<Record<string, number> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void request("/v1/admin/catalog-stats", { signal: controller.signal })
      .then(async (r) => {
        if (r.ok) setStats((await r.json()) as Record<string, number>);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [request, refresh]);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    const filter = kind === "requests" && active === "" ? "&active=true" : active ? `&active=${active}` : "";
    void request(`/v1/admin/catalog/${kind}?limit=25&offset=${offset}&q=${encodeURIComponent(query)}${filter}`, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) {
          setError(r.status === 403 ? "Você não possui permissão para o Catálogo Acadêmico." : "Não foi possível carregar o catálogo.");
          return;
        }
        setPage((await r.json()) as Page);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Não foi possível carregar o catálogo.");
      });
    return () => controller.abort();
  }, [request, kind, query, active, offset, refresh]);

  useEffect(() => {
    const controller = new AbortController();
    void request("/v1/admin/catalog/categories?limit=100", { signal: controller.signal })
      .then(async (r) => {
        if (r.ok) setCategories(((await r.json()) as Page).items);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [request, refresh]);

  const send = async (path: string, method: string, body?: Row) => {
    setNotice(null);
    const r = await request(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) {
      const data = (await r.json().catch(() => null)) as { code?: string; detail?: string } | null;
      throw new Error((data?.code && ERRORS[data.code]) ?? data?.detail ?? "A ação não foi concluída.");
    }
    setRefresh((v) => v + 1);
    return (await r.json()) as Row;
  };
  const actionLock = useRef(false);
  const act = (path: string, method: string, body: Row | undefined, done: string) => {
    if (actionLock.current) return;
    actionLock.current = true;
    void send(path, method, body)
      .then(() => setNotice(done))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "A ação não foi concluída."))
      .finally(() => { actionLock.current = false; });
  };

  const switchKind = (k: Kind) => {
    setKind(k);
    setOffset(0);
    setQ("");
    setQuery("");
    setActive("");
    setPage(null);
  };

  return (
    <div className="catalog" data-testid="catalog-manager">
      <div className="metrics" data-testid="catalog-stats" aria-label="Indicadores do catálogo">
        {(
          [
            ["Categorias", "categories_active", "categories"],
            ["Disciplinas", "subjects_active", "subjects"],
            ["Especialidades", "specialties_active", "specialties"],
            ["Sinônimos", "aliases", null],
            ["Solicitações pendentes", "requests_pending", null],
            ["Professores com catálogo", "teachers_with_catalog", null],
          ] as const
        ).map(([label, key, total]) => (
          <Card key={key}>
            <small>{label}</small>
            <strong>{stats ? stats[key] : "—"}</strong>
            {total && stats && <span className="muted">ativas de {stats[total]}</span>}
          </Card>
        ))}
      </div>
      <div className="tabs" role="tablist" aria-label="Seções do catálogo">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "tab active" : "tab"} onClick={() => switchKind(k)}>
            {label}
          </button>
        ))}
      </div>

      <form
        className="filters"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setOffset(0);
          setQuery(q.trim());
        }}
      >
        <label>
          Pesquisar
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, slug ou sinônimo (sem acentos)" maxLength={80} />
        </label>
        <label>
          {kind === "requests" ? "Situação" : "Status"}
          <select value={active} onChange={(e) => { setActive(e.target.value as "" | "true" | "false"); setOffset(0); }}>
            {kind === "requests" ? (
              <>
                <option value="">Pendentes</option>
                <option value="false">Decididas</option>
              </>
            ) : (
              <>
                <option value="">Todos</option>
                <option value="true">Ativos</option>
                <option value="false">Desativados</option>
              </>
            )}
          </select>
        </label>
        <Button type="submit" variant="secondary">Pesquisar</Button>
        {CREATABLE.includes(kind) && <Button type="button" onClick={() => setEditing("new")}>Novo</Button>}
      </form>

      {notice && <p className="ok" role="status">{notice}</p>}
      {error && <ErrorState title="Catálogo" description={error} />}
      {!page && !error && <LoadingState label="Carregando catálogo" />}
      {page && (
        <>
          <p className="muted">{page.total} registro(s)</p>
          {page.items.length === 0 ? (
            <Card><h2>Nenhum registro encontrado</h2><p>Ajuste a pesquisa ou o filtro.</p></Card>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {COLUMNS[kind].map(([, label]) => <th key={label}>{label}</th>)}
                    {kind !== "requests" && kind !== "aliases" && <th>Situação</th>}
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {page.items.map((row) => (
                    <tr key={String(row.id)}>
                      {COLUMNS[kind].map(([key]) => <td key={key}>{fmt(key, row[key])}</td>)}
                      {kind !== "requests" && kind !== "aliases" && (
                        <td>
                          <Badge tone={row.is_active ? "success" : "neutral"}>{row.is_active ? "Ativo" : "Desativado"}</Badge>{" "}
                          {row.status === "draft" && <Badge tone="warning">Rascunho</Badge>}
                        </td>
                      )}
                      <td className="actions">
                        {kind === "requests" ? (
                          <Button size="sm" onClick={() => setResolving(row)} disabled={row.status !== "pending"}>Decidir</Button>
                        ) : (
                          <>
                            <Button size="sm" variant="secondary" onClick={() => setEditing(row)}>Editar</Button>
                            {kind === "aliases" ? (
                              <Button size="sm" variant="secondary" onClick={() => act(`/v1/admin/catalog/aliases/${String(row.id)}`, "DELETE", undefined, "Sinônimo removido.")}>
                                Remover
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => act(`/v1/admin/catalog/${kind}/${String(row.id)}`, "PUT", { is_active: !row.is_active }, row.is_active ? "Registro desativado." : "Registro ativado.")}
                              >
                                {row.is_active ? "Desativar" : "Ativar"}
                              </Button>
                            )}
                            {row.status === "draft" && (
                              <Button size="sm" variant="secondary" onClick={() => act(`/v1/admin/catalog/${kind}/${String(row.id)}`, "PUT", { status: "published" }, "Registro publicado.")}>
                                Publicar
                              </Button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <footer>
            <Button variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - page.limit))}>Anterior</Button>
            <span>Exibindo {page.items.length ? offset + 1 : 0}–{offset + page.items.length} de {page.total}</span>
            <Button variant="secondary" disabled={offset + page.limit >= page.total} onClick={() => setOffset(offset + page.limit)}>Próxima</Button>
          </footer>
        </>
      )}

      {editing && (
        <EditDialog
          kind={kind}
          row={editing === "new" ? null : editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            const id = editing === "new" ? null : String(editing.id);
            await send(id ? `/v1/admin/catalog/${kind}/${id}` : `/v1/admin/catalog/${kind}`, id ? "PUT" : "POST", body);
            setNotice(id ? "Alterações salvas." : "Registro criado.");
            setEditing(null);
          }}
        />
      )}
      {resolving && (
        <ResolveDialog
          row={resolving}
          categories={categories}
          request={request}
          onClose={() => setResolving(null)}
          onResolve={async (body) => {
            await send(`/v1/admin/catalog/requests/${String(resolving.id)}/resolve`, "POST", body);
            setNotice("Sugestão decidida.");
            setResolving(null);
          }}
        />
      )}
    </div>
  );
}

function EditDialog({ kind, row, categories, onClose, onSave }: { kind: Kind; row: Row | null; categories: Row[]; onClose: () => void; onSave: (body: Row) => Promise<void> }) {
  const str = (k: string) => (row && row[k] !== null && row[k] !== undefined ? String(row[k]) : "");
  const [form, setForm] = useState<Record<string, string>>({
    name: str("name"),
    alias: str("alias"),
    slug: str("slug"),
    description: str("description"),
    category_id: str("category_id"),
    subject: str("subject"),
    sort_order: str("sort_order") || "0",
    status: str("status") || "published",
  });
  const [busy, setBusy] = useState(false);
  const mutationLock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (mutationLock.current) return;
    mutationLock.current = true;
    setBusy(true);
    setError(null);
    const body: Row = {};
    if (kind === "aliases") {
      body.alias = form.alias.trim();
      body.subject = form.subject.trim();
    } else {
      body.name = form.name.trim();
      body.description = form.description.trim() || null;
      body.sort_order = Number(form.sort_order) || 0;
      if (!row && form.slug.trim()) body.slug = form.slug.trim();
      if (kind === "subjects" && form.category_id) body.category_id = form.category_id;
      if (kind === "specialties") body.subject = form.subject.trim() || null;
      if (!row && kind !== "levels" && kind !== "goals") body.status = form.status;
    }
    try {
      await onSave(Object.fromEntries(Object.entries(body).filter(([, v]) => v !== "")));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível salvar.");
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  };
  return (
    <Dialog open title={row ? "Editar registro do catálogo" : "Novo registro do catálogo"} onClose={() => { if (!busy) onClose(); }} size="lg">
      <Card>
        <form className="form" onSubmit={(e) => void submit(e)}>
          <h2>{row ? "Editar" : "Novo registro"}</h2>
          {kind === "aliases" ? (
            <>
              <label>Sinônimo<input required minLength={2} maxLength={80} value={form.alias} onChange={(e) => set("alias", e.target.value)} /></label>
              <label>Slug da disciplina<input required value={form.subject} onChange={(e) => set("subject", e.target.value)} placeholder="ex.: calculo-diferencial-e-integral" /></label>
            </>
          ) : (
            <>
              <label>Nome<input required minLength={2} maxLength={80} value={form.name} onChange={(e) => set("name", e.target.value)} /></label>
              {!row && kind !== "levels" && (
                <label>Slug (opcional, permanente)<input value={form.slug} pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={60} onChange={(e) => set("slug", e.target.value)} placeholder="gerado a partir do nome" /></label>
              )}
              {row && <p className="muted">Slug permanente: {str("slug") || str("code")}</p>}
              {kind === "subjects" && (
                <label>
                  Categoria
                  <select required={!row} value={form.category_id} onChange={(e) => set("category_id", e.target.value)}>
                    <option value="">Selecione</option>
                    {categories.map((c) => <option key={String(c.id)} value={String(c.id)}>{String(c.name)}</option>)}
                  </select>
                </label>
              )}
              {kind === "specialties" && (
                <label>Slug da disciplina (vazio = geral)<input value={form.subject} onChange={(e) => set("subject", e.target.value)} placeholder="ex.: ingles" /></label>
              )}
              <label>Descrição (opcional)<textarea maxLength={300} value={form.description} onChange={(e) => set("description", e.target.value)} /></label>
              <label>Ordem<input type="number" min={0} max={100000} value={form.sort_order} onChange={(e) => set("sort_order", e.target.value)} /></label>
              {!row && kind !== "levels" && kind !== "goals" && (
                <label>
                  Publicação
                  <select value={form.status} onChange={(e) => set("status", e.target.value)}>
                    <option value="published">Publicado</option>
                    <option value="draft">Rascunho (não aparece para usuários)</option>
                  </select>
                </label>
              )}
            </>
          )}
          {error && <p className="err" role="alert">{error}</p>}
          <div className="row">
            <Button type="submit" disabled={busy}>{busy ? "Salvando…" : "Salvar"}</Button>
            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancelar</Button>
          </div>
        </form>
      </Card>
    </Dialog>
  );
}

function ResolveDialog({ row, categories, request, onClose, onResolve }: { row: Row; categories: Row[]; request: Request; onClose: () => void; onResolve: (body: Row) => Promise<void> }) {
  const [resolution, setResolution] = useState<"approve" | "duplicate" | "reject">("approve");
  const [category, setCategory] = useState(String(row.category_id ?? ""));
  const [subject, setSubject] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const mutationLock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (mutationLock.current) return;
    mutationLock.current = true;
    setBusy(true);
    setError(null);
    try {
      const body: Row = { resolution, note: note.trim() || null };
      if (resolution === "approve") body.category_id = category;
      if (resolution === "duplicate") {
        // Resolve o slug informado para o id público da disciplina existente.
        const r = await request(`/v1/admin/catalog/subjects?limit=20&q=${encodeURIComponent(subject.trim())}`);
        const items = r.ok ? ((await r.json()) as Page).items : [];
        const hit = items.find((i) => i.slug === subject.trim());
        if (!hit) throw new Error("Disciplina não encontrada: informe o slug exato.");
        body.subject_id = hit.id;
      }
      await onResolve(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível decidir.");
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  };
  return (
    <Dialog open title="Decidir sugestão de disciplina" onClose={() => { if (!busy) onClose(); }} size="lg">
      <Card>
        <form className="form" onSubmit={(e) => void submit(e)}>
          <h2>Sugestão: {String(row.name)}</h2>
          {row.note ? <p className="muted">Observação: {String(row.note)}</p> : null}
          <fieldset>
            <legend>Decisão</legend>
            {(
              [
                ["approve", "Aprovar: criar a disciplina publicada"],
                ["duplicate", "Duplicada: virar sinônimo de uma disciplina existente"],
                ["reject", "Recusar"],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="radio">
                <input type="radio" name="resolution" value={v} checked={resolution === v} onChange={() => setResolution(v)} /> {label}
              </label>
            ))}
          </fieldset>
          {resolution === "approve" && (
            <label>
              Categoria
              <select required value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">Selecione</option>
                {categories.map((c) => <option key={String(c.id)} value={String(c.id)}>{String(c.name)}</option>)}
              </select>
            </label>
          )}
          {resolution === "duplicate" && (
            <label>Slug da disciplina existente<input required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="ex.: libras" /></label>
          )}
          <label>Nota para o histórico (opcional)<textarea maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          {error && <p className="err" role="alert">{error}</p>}
          <div className="row">
            <Button type="submit" disabled={busy}>{busy ? "Enviando…" : "Confirmar"}</Button>
            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancelar</Button>
          </div>
        </form>
      </Card>
    </Dialog>
  );
}
