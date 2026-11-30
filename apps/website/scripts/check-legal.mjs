#!/usr/bin/env node
/**
 * Verificação estática do build do website (sem navegador):
 *   pnpm --filter @edusearch/website build && pnpm --filter @edusearch/website check:legal
 *
 * - Cloudflare Pages: termos-de-uso.html e politica-de-privacidade.html na raiz
 *   do dist são servidos em /termos-de-uso e /politica-de-privacidade.
 * - Sem _redirects de SPA que mascarem 404.
 * - Cada página: um h1, canônica correta, robots coerente com o status,
 *   âncoras do índice existentes, links internos válidos, sem marcadores crus.
 * - Rodapé do site só linka documentos aprovados.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const failures = [];
const ok = (cond, msg) => (cond ? console.log(`  ✓ ${msg}`) : failures.push(msg));

const pages = ["termos-de-uso", "politica-de-privacidade", "politica-de-cookies", "termos-do-professor", "cancelamento-reembolso", "protecao-de-aula", "diretrizes-da-comunidade"];
const routes = new Set(["/", "/contato", ...pages.map((p) => `/${p}`)]);
const institutional = JSON.parse(readFileSync(new URL("../../../packages/ui/src/institutional.json", import.meta.url), "utf8"));
const signature = `${institutional.signature}`;

ok(existsSync(join(dist, "index.html")), "landing page preservada (index.html)");
ok(!existsSync(join(dist, "_redirects")) || !/\/\*\s+\/index\.html\s+200/.test(readFileSync(join(dist, "_redirects"), "utf8")), "sem regra de fallback de SPA em _redirects");
ok(
  existsSync(join(dist, "404.html")) && /<h1[^>]*>Página não encontrada<\/h1>/.test(readFileSync(join(dist, "404.html"), "utf8")),
  "404.html no topo do dist (o Cloudflare Pages só desliga o fallback de SPA com ele)",
);

const approved = {};
for (const slug of pages) {
  const file = join(dist, `${slug}.html`);
  if (!existsSync(file)) {
    failures.push(`${slug}.html ausente no dist`);
    continue;
  }
  const html = readFileSync(file, "utf8");
  const status = /data-status="(vigente|final|rascunho)"/.exec(html)?.[1];
  approved[slug] = status === "aprovado";
  ok((html.match(/<h1[\s>]/g) ?? []).length === 1, `${slug}: exatamente um h1`);
  ok(html.includes(`<link rel="canonical" href="https://edusearch.com.br/${slug}" />`), `${slug}: URL canônica`);
  ok(html.includes(`<html lang="pt-BR"`), `${slug}: idioma pt-BR`);
  ok(/<title>[^<]+ — EduSearch<\/title>/.test(html) && /<meta name="description" content="[^"]{20,}"/.test(html), `${slug}: título e descrição (SEO)`);
  ok(
    approved[slug] ? html.includes('content="index, follow"') && html.includes("Em vigor desde") : html.includes('content="noindex, follow"') && html.includes("Início de vigência informado nesta página na publicação"),
    `${slug}: robots e aviso coerentes com o status (${status})`,
  );
  ok(!html.includes("[[REVISAR"), `${slug}: nenhum marcador cru`);
  ok(!/<script(?![^>]*type="module")[^>]*>[^<]*alert/i.test(html), `${slug}: sem scripts injetados pelo conteúdo`);

  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const anchors = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  const missing = anchors.filter((a) => !ids.has(a));
  ok(anchors.length >= (slug === "termos-de-uso" || slug === "politica-de-privacidade" ? 15 : 5) && missing.length === 0, `${slug}: ${anchors.length} âncoras do índice válidas${missing.length ? ` (faltando: ${missing.join(", ")})` : ""}`);

  const internal = [...html.matchAll(/href="(\/[^"#]*)(#[^"]*)?"/g)].map((m) => m[1]).filter((h) => !/\.(ico|png|webp|svg|css|js)$/.test(h) && !h.startsWith("/assets/"));
  const broken = internal.filter((h) => !routes.has(h));
  ok(broken.length === 0, `${slug}: links internos válidos${broken.length ? ` (quebrados: ${[...new Set(broken)].join(", ")})` : ""}`);
  ok(html.includes(`href="/${pages.find((p) => p !== slug)}"`), `${slug}: link para o outro documento`);
  ok([institutional.signature, `CNPJ: ${institutional.cnpj}`, `${institutional.location}.`, institutional.copyright].every((line) => html.includes(`>${line}</p>`)), `${slug}: rodapé institucional padronizado`);
  ok(html.includes(`Versão ${institutional.documentVersion}<`) && /Atualizado em <time datetime="\d{4}-\d{2}-\d{2}"/.test(html), `${slug}: versão documental e data de atualização`);
  ok(!/Documento em (revisão|validação)|candidata à publicação|Versão preliminar|Pendente de (revisão|validação)|role="note"/.test(html), `${slug}: sem banners nem marcadores editoriais`);
  ok(Object.values(institutional.channels).every((c) => html.includes(`href="mailto:${c.email}"`)), `${slug}: canais oficiais com mailto`);
  ok(html.includes('href="/contato"'), `${slug}: link para a página de contato`);
  ok(!/\bLTDA\b/i.test(html), `${slug}: sem sufixo LTDA`);
}

// Página de contato: gerada da configuração institucional (sem dados cadastrais presumidos).
{
  const file = join(dist, "contato.html");
  if (!existsSync(file)) failures.push("contato.html ausente no dist");
  else {
    const html = readFileSync(file, "utf8");
    ok((html.match(/<h1[\s>]/g) ?? []).length === 1 && html.includes('<link rel="canonical" href="https://edusearch.com.br/contato" />'), "contato: h1 único e URL canônica");
    const emails = Object.values(institutional.channels).map((c) => c.email);
    ok(emails.every((e) => html.includes(`href="mailto:${e}"`)), `contato: os ${emails.length} canais oficiais com link mailto`);
    const found = [...new Set([...html.matchAll(/[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]+/gi)].map((m) => m[0].toLowerCase()))];
    ok(found.every((e) => emails.includes(e)), `contato: nenhum e-mail fora da lista oficial${found.filter((e) => !emails.includes(e)).length ? ` (${found.filter((e) => !emails.includes(e)).join(", ")})` : ""}`);
    ok(html.includes(institutional.cnpj) && html.includes(institutional.brand) && html.includes(signature) && html.includes(institutional.location), "contato: empresa operadora, CNPJ, localização e assinatura");
    ok(!/Pendente|\[\[REVISAR|\bMEI\b/.test(html), "contato: nenhum placeholder cadastral exibido (dados não fornecidos ficam no controle interno)");
    ok(!/\bLTDA\b/i.test(html), "contato: sem sufixo LTDA");
    const broken = [...html.matchAll(/href="(\/[^"#]*)(#[^"]*)?"/g)].map((m) => m[1]).filter((h) => !/\.(ico|png|webp|svg|css|js)$/.test(h) && !h.startsWith("/assets/") && !routes.has(h));
    ok(broken.length === 0, `contato: links internos válidos${broken.length ? ` (quebrados: ${broken.join(", ")})` : ""}`);
  }
}

// As sete páginas preliminares também precisam estar acessíveis pelo rodapé.
const assets = join(dist, "assets");
const js = readdirSync(assets).filter((f) => f.endsWith(".js")).map((f) => readFileSync(join(assets, f), "utf8")).join("\n");
ok(pages.every((slug) => js.includes(slug)), "rodapé do site oferece os sete documentos");

if (failures.length) {
  console.error(`✗ check-legal: ${failures.length} problema(s)\n  ` + failures.join("\n  "));
  process.exit(1);
}
console.log("✓ check-legal: páginas jurídicas prontas para o Cloudflare Pages");
