import { useState, type ReactNode } from "react";
import { Button, Logo, useTheme } from "@edusearch/ui";

type Page = readonly [string, string, string];
const groups = [
  { label: "Visão executiva", paths: ["/"] },
  { label: "Operação", paths: ["/students", "/teachers", "/catalog", "/lessons", "/notifications"] },
  { label: "Confiança e segurança", paths: ["/credentialing", "/trust", "/protection"] },
  { label: "Financeiro", paths: ["/payments", "/payout-accounts"] },
  { label: "Governança", paths: ["/audit", "/administrators"] },
];
export function AppShell({ path, title, pages, navigate, signOut, children }: {
  path: string; title: string; pages: readonly Page[]; navigate: (path: string) => void;
  signOut: () => Promise<void>; children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(() => matchMedia("(max-width: 767px)").matches);
  const { resolved, setPreference } = useTheme();
  const environment = location.hostname === "admin.edusearch.com.br" ? "Produção" : location.hostname === "localhost" || location.hostname === "127.0.0.1" ? "Local" : "Preview / ambiente externo";
  return <div className={`shell${collapsed ? " shell-collapsed" : ""}`}>
    <a className="skip-link" href="#admin-content">Ir para o conteúdo</a>
    <aside className="admin-sidebar">
      <a className="brand" href="/" aria-label="EduSearch — visão geral" onClick={e => { e.preventDefault(); navigate("/"); }}><Logo surface="dark" variant={collapsed && !matchMedia("(max-width: 767px)").matches ? "symbol" : "full"} /></a>
      <Button variant="secondary" size="sm" aria-expanded={!collapsed} aria-controls="admin-navigation" onClick={() => setCollapsed(value => !value)}>{collapsed ? "Abrir menu" : "Recolher menu"}</Button>
      <nav id="admin-navigation" aria-label="Navegação administrativa">{groups.map(group => <div className="nav-group" key={group.label}><p>{group.label}</p>{pages.filter(([p]) => group.paths.includes(p)).map(([p, label]) => <a key={p} href={p} title={label} aria-label={label} aria-current={path === p ? "page" : undefined} onClick={e => { e.preventDefault(); navigate(p); }}>{collapsed ? label.slice(0, 2) : label}</a>)}</div>)}</nav>
      <Button variant="secondary" onClick={() => void signOut()}>Sair</Button>
    </aside>
    <div className="admin-workspace">
      <header className="admin-header"><nav aria-label="Breadcrumb"><ol><li>Admin</li><li aria-current="page">{title}</li></ol></nav><div className="header-tools"><span className="environment">{environment}</span><Button variant="secondary" size="sm" onClick={() => setPreference(resolved === "dark" ? "light" : "dark")}>{resolved === "dark" ? "Tema claro" : "Tema escuro"}</Button><span className="admin-profile">Conta administrativa</span></div></header>
      <main id="admin-content" tabIndex={-1} className="admin-content"><div className="page-heading"><p>Central de operações</p><h1>{title}</h1><p>Acompanhe a operação e consulte os registros de cada módulo.</p></div>{children}</main>
    </div>
  </div>;
}
