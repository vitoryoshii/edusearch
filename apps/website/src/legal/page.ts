import { CHANNEL_ORDER, INSTITUTIONAL, INSTITUTIONAL_FOOTER, INSTITUTIONAL_SIGNATURE } from "../../../../packages/ui/src/institutional.ts";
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
  // Redação final não é vigência: a data efetiva só aparece quando o documento entra em vigor.
  const effective = approved
    ? `Em vigor desde ${formatDateBR(doc.meta.effective!)}`
    : "Início de vigência informado nesta página na publicação";
  const dataStatus = approved ? "vigente" : doc.meta.status === "final" ? "final" : "rascunho";
  const chip = "inline-flex items-center rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-fg";
  const related = LEGAL_PAGES.filter((p) => p.slug !== current)
    .map((p) => `<li><a href="/${p.slug}" class="flex min-h-11 items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3 text-sm font-medium text-fg-strong shadow-card hover:border-primary hover:text-link">${p.label}<span aria-hidden="true" class="text-link">→</span></a></li>`)
    .join("\n        ");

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
<section class="border-b border-line bg-surface">
  <div class="mx-auto max-w-6xl px-4 py-10 sm:px-8 sm:py-14">
    <p class="text-sm font-semibold tracking-wide text-link uppercase">Documentos jurídicos</p>
    <h1 class="mt-2 text-3xl font-bold tracking-tight text-balance text-fg-strong sm:text-4xl">${escapeHtml(doc.meta.title)}</h1>
    <p class="mt-3 max-w-2xl text-base leading-relaxed text-fg">${escapeHtml(doc.meta.description)}</p>
    <ul class="mt-5 flex flex-wrap gap-2" aria-label="Identificação do documento" data-status="${dataStatus}">
      <li class="${chip}">Versão ${escapeHtml(doc.meta.version)}</li>
      <li class="${chip}">Atualizado em <time datetime="${escapeHtml(doc.meta.updated)}" class="ml-1">${formatDateBR(doc.meta.updated)}</time></li>
      <li class="${chip}" data-effective>${effective}</li>
    </ul>
    <p class="mt-4 text-sm text-fg-muted">${escapeHtml(INSTITUTIONAL.signature)} CNPJ: ${escapeHtml(INSTITUTIONAL.cnpj)} · ${escapeHtml(INSTITUTIONAL.location)}.</p>
  </div>
</section>
<div class="mx-auto max-w-6xl px-4 pt-8 pb-16 sm:px-8 sm:pt-12 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-12">
  <aside class="lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:self-start lg:overflow-y-auto">
    <details data-toc class="rounded-card border border-line bg-surface p-3 lg:border-0 lg:bg-transparent lg:p-0">
      <summary class="cursor-pointer list-none rounded-control px-2 py-1.5 text-sm font-semibold text-fg-strong">Índice</summary>
      <nav aria-label="Índice do documento" class="mt-2"><ol class="space-y-0.5">${toc}</ol></nav>
    </details>
  </aside>
  <main id="conteudo" tabindex="-1" class="mt-8 max-w-3xl focus:outline-none lg:mt-0">
    <article class="leading-relaxed">
${doc.html}
    </article>
    <section aria-labelledby="atendimento" class="mt-12 rounded-panel border border-line bg-surface p-6 shadow-card">
      <h2 id="atendimento" class="text-lg font-semibold text-fg-strong">Canais de atendimento</h2>
      ${renderChannelList()}
      <a href="/contato" class="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-link underline underline-offset-4 hover:no-underline">Todos os canais e identificação</a>
    </section>
    <section aria-labelledby="relacionados" class="mt-10">
      <h2 id="relacionados" class="text-lg font-semibold text-fg-strong">Documentos relacionados</h2>
      <ul class="mt-4 grid gap-3 sm:grid-cols-2">
        ${related}
      </ul>
    </section>
  </main>
</div>
${renderSiteFooter(current)}`;
}

/** Lista compacta dos canais oficiais (mailto), na ordem institucional. */
export function renderChannelList(): string {
  const items = CHANNEL_ORDER.map((key) => {
    const c = INSTITUTIONAL.channels[key];
    return `<li class="min-w-0"><span class="text-fg-muted">${escapeHtml(c.label)}:</span> <a href="mailto:${escapeHtml(c.email)}" class="inline-block py-1.5 font-medium break-all text-fg underline underline-offset-4 hover:text-link">${escapeHtml(c.email)}</a></li>`;
  }).join("\n        ");
  return `<ul class="mt-3 grid gap-x-6 text-sm sm:grid-cols-2">
        ${items}
      </ul>`;
}

/** Rodapé institucional padronizado (mesmas linhas do website React e do PWA). */
export function renderSiteFooter(current = ""): string {
  const links = LEGAL_PAGES.map(
    (p) => `<li><a href="/${p.slug}" class="inline-flex min-h-11 items-center hover:text-link"${p.slug === current ? ' aria-current="page"' : ""}>${p.label}</a></li>`,
  ).join("\n          ");
  const channels = CHANNEL_ORDER.map((key) => {
    const c = INSTITUTIONAL.channels[key];
    return `<li><a href="mailto:${escapeHtml(c.email)}" class="inline-flex min-h-11 items-center break-all hover:text-link">${escapeHtml(c.email)}</a></li>`;
  }).join("\n          ");
  const [signature, cnpj, location, copyright] = INSTITUTIONAL_FOOTER;
  return `<footer class="border-t border-line bg-surface">
  <div class="mx-auto grid max-w-6xl gap-8 px-4 py-10 text-sm text-fg-muted sm:px-8 md:grid-cols-[1.2fr_1fr_1fr]">
    <div data-testid="institutional-signature">
      <p class="font-semibold text-fg-strong">${escapeHtml(signature!)}</p>
      <p class="mt-1">${escapeHtml(cnpj!)}</p>
      <p>${escapeHtml(location!)}</p>
      <p class="mt-3">${escapeHtml(copyright!)}</p>
      <p class="mt-3"><a href="/" class="inline-flex min-h-11 items-center hover:text-link">Início</a> · <a href="/contato" class="inline-flex min-h-11 items-center hover:text-link"${current === "contato" ? ' aria-current="page"' : ""}>Contato</a></p>
    </div>
    <nav aria-label="Rodapé">
      <p class="font-semibold text-fg-strong">Documentos</p>
      <ul class="mt-2">
          ${links}
      </ul>
    </nav>
    <div>
      <p class="font-semibold text-fg-strong">Atendimento</p>
      <ul class="mt-2">
          ${channels}
      </ul>
    </div>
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
  <p class="mt-4 max-w-2xl text-fg">O EduSearch é uma plataforma digital de intermediação de serviços educacionais, operada sob a marca empresarial ${escapeHtml(i.brand)}, inscrita no CNPJ sob o nº ${escapeHtml(i.cnpj)}, com localização em São Paulo, Estado de São Paulo, Brasil.</p>
  <p class="mt-3 max-w-2xl text-fg">Escolha o canal pelo assunto. O EduSearch só se comunica por endereços terminados em <strong class="font-semibold text-fg-strong">@edusearch.com.br</strong>: desconfie de mensagens de outros domínios em nome da plataforma.</p>
  <ul class="mt-8 grid gap-3 sm:grid-cols-2" aria-label="Canais de atendimento">
        ${rows}
  </ul>
  <section aria-labelledby="identificacao" class="mt-12">
    <h2 id="identificacao" class="text-xl font-semibold text-fg-strong">Identificação</h2>
    <dl class="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[14rem_minmax(0,1fr)]">
      <dt class="font-medium text-fg-strong">Produto</dt><dd class="text-fg">${escapeHtml(i.product)}</dd>
      <dt class="font-medium text-fg-strong">Empresa operadora (marca empresarial)</dt><dd class="text-fg">${escapeHtml(i.brand)}</dd>
      ${i.registeredName ? `<dt class="font-medium text-fg-strong">Nome empresarial</dt><dd class="text-fg">${escapeHtml(i.registeredName)}</dd>` : ""}
      <dt class="font-medium text-fg-strong">CNPJ</dt><dd class="text-fg">${escapeHtml(i.cnpj)}</dd>
      <dt class="font-medium text-fg-strong">Localização</dt><dd class="text-fg">${escapeHtml(i.address ?? i.location)}</dd>
      <dt class="font-medium text-fg-strong">Website</dt><dd class="text-fg"><a href="${i.websiteUrl}" class="inline-flex min-h-11 items-center text-link underline underline-offset-4 hover:no-underline">${host(i.websiteUrl)}</a></dd>
      <dt class="font-medium text-fg-strong">Aplicação</dt><dd class="text-fg"><a href="${i.appUrl}" class="inline-flex min-h-11 items-center text-link underline underline-offset-4 hover:no-underline">${host(i.appUrl)}</a></dd>
    </dl>
    <p class="mt-6 text-sm text-fg-muted">${escapeHtml(INSTITUTIONAL_SIGNATURE)} ${escapeHtml(i.location)}.</p>
  </section>
  <p class="mt-10 border-t border-line pt-6 text-sm text-fg">Documentos: ${LEGAL_PAGES.map((p) => `<a href="/${p.slug}" class="font-medium text-link underline underline-offset-4 hover:no-underline">${p.label}</a>`).join(" · ")}.</p>
</main>
${renderSiteFooter("contato")}`;
}

/** Trava de publicação: documento aprovado não pode ter pendências. */
export function assertPublishable(doc: RenderedDoc): void {
  // Redação final ou vigente nunca exibe marcadores internos de revisão.
  if (doc.meta.status !== "rascunho" && doc.pending > 0) {
    throw new Error(`"${doc.meta.title}" (status "${doc.meta.status}") tem ${doc.pending} marcador(es) [[REVISAR]] pendente(s).`);
  }
  // Vigência exige data efetiva registrada.
  if (doc.meta.status === "vigente" && !isApproved(doc.meta)) {
    throw new Error(`"${doc.meta.title}" está "vigente" sem data efetiva (effective: AAAA-MM-DD).`);
  }
  if (!["rascunho", "final", "vigente"].includes(doc.meta.status)) {
    throw new Error(`"${doc.meta.title}" tem status desconhecido: "${doc.meta.status}".`);
  }
}
