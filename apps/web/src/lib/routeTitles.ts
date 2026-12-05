/**
 * Títulos das páginas (document.title), em português. Regra pura, testada em scripts/unit.test.mjs.
 *
 * Toda rota real da conta (/conta/...) precisa de título próprio: sem ele, a aba exibia
 * "Página não encontrada" em telas válidas (Agenda, Explorar, Aulas, Pagamentos…), o que confunde
 * o usuário e quem usa leitor de tela (WCAG 2.4.2 — página com título).
 */
export const ROUTE_TITLES: Record<string, string> = {
  "/": "Entrar",
  "/auth/confirmacao": "Confirmação de e-mail",
  "/auth/nova-senha": "Nova senha",
  "/perfil-de-acesso": "Escolha seu perfil",
  "/conta": "Minha conta",
  "/conta/perfil": "Meu perfil",
  "/conta/configuracoes": "Configurações da conta",
  "/conta/boas-vindas": "Boas-vindas",
  "/conta/cadastro/aluno": "Cadastro de aluno",
  "/conta/cadastro/professor": "Cadastro de professor",
  "/conta/credenciamento": "Credenciamento",
  "/conta/recomendacoes": "Recomendações",
  "/conta/estudos": "Meus estudos",
  "/conta/agenda": "Agenda",
  "/conta/agenda/google/retorno": "Conectando o Google Agenda",
  "/conta/explorar": "Explorar professores",
  "/conta/aulas": "Minhas aulas",
  "/conta/pagamentos": "Pagamentos",
  "/conta/perfil-profissional": "Perfil profissional",
  "/aluno": "Início do aluno",
  "/aluno/buscar": "Buscar professores",
  "/aluno/assistente": "Assistente EduSearch",
  "/aluno/recomendados": "Professores recomendados",
  "/aluno/agendamento/resumo": "Resumo do agendamento",
  "/aluno/aulas": "Minhas aulas",
  "/aluno/progresso": "Meu progresso",
  "/aluno/perfil": "Perfil e configurações",
  "/professor": "Painel do professor",
  "/professor/perfil": "Perfil profissional",
  "/professor/especialidades": "Especialidades",
  "/professor/disponibilidade": "Disponibilidade",
  "/professor/agenda": "Agenda",
  "/professor/aulas": "Aulas agendadas",
  "/professor/recebimentos": "Recebimentos",
  "/professor/beneficios": "Comissão e benefícios",
  "/professor/configuracoes": "Configurações",
};

export function titleFor(pathname: string): string {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (ROUTE_TITLES[path]) return ROUTE_TITLES[path];
  if (/^\/conta\/professores\/[^/]+$/.test(path)) return "Perfil do professor";
  if (/^\/conta\/aulas\/[^/]+$/.test(path)) return "Detalhes da aula";
  if (/^\/conta\/pagamentos\/[^/]+$/.test(path)) return "Pagamento da aula";
  if (/^\/aluno\/professores\/[^/]+\/agendar$/.test(path)) return "Escolher horário";
  if (/^\/aluno\/professores\/[^/]+$/.test(path)) return "Perfil do professor";
  if (/^\/(aluno|professor)\/aulas\/[^/]+$/.test(path)) return "Aula online";
  if (/^\/aluno\/pagamento\/[^/]+$/.test(path)) return "Pagamento da aula";
  return "Página não encontrada";
}
