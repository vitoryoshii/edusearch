/**
 * Identificação institucional e canais oficiais do EduSearch: FONTE ÚNICA para website, PWA e
 * Admin. O backend (apps/api/app/institutional.py) tem um teste que exige os mesmos valores.
 *
 * Marca (brand) e nome empresarial cadastral (registeredName) são campos separados. Dados não
 * fornecidos ficam `null` (nome empresarial cadastral e logradouro): nunca preencha por presunção.
 * Eles são controle interno anterior à vigência e não aparecem na interface pública.
 */
import data from "./institutional.json" with { type: "json" };

export type ChannelKey = "contact" | "support" | "finance" | "privacy" | "legal" | "commercial" | "security";
export type Channel = { email: string; label: string; purpose: string };

export type Institutional = {
  product: string;
  /** Marca empresarial (não é o nome empresarial registrado). */
  brand: string;
  /** Nome empresarial registrado no CNPJ — pendente enquanto `null`. */
  registeredName: string | null;
  cnpj: string;
  /** Enquadramento informado (MEI): controle interno, não exibido nos documentos. */
  legalForm: string;
  /** Localização pública aprovada ("São Paulo – SP, Brasil"). */
  location: string;
  /** Logradouro cadastral completo — não fornecido enquanto `null`. */
  address: string | null;
  websiteUrl: string;
  appUrl: string;
  signature: string;
  copyright: string;
  documentVersion: string;
  channels: Record<ChannelKey, Channel>;
};

export const INSTITUTIONAL: Institutional = data as Institutional;

/** Ordem de exibição dos canais (rodapé e página de contato). */
export const CHANNEL_ORDER: readonly ChannelKey[] = ["contact", "support", "finance", "legal", "privacy", "security", "commercial"];

/** "EduSearch — uma solução VyteTech Solutions. CNPJ: 68.154.130/0001-12." */
export const INSTITUTIONAL_SIGNATURE = `${INSTITUTIONAL.signature} CNPJ: ${INSTITUTIONAL.cnpj}.`;

/** Rodapé institucional padronizado (website e PWA), na ordem de exibição. */
export const INSTITUTIONAL_FOOTER: readonly string[] = [
  INSTITUTIONAL.signature,
  `CNPJ: ${INSTITUTIONAL.cnpj}`,
  `${INSTITUTIONAL.location}.`,
  INSTITUTIONAL.copyright,
];

/**
 * Copyright curto ("© 2026 EduSearch"), para superfícies mínimas como a tela de acesso. Derivado de
 * `copyright`: o ano e o nome continuam com fonte única.
 */
export const COMPACT_COPYRIGHT: string = INSTITUTIONAL.copyright.replace(/\.\s*Todos os direitos reservados\.?$/, "");

export const mailto = (key: ChannelKey) => `mailto:${INSTITUTIONAL.channels[key].email}`;
