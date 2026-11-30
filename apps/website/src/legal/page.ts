import { CHANNEL_ORDER, INSTITUTIONAL, INSTITUTIONAL_SIGNATURE } from "../../../../packages/ui/src/institutional.ts";
import { escapeHtml, formatDateBR, isApproved, type RenderedDoc } from "./markdown.ts";

/**
 * Página jurídica estática (HTML gerado no build). Puro e testado.
 * Cabeçalho com logo e navegação, aviso de versão, índice, texto e rodapé.
 */
export const SITE_URL = "https://edusearch.com.br";

export const LEGAL_PAGES = [
  { slug: "termos-de-uso", label: "Termos de Uso", short: "Termos" },
  { slug: "politica-de-privacidade", label: "Política de Privacidade", short: "Privacidade" },
  { slug: "politica-de-cookies", label: "Política de Cookies", short: "Cookies" },
  { slug: "termos-do-professor", label: "Termos do Professor", short: "Professor" },
  { slug: "cancelamento-reembolso", label: "Cancelamento e Reembolso", short: "Cancel." },
  { slug: "protecao-de-aula", label: "Política de Proteção de Aula", short: "Proteção" },
  { slug: "diretrizes-da-comunidade", label: "Diretrizes da Comunidade", short: "Comunidade" },
] as const;

export type LegalSlug = (typeof LEGAL_PAGES)[number]["slug"];

/** Tags do <head>: título, descrição, canônica, robots e Open Graph. */
export function renderLegalHead(doc: RenderedDoc): string {
  const url = `${SITE_URL}/${doc.meta.slug}`;
  const title = `${doc.meta.title} — EduSearch`;
  const robots = isApproved(doc.meta) ? "index, follow" : "noindex, follow";
  return [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(doc.meta.description)}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta name="robots" content="${robots}" />`,
    `<meta property="og:type" content="article" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(doc.meta.description)}" />`,
  ].join("\n    ");
}

const NAV_LINK = "inline-flex min-h-11 items-center rounded-full px-2.5 text-sm font-medium whitespace-nowrap transition-colors sm:px-3";

export function renderLegalBody(doc: RenderedDoc): string {
  const approved = isApproved(doc.meta);
  const current = doc.meta.slug;
  const primaryPages = LEGAL_PAGES.slice(0, 2);
  const navPages = primaryPages.some((p) => p.slug === current) ? primaryPages : LEGAL_PAGES.filter((p) => p.slug === current);
  const nav = navPages.map((p) =>
    p.slug === current
      ? `<a href="/${p.slug}" aria-current="page" class="${NAV_LINK} bg-primary-soft text-link"><span class="lg:hidden">${p.short}</span><span class="hidden lg:inline">${p.label}</span></a>`
      : `<a href="/${p.slug}" class="${NAV_LINK} text-fg hover:text-link"><span class="lg:hidden">${p.short}</span><span class="hidden lg:inline">${p.label}</span></a>`,
  ).join("");
  const toc = doc.toc
    .filter((t) => t.level === 2)
    .map((t) => `<li><a href="#${t.id}" class="block rounded-control px-2 py-1.5 text-sm leading-snug text-fg hover:bg-surface-muted hover:text-link">${escapeHtml(t.text)}</a></li>`)
    .join("");
  const candidate = doc.meta.status === "candidata";
  const label = candidate ? `Versão ${escapeHtml(doc.meta.version)} candidata à publicação` : `Versão preliminar ${escapeHtml(doc.meta.version)}`;
  const status = approved
    ? `Versão ${escapeHtml(doc.meta.version)} · em vigor desde ${formatDateBR(doc.meta.updated)}`
    : `${label} · atualizada em ${formatDateBR(doc.meta.updated)} · <strong class="font-semibold">não vigente</strong>`;
  const dataStatus = approved ? "aprovado" : candidate ? "candidata" : "rascunho";

  return `
<a href="#conteudo" class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-surface focus:px-4 focus:py-2 focus:text-fg-strong focus:shadow-raised">Pular para o conteúdo</a>
<header class="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur-sm">
  <div class="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:gap-3 sm:px-8">
    <a href="/" aria-label="EduSearch — página inicial" class="shrink-0 rounded-md">
      <!--
        Logo horizontal (498×96, ≈145 px a 28 px de altura) só a partir de 440 px:
        abaixo disso, logo + "Termos" + "Privacidade" não cabem e o celular reduz
        o zoom da página. Até 439 px, o símbolo compacto (152×120).
      -->
      <img src="/brand/logo.webp" alt="" width="498" height="96" class="hidden h-7 w-auto min-[440px]:block min-[440px]:dark:hidden sm:h-8" />
      <img src="/brand/logo-dark.webp" alt="" width="498" height="96" class="hidden h-7 w-auto min-[440px]:dark:block sm:h-8" />
      <img src="/brand/symbol.webp" alt="" width="152" height="120" class="h-8 w-auto min-[440px]:hidden dark:hidden" />
      <img src="/brand/symbol-dark.webp" alt="" width="152" height="120" class="hidden h-8 w-auto dark:block min-[440px]:dark:hidden" />
    </a>
    <nav aria-label="Documentos" class="flex min-w-0 items-center gap-0.5 sm:gap-1">
      <a href="/" class="${NAV_LINK} hidden text-fg hover:text-link sm:inline-flex">Início</a>${nav}
    </nav>
  </div>
</header>
<div class="mx-auto max-w-6xl px-4 pt-8 pb-16 sm:px-8 sm:pt-12 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-12">
  <aside class="lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:self-start lg:overflow-y-auto">
    <details data-toc class="rounded-card border border-line bg-surface p-3 lg:border-0 lg:bg-transparent lg:p-0">
      <summary class="cursor-pointer list-none rounded-control px-2 py-1.5 text-sm font-semibold text-fg-strong">Índice</summary>
      <nav aria-label="Índice do documento" class="mt-2"><ol class="space-y-0.5">${toc}</ol></nav>
    </details>
  </aside>
  <main id="conteudo" tabindex="-1" class="mt-8 max-w-3xl focus:outline-none lg:mt-0">
    <p class="text-sm font-medium text-link">Documentos do EduSearch</p>
    <h1 class="mt-2 text-3xl font-bold tracking-tight text-balance text-fg-strong sm:text-4xl">${escapeHtml(doc.meta.title)}</h1>
    <p class="mt-3 text-sm text-fg-muted" data-status="${dataStatus}">${status}</p>
    ${
      approved
        ? ""
        : `<p role="note" class="mt-6 rounded-card border border-warning-text/40 bg-warning-soft px-5 py-4 text-sm leading-relaxed text-fg"><strong class="font-semibold text-fg-strong">Documento em validação.</strong> ${candidate ? "Esta versão é candidata à publicação" : "Esta versão é preliminar"}, ainda não está em vigor e contém pendências destacadas (${doc.pending}).</p>`
    }
    <article class="mt-4">
${doc.html}
    </article>
    <p class="mt-12 border-t border-line pt-6 text-sm text-fg">${approved ? "Consulte os demais documentos no rodapé." : "Os documentos do EduSearch estão em validação cadastral, jurídica e comercial e ainda não estão em vigor. Consulte os demais documentos no rodapé."} Dúvidas: <a href="mailto:${INSTITUTIONAL.channels.support.email}" class="font-medium text-link underline underline-offset-4 hover:no-underline">${INSTITUTIONAL.channels.support.email}</a> · <a href="/contato" class="font-medium text-link underline underline-offset-4 hover:no-underline">todos os canais</a>.</p>
  </main>
</div>
${renderSiteFooter(current)}`;
}

/** Rodapé das páginas estáticas: assinatura institucional, contato e documentos. */
export function renderSiteFooter(current = ""): string {
  const links = LEGAL_PAGES.map(
    (p) => `<a href="/${p.slug}" class="inline-flex min-h-11 items-center hover:text-link"${p.slug === current ? ' aria-current="page"' : ""}>${p.label}</a>`,
  ).join("\n      ");
  return `<footer class="border-t border-line bg-surface">
  <div class="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 text-sm text-fg-muted sm:px-8">
    <p data-testid="institutional-signature"><span class="font-medium text-fg">${escapeHtml(INSTITUTIONAL.signature)}</span> CNPJ: ${escapeHtml(INSTITUTIONAL.cnpj)}.</p>
    <nav aria-label="Rodapé" class="flex flex-wrap gap-x-4 gap-y-1">
      <a href="/" class="inline-flex min-h-11 items-center hover:text-link">Início</a>
      <a href="/contato" class="inline-flex min-h-11 items-center hover:text-link"${current === "contato" ? ' aria-current="page"' : ""}>Contato</a>
      ${links}
    </nav>
  </div>
</footer>`;
}

/** Página de contato: gerada da configuração institucional compartilhada. */
export function renderContactHead(): string {
  const url = `${SITE_URL}/contato`;
  const title = "Contato e canais oficiais — EduSearch";
  const description = "Canais oficiais de atendimento do EduSearch: suporte, financeiro, privacidade, segurança, jurídico e comercial.";
  return [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta name="robots" content="index, follow" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
  ].join("\n    ");
}

/** Dado cadastral ausente: exibido como pendente, nunca presumido. */
const pendingField = (value: string | null) =>
  value ? escapeHtml(value) : `<span class="rounded bg-warning-soft px-1 py-0.5 font-medium text-warning-text">Pendente de validação cadastral</span>`;

export function renderContactBody(): string {
  const i = INSTITUTIONAL;
  const rows = CHANNEL_ORDER.map((key) => {
    const c = i.channels[key];
    return `<li class="rounded-card border border-line bg-surface p-4 shadow-card" data-channel="${key}">
          <p class="font-semibold text-fg-strong">${escapeHtml(c.label)}</p>
          <p class="mt-1 text-sm text-fg">${escapeHtml(c.purpose)}</p>
          <a href="mailto:${escapeHtml(c.email)}" class="mt-1 inline-flex min-h-11 items-center font-medium break-all text-link underline underline-offset-4 hover:no-underline">${escapeHtml(c.email)}</a>
        </li>`;
  }).join("\n        ");
  const host = (url: string) => escapeHtml(url.replace("https://", ""));
  return `
<a href="#conteudo" class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-surface focus:px-4 focus:py-2 focus:text-fg-strong focus:shadow-raised">Pular para o conteúdo</a>
<header class="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur-sm">
  <div class="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:gap-3 sm:px-8">
    <a href="/" aria-label="EduSearch — página inicial" class="shrink-0 rounded-md">
      <img src="/brand/logo.webp" alt="" width="498" height="96" class="hidden h-7 w-auto min-[440px]:block min-[440px]:dark:hidden sm:h-8" />
      <img src="/brand/logo-dark.webp" alt="" width="498" height="96" class="hidden h-7 w-auto min-[440px]:dark:block sm:h-8" />
      <img src="/brand/symbol.webp" alt="" width="152" height="120" class="h-8 w-auto min-[440px]:hidden dark:hidden" />
      <img src="/brand/symbol-dark.webp" alt="" width="152" height="120" class="hidden h-8 w-auto dark:block min-[440px]:dark:hidden" />
    </a>
    <nav aria-label="Páginas" class="flex min-w-0 items-center gap-0.5 sm:gap-1">
      <a href="/" class="${NAV_LINK} text-fg hover:text-link">Início</a>
      <a href="/contato" aria-current="page" class="${NAV_LINK} bg-primary-soft text-link">Contato</a>
    </nav>
  </div>
</header>
<main id="conteudo" tabindex="-1" class="mx-auto max-w-4xl px-4 pt-8 pb-16 focus:outline-none sm:px-8 sm:pt-12">
  <p class="text-sm font-medium text-link">Fale com o EduSearch</p>
  <h1 class="mt-2 text-3xl font-bold tracking-tight text-balance text-fg-strong sm:text-4xl">Contato e canais oficiais</h1>
  <p class="mt-4 max-w-2xl text-fg">Escolha o canal pelo assunto. O EduSearch só se comunica por endereços terminados em <strong class="font-semibold text-fg-strong">@edusearch.com.br</strong>: desconfie de mensagens de outros domínios em nome da plataforma.</p>
  <ul class="mt-8 grid gap-3 sm:grid-cols-2" aria-label="Canais de atendimento">
        ${rows}
  </ul>
  <section aria-labelledby="identificacao" class="mt-12">
    <h2 id="identificacao" class="text-xl font-semibold text-fg-strong">Identificação</h2>
    <dl class="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[14rem_minmax(0,1fr)]">
      <dt class="font-medium text-fg-strong">Produto</dt><dd class="text-fg">${escapeHtml(i.product)}</dd>
      <dt class="font-medium text-fg-strong">Marca empresarial</dt><dd class="text-fg">${escapeHtml(i.brand)}</dd>
      <dt class="font-medium text-fg-strong">Nome empresarial registrado</dt><dd class="text-fg">${pendingField(i.registeredName)}</dd>
      <dt class="font-medium text-fg-strong">CNPJ</dt><dd class="text-fg">${escapeHtml(i.cnpj)}</dd>
      <dt class="font-medium text-fg-strong">Enquadramento informado</dt><dd class="text-fg">${escapeHtml(i.legalForm)}</dd>
      <dt class="font-medium text-fg-strong">Endereço cadastral</dt><dd class="text-fg">${pendingField(i.address)}</dd>
      <dt class="font-medium text-fg-strong">Website</dt><dd class="text-fg"><a href="${i.websiteUrl}" class="inline-flex min-h-11 items-center text-link underline underline-offset-4 hover:no-underline">${host(i.websiteUrl)}</a></dd>
      <dt class="font-medium text-fg-strong">Aplicação</dt><dd class="text-fg"><a href="${i.appUrl}" class="inline-flex min-h-11 items-center text-link underline underline-offset-4 hover:no-underline">${host(i.appUrl)}</a></dd>
    </dl>
    <p class="mt-6 text-sm text-fg-muted">${escapeHtml(INSTITUTIONAL_SIGNATURE)}</p>
  </section>
  <p class="mt-10 border-t border-line pt-6 text-sm text-fg">Documentos: ${LEGAL_PAGES.map((p) => `<a href="/${p.slug}" class="font-medium text-link underline underline-offset-4 hover:no-underline">${p.label}</a>`).join(" · ")}.</p>
</main>
${renderSiteFooter("contato")}`;
}

/** Trava de publicação: documento aprovado não pode ter pendências. */
export function assertPublishable(doc: RenderedDoc): void {
  if (isApproved(doc.meta) && doc.pending > 0) {
    throw new Error(`"${doc.meta.title}" está com status "aprovado" mas tem ${doc.pending} marcador(es) [[REVISAR]] pendente(s).`);
  }
}
