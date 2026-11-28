export const GITHUB_URL = "https://github.com/vitoryoshii/edusearch";

/** URL pública do aplicativo de demonstração (opcional). Sem valor, o link não aparece. */
export const APP_URL = (import.meta.env.VITE_APP_URL || "https://app.edusearch.com.br").replace(/\/$/, "");
export const STUDENT_SIGNUP_URL = `${APP_URL}/?next=${encodeURIComponent("/conta/boas-vindas?audience=student")}`;
export const TEACHER_SIGNUP_URL = `${APP_URL}/?next=${encodeURIComponent("/conta/boas-vindas?audience=teacher")}`;

export const NAV_LINKS = [
  { href: "#como-funciona", label: "Como funciona" },
  { href: "#diferenciais", label: "Diferenciais" },
  { href: "#estudantes", label: "Para estudantes" },
  { href: "#professores", label: "Para professores" },
  { href: "#protecao", label: "Proteção de Aula" },
  { href: "#parcerias", label: "Instituições" },
  { href: "#duvidas", label: "Dúvidas" },
  { href: "#sobre", label: "Sobre" },
] as const;

/**
 * Termos de Uso e Política de Privacidade (gerados de docs/legal no build).
 * Documentos preliminares são acessíveis com aviso explícito de não vigência.
 */
export const LEGAL_LINKS = [
  { href: "/termos-de-uso", label: "Termos de Uso" },
  { href: "/politica-de-privacidade", label: "Política de Privacidade" },
  { href: "/politica-de-cookies", label: "Política de Cookies" },
  { href: "/termos-do-professor", label: "Termos do Professor" },
  { href: "/cancelamento-reembolso", label: "Cancelamento e Reembolso" },
  { href: "/protecao-de-aula", label: "Proteção de Aula" },
  { href: "/diretrizes-da-comunidade", label: "Diretrizes da Comunidade" },
] as const;

export function trackConversion(name: "student_signup" | "teacher_signup" | "institution_interest" | "commercial_journey") {
  window.dispatchEvent(new CustomEvent("edusearch:conversion", { detail: { name, source: "website" } }));
}
