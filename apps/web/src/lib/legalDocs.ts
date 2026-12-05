/**
 * Endereços públicos dos documentos jurídicos (páginas geradas pelo website a partir de docs/legal).
 * Puro: testado em scripts/unit.test.mjs.
 *
 * Os links ficam sempre acessíveis; cada página informa a versão, a data de atualização e, quando
 * houver, a data de início de vigência. Isso NÃO registra aceite: o aceite só existe pelo fluxo versionado (/v1/me/legal).
 */
export const LEGAL_SITE = "https://edusearch.com.br";

export const LEGAL_DOCS = {
  terms: { slug: "termos-de-uso", label: "Termos de Uso" },
  privacy: { slug: "politica-de-privacidade", label: "Política de Privacidade" },
  cookies: { slug: "politica-de-cookies", label: "Política de Cookies" },
  teacher: { slug: "termos-do-professor", label: "Termos do Professor" },
  refund: { slug: "cancelamento-reembolso", label: "Política de Cancelamento e Reembolso" },
  protection: { slug: "protecao-de-aula", label: "Política de Proteção de Aula" },
  community: { slug: "diretrizes-da-comunidade", label: "Diretrizes da Comunidade" },
} as const;

export type LegalDocKey = keyof typeof LEGAL_DOCS;

export const legalDocUrl = (key: LegalDocKey) => `${LEGAL_SITE}/${LEGAL_DOCS[key].slug}`;

/** Documentos apresentados em cada fluxo (sempre com link). */
export const FLOW_DOCS = {
  booking: ["terms", "refund", "protection"],
  teacher: ["teacher", "terms", "community"],
  student: ["terms", "privacy", "community"],
  credentialing: ["privacy", "teacher"],
} as const satisfies Record<string, readonly LegalDocKey[]>;

export const CONTACT_URL = `${LEGAL_SITE}/contato`;
