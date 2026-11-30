import { Navigate, useParams, type RouteObject } from "react-router";

/** Troca ":id" pelo parâmetro da URL antiga (ex.: /aluno/aulas/abc → /conta/aulas/abc). */
function Redirect({ to }: { to: string }) {
  const { id } = useParams();
  return <Navigate to={id ? to.replace(":id", encodeURIComponent(id)) : to.replace("/:id", "")} replace />;
}

const go = (to: string) => <Redirect to={to} />;

/**
 * Produção (sem VITE_DEMO_MODE): as antigas áreas de demonstração (/aluno, /professor,
 * /perfil-de-acesso) não existem mais. Links antigos levam ao fluxo real equivalente; a área
 * autenticada exige login, então ninguém vê dados fictícios.
 */
export const legacyRedirects: RouteObject[] = [
  { path: "perfil-de-acesso", element: go("/") },
  {
    path: "aluno",
    children: [
      { index: true, element: go("/conta") },
      { path: "buscar", element: go("/conta/explorar") },
      { path: "assistente", element: go("/conta/recomendacoes") },
      { path: "recomendados", element: go("/conta/recomendacoes") },
      { path: "professores/:id", element: go("/conta/professores/:id") },
      { path: "professores/:id/agendar", element: go("/conta/professores/:id") },
      { path: "aulas", element: go("/conta/aulas") },
      { path: "aulas/:id", element: go("/conta/aulas/:id") },
      { path: "pagamento/:id", element: go("/conta/pagamentos") },
      { path: "progresso", element: go("/conta/estudos") },
      { path: "perfil", element: go("/conta/perfil") },
      { path: "*", element: go("/conta") },
    ],
  },
  {
    path: "professor",
    children: [
      { index: true, element: go("/conta") },
      { path: "perfil", element: go("/conta/perfil-profissional") },
      { path: "especialidades", element: go("/conta/perfil-profissional") },
      { path: "disponibilidade", element: go("/conta/agenda") },
      { path: "agenda", element: go("/conta/agenda") },
      { path: "aulas", element: go("/conta/aulas") },
      { path: "aulas/:id", element: go("/conta/aulas/:id") },
      { path: "recebimentos", element: go("/conta/pagamentos") },
      { path: "beneficios", element: go("/conta/pagamentos") },
      { path: "configuracoes", element: go("/conta/configuracoes") },
      { path: "*", element: go("/conta") },
    ],
  },
];
