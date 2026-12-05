import { StrictMode, Suspense, lazy, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button, Card, Dialog, ErrorState, LoadingState, Logo } from "@edusearch/ui";
import "@fontsource-variable/inter";
import { AdminAuthProvider, useAdminAuth } from "./auth";
const CatalogManager = lazy(() => import("./catalog").then(module => ({ default: module.CatalogManager })));
const LessonProtectionMonitor = lazy(() => import("./lessons").then(module => ({ default: module.LessonProtectionMonitor })));
const CredentialingCenter = lazy(() => import("./credentialing").then(module => ({ default: module.CredentialingCenter })));
const TrustMonitor = lazy(() => import("./trust").then(module => ({ default: module.TrustMonitor })));
import { AppShell } from "./shell";
import { ModuleTable } from "./module-table";
import { Dashboard } from "./dashboard";
import { justificationValid, responseError, type TeacherAction } from "./operations";
import "./styles.css";

type List = { items: Record<string, unknown>[]; limit: number; offset: number };
const pages = [
  ["/", "Visão geral", "/v1/admin/dashboard"], ["/students", "Alunos", "/v1/admin/students"],
  ["/teachers", "Professores", "/v1/admin/teachers"], ["/credentialing", "Credenciamento", "/v1/admin/trust/queue"], ["/trust", "Trust Engine", "/v1/admin/trust"],
  ["/catalog", "Catálogo Acadêmico", "/v1/admin/catalog-stats"], ["/protection", "Proteção de Aula", "/v1/admin/lessons/protection"],
  ["/lessons", "Aulas e reservas", "/v1/admin/lessons"], ["/payments", "Transações", "/v1/admin/payments"],
  ["/payout-accounts", "Contas de recebimento", "/v1/admin/payout-accounts"], ["/notifications", "Notificações", "/v1/admin/notifications"],
  ["/audit", "Auditoria", "/v1/admin/audit"], ["/administrators", "Administradores", "/v1/admin/administrators"],
] as const;
function Login() {
  const { renderGoogle } = useAdminAuth();
  const slot = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => { if (slot.current) void renderGoogle(slot.current).catch(() => setError(true)); }, [renderGoogle]);
  return <main className="gate"><Card><Logo /><h1>Acesso administrativo</h1><p>Entre com sua conta Google autorizada. A permissão é conferida no servidor.</p><div ref={slot} className="google-slot" />{error && <ErrorState title="Login indisponível" description="Não foi possível carregar o Google. Atualize a página e tente novamente." />}</Card></main>;
}
function Shell() {
  const { signOut, request } = useAdminAuth();
  const [path, setPath] = useState(location.pathname);
  const [data, setData] = useState<List | Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [offset, setOffset] = useState(0);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const filter = filters[path] ?? "";
  const [environment, setEnvironment] = useState("production");
  const [action, setAction] = useState<TeacherAction | null>(null);
  const [justification, setJustification] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const mutationLock = useRef(false);
  const specialized = ["/credentialing", "/trust", "/protection", "/catalog"].includes(path);
  const financial = ["/", "/payments", "/payout-accounts"].includes(path);
  const navigate = (next: string) => { if (mutationLock.current) return; history.pushState({}, "", next); dispatchEvent(new PopStateEvent("popstate")); };
  useEffect(() => {
    const listener = () => { setPath(location.pathname); setOffset(0); setAction(null); setActionError(null); setSuccess(null); };
    addEventListener("popstate", listener); return () => removeEventListener("popstate", listener);
  }, []);
  useEffect(() => {
    setData(null); setError(null);
    if (specialized) { setLoading(false); return; }
    const endpoint = pages.find(([p]) => p === path)?.[2];
    if (!endpoint) { setError("Módulo não encontrado."); setLoading(false); return; }
    const controller = new AbortController();
    const params = new URLSearchParams(path === "/" ? { days: "30" } : { limit: "25", offset: String(offset) });
    if (financial) params.set("environment", environment);
    if (filter && path === "/students") params.set("q", filter);
    if (filter && path === "/teachers") params.set("status", filter);
    setLoading(true);
    void request(`${endpoint}?${params}`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(await responseError(response));
      const result = await response.json() as List | Record<string, unknown>;
      if (!controller.signal.aborted) setData(result);
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha ao carregar dados."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [offset, path, refresh, request, specialized, financial, filter, environment]);
  const closeAction = () => { if (mutationLock.current) return; setAction(null); setJustification(""); setActionError(null); };
  const runAction = async () => {
    if (!action || mutationLock.current || !justificationValid(justification)) return;
    mutationLock.current = true; setSubmitting(true); setActionError(null); setSuccess(null);
    try {
      const response = await request(`/v1/admin/teachers/${encodeURIComponent(action.id)}/${action.next}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ justification: justification.trim() }),
      });
      if (!response.ok) { setActionError(await responseError(response)); return; }
      setAction(null); setJustification(""); setSuccess("Ação concluída e registrada na auditoria."); setRefresh(value => value + 1);
    } catch { setActionError("Falha de rede ao concluir a ação. Atualize o registro antes de tentar novamente."); }
    finally { mutationLock.current = false; setSubmitting(false); }
  };
  const list = data && "items" in data && Array.isArray(data.items) ? data as List : null;
  const title = pages.find(([p]) => p === path)?.[1] ?? "Módulo não encontrado";
  return <AppShell path={path} title={title} pages={pages} navigate={navigate} signOut={signOut}>
    <div className="module-toolbar">
      {financial && <label>Ambiente financeiro<select value={environment} onChange={e => { setEnvironment(e.target.value); setOffset(0); }}><option value="production">Produção</option><option value="sandbox">Sandbox — valores de teste</option></select></label>}
      {(path === "/teachers" || path === "/students") && <form key={path} onSubmit={e => { e.preventDefault(); const value = String(new FormData(e.currentTarget).get("filter") ?? "").trim(); setFilters(previous => ({ ...previous, [path]: value })); setOffset(0); }}>
        <label>{path === "/teachers" ? "Situação do perfil" : "Nome do aluno"}{path === "/teachers" ? <select name="filter" defaultValue={filter}><option value="">Todos</option><option value="pending">Pendente</option><option value="approved">Aprovado</option><option value="rejected">Rejeitado</option></select> : <input name="filter" maxLength={80} defaultValue={filter} />}</label><Button type="submit" variant="secondary">Filtrar</Button>
      </form>}
      {!specialized && <Button variant="secondary" disabled={loading} onClick={() => setRefresh(value => value + 1)}>Atualizar</Button>}
    </div>
    {financial && environment === "sandbox" && <p className="sandbox-banner" role="status">Sandbox: valores de teste, sem receita real.</p>}
    {success && <p role="status" className="success-notice">{success}</p>}
    {loading && <LoadingState label="Carregando dados" />}
    {error && <ErrorState title="Dados indisponíveis" description={error} />}
    <Suspense fallback={<LoadingState label="Carregando módulo" />}>{path === "/credentialing" && <CredentialingCenter request={request} />}{path === "/trust" && <TrustMonitor request={request} />}{path === "/protection" && <LessonProtectionMonitor request={request} />}{path === "/catalog" && <CatalogManager request={request} />}</Suspense>
    {!specialized && !loading && !error && !list && data && <Dashboard data={data} />}
    {!loading && !error && list && <ModuleTable key={path} path={path} rows={list.items} onTeacher={path === "/teachers" ? value => { setAction(value); setActionError(null); setJustification(""); } : undefined} />}
    {list && !loading && !error && <footer><Button variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - list.limit))}>Anterior</Button><span>{list.items.length ? `${offset + 1}–${offset + list.items.length}` : "Nenhum registro"}</span><Button variant="secondary" disabled={list.items.length < list.limit} onClick={() => setOffset(offset + list.limit)}>Próxima</Button></footer>}
    <Dialog open={!!action} onClose={closeAction} title="Confirmar ação administrativa" description="A justificativa será registrada na auditoria. A aprovação exige credenciamento concluído na Central de credenciamento." footer={<><Button onClick={() => void runAction()} disabled={submitting || !justificationValid(justification)}>{submitting ? "Enviando…" : "Confirmar"}</Button><Button variant="secondary" disabled={submitting} onClick={closeAction}>Cancelar</Button></>}>
      <label htmlFor="action-justification">Justificativa obrigatória (3 a 500 caracteres)</label><textarea id="action-justification" value={justification} onChange={e => setJustification(e.target.value)} minLength={3} maxLength={500} />
      {actionError && <div role="alert"><p>{actionError}</p><a href="/credentialing">Abrir a Central de credenciamento</a></div>}
    </Dialog>
  </AppShell>;
}
function Protected() {
  const { status } = useAdminAuth();
  if (status === "loading" || status === "checking") return <LoadingState label="Validando acesso administrativo" />;
  if (status === "signed_out") return <Login />;
  if (status === "forbidden") return <main className="gate"><ErrorState title="Acesso restrito" description="Sua conta foi autenticada, mas não possui uma função administrativa ativa." /></main>;
  if (status === "error") return <main className="gate"><ErrorState title="Não foi possível validar o acesso" description="Tente novamente. Nenhum acesso é concedido enquanto a validação falhar." /></main>;
  return <Shell />;
}
createRoot(document.getElementById("root")!).render(<StrictMode><AdminAuthProvider><Protected /></AdminAuthProvider></StrictMode>);
