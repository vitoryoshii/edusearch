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
  const status = approved
    ? `Versão ${escapeHtml(doc.meta.version)} · em vigor desde ${formatDateBR(doc.meta.updated)}`
    : `Versão preliminar ${escapeHtml(doc.meta.version)} · atualizada em ${formatDateBR(doc.meta.updated)} · <strong class="font-semibold">não vigente</strong>`;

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
    <p class="mt-3 text-sm text-fg-muted" data-status="${approved ? "aprovado" : "rascunho"}">${status}</p>
    ${
      approved
        ? ""
        : `<p role="note" class="mt-6 rounded-card border border-warning-text/40 bg-warning-soft px-5 py-4 text-sm leading-relaxed text-fg"><strong class="font-semibold text-fg-strong">Documento em revisão.</strong> Esta versão é preliminar, ainda não está em vigor e contém pendências destacadas (${doc.pending}).</p>`
    }
    <article class="mt-4">
${doc.html}
    </article>
    <p class="mt-12 border-t border-line pt-6 text-sm text-fg">Todos os documentos estão em versão preliminar e dependem de validação. Consulte as políticas no rodapé.</p>
  </main>
</div>
<footer class="border-t border-line bg-surface">
  <div class="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 text-sm text-fg-muted sm:flex-row sm:items-center sm:justify-between sm:px-8">
    <p>© 2026 EduSearch</p>
    <nav aria-label="Rodapé" class="flex flex-wrap gap-x-4 gap-y-1">
      <a href="/" class="inline-flex min-h-11 items-center hover:text-link">Início</a>
      ${LEGAL_PAGES.map((p) => `<a href="/${p.slug}" class="inline-flex min-h-11 items-center hover:text-link"${p.slug === current ? ' aria-current="page"' : ""}>${p.label}</a>`).join("\n      ")}
    </nav>
  </div>
</footer>`;
}

/** Trava de publicação: documento aprovado não pode ter pendências. */
export function assertPublishable(doc: RenderedDoc): void {
  if (isApproved(doc.meta) && doc.pending > 0) {
    throw new Error(`"${doc.meta.title}" está com status "aprovado" mas tem ${doc.pending} marcador(es) [[REVISAR]] pendente(s).`);
  }
}
