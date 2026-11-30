/**
 * Identificação institucional e canais oficiais do EduSearch: FONTE ÚNICA para website, PWA e
 * Admin. O backend (apps/api/app/institutional.py) tem um teste que exige os mesmos valores.
 *
 * Campos ainda não informados ficam `null` (nome empresarial registrado e endereço cadastral):
 * nunca preencha com dados presumidos. A interface mostra "pendente" quando forem nulos.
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
  /** Enquadramento informado (MEI). */
  legalForm: string;
  /** Endereço cadastral — pendente enquanto `null`. */
  address: string | null;
  websiteUrl: string;
  appUrl: string;
  signature: string;
  channels: Record<ChannelKey, Channel>;
};

export const INSTITUTIONAL: Institutional = data as Institutional;

/** Ordem de exibição dos canais (rodapé e página de contato). */
export const CHANNEL_ORDER: readonly ChannelKey[] = ["contact", "support", "finance", "privacy", "security", "legal", "commercial"];

/** "EduSearch — uma solução VyteTech Solutions. CNPJ: 68.154.130/0001-12." */
export const INSTITUTIONAL_SIGNATURE = `${INSTITUTIONAL.signature} CNPJ: ${INSTITUTIONAL.cnpj}.`;

export const mailto = (key: ChannelKey) => `mailto:${INSTITUTIONAL.channels[key].email}`;
