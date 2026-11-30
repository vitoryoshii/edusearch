/**
 * Testes do renderizador e das páginas jurídicas (sem navegador).
 *   pnpm --filter @edusearch/website test:legal
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { escapeHtml, formatDateBR, inline, parseFrontMatter, renderMarkdown, safeHref, slugify } from "../src/legal/markdown.ts";
import { assertPublishable, renderContactBody, renderContactHead, renderLegalBody, renderLegalHead, renderSiteFooter } from "../src/legal/page.ts";
const institutional = JSON.parse(readFileSync(new URL("../../../packages/ui/src/institutional.json", import.meta.url), "utf8"));

const fm = (status = "rascunho") => `---\ntitle: Teste\nslug: termos-de-uso\nstatus: ${status}\nversion: 0.1\nupdated: 2026-11-18\ndescription: Documento de teste\n---\n`;
const doc = (body, status) => renderMarkdown(fm(status) + body);

describe("markdown jurídico: segurança", () => {
  test("todo HTML do documento é escapado", () => {
    const r = doc("Texto <script>alert(1)</script> e <img src=x onerror=alert(1)>");
    assert.ok(!r.html.includes("<script>") && !r.html.includes("<img"));
    assert.ok(r.html.includes("&lt;script&gt;"));
    assert.equal(escapeHtml(`"'<>&`), "&quot;&#39;&lt;&gt;&amp;");
  });
  test("links: só https, mailto, âncoras, caminhos do site e outros documentos", () => {
    assert.equal(safeHref("https://edusearch.com.br"), "https://edusearch.com.br");
    assert.equal(safeHref("politica-de-privacidade.md"), "/politica-de-privacidade");
    assert.equal(safeHref("termos-de-uso.md#13-comissao-do-edusearch"), "/termos-de-uso#13-comissao-do-edusearch");
    assert.equal(safeHref("mailto:contato@exemplo.com"), "mailto:contato@exemplo.com");
    for (const bad of ["javascript:alert(1)", "http://inseguro.com", "data:text/html,x", "//evil.com", "vbscript:x"]) assert.equal(safeHref(bad), null, bad);
    assert.ok(!inline("[clique](javascript:alert(1))").includes("<a "));
  });
});

describe("markdown jurídico: estrutura", () => {
  test("front matter obrigatório", () => {
    assert.equal(parseFrontMatter(fm()).meta.title, "Teste");
    assert.throws(() => parseFrontMatter("---\ntitle: X\n---\n"));
  });
  test("títulos com âncoras únicas e índice", () => {
    const r = doc("## 1. Quem somos\n\nTexto.\n\n### 1.1 Detalhe\n\n## 1. Quem somos\n");
    assert.deepEqual(r.toc.map((t) => [t.id, t.level]), [["1-quem-somos", 2], ["1-quem-somos-1-1-detalhe", 3], ["1-quem-somos-2", 2]]);
    assert.equal(slugify("13. Comissão do EduSearch"), "13-comissao-do-edusearch");
  });
  test("listas, tabelas, citações, negrito e código", () => {
    const r = doc("- um\n- **dois**\n\n1. a\n2. b\n\n| A | B |\n| --- | --- |\n| 1 | `x` |\n\n> Aviso\n");
    assert.match(r.html, /<ul[^>]*>.*<li[^>]*>um<\/li>.*<strong[^>]*>dois<\/strong>/s);
    assert.match(r.html, /<ol[^>]*>/);
    assert.match(r.html, /<th scope="col"[^>]*>A<\/th>/);
    assert.match(r.html, /<code[^>]*>x<\/code>/);
    assert.match(r.html, /<aside[^>]*role="note"/);
  });
  test("marcadores de revisão são destacados e contados", () => {
    const r = doc("CNPJ: [[REVISAR: CNPJ]]. Endereço: [[REVISAR: endereço]].");
    assert.equal(r.pending, 2);
    assert.match(r.html, /<mark[^>]*data-pendente>Pendente de revisão: CNPJ<\/mark>/);
    assert.ok(!r.html.includes("[[REVISAR"));
  });
  test("data em formato brasileiro", () => {
    assert.equal(formatDateBR("2026-11-18"), "18/11/2026");
  });
});

describe("páginas jurídicas: publicação", () => {
  test("rascunho: noindex, aviso de não vigente e sem bloqueio de build", () => {
    const r = doc("Texto [[REVISAR: x]].");
    assert.match(renderLegalHead(r), /noindex/);
    assert.match(renderLegalHead(r), /rel="canonical" href="https:\/\/edusearch\.com\.br\/termos-de-uso"/);
    assert.match(renderLegalBody(r), /não vigente/);
    assert.doesNotThrow(() => assertPublishable(r));
  });
  test("aprovado com pendências: o build falha", () => {
    assert.throws(() => assertPublishable(doc("Texto [[REVISAR: CNPJ]].", "aprovado")), /pendente/);
  });
  test("aprovado sem pendências: indexável e sem aviso de rascunho", () => {
    const r = doc("Texto final.", "aprovado");
    assert.match(renderLegalHead(r), /index, follow/);
    assert.ok(!renderLegalBody(r).includes("não vigente"));
    assert.doesNotThrow(() => assertPublishable(r));
  });
  test("cabeçalho: símbolo até 439 px, logo horizontal a partir de 440 px, dimensões reais das imagens", () => {
    const body = renderLegalBody(doc("## Seção\n\nTexto."));
    assert.match(body, /src="\/brand\/logo\.webp" alt="" width="498" height="96" class="hidden [^"]*min-\[440px\]:block/);
    assert.match(body, /src="\/brand\/symbol\.webp" alt="" width="152" height="120" class="[^"]*min-\[440px\]:hidden/);
    assert.ok(!body.includes("min-[360px]"), "breakpoint antigo (360 px) não pode voltar");
  });
  test("candidata: versão 1.0 candidata, não vigente e noindex", () => {
    const r = doc("Texto [[REVISAR: x]].", "candidata");
    const body = renderLegalBody(r);
    assert.match(body, /data-status="candidata"/);
    assert.match(body, /candidata à publicação/);
    assert.match(body, /não vigente/);
    assert.match(renderLegalHead(r), /noindex/);
    assert.doesNotThrow(() => assertPublishable(r));
  });
  test("rodapé: assinatura institucional, contato e os sete documentos", () => {
    const footer = renderSiteFooter("termos-de-uso");
    assert.ok(footer.includes(`${institutional.signature}</span> CNPJ: ${institutional.cnpj}.`));
    assert.equal(institutional.signature, "EduSearch — uma solução VyteTech Solutions.");
    assert.equal(institutional.cnpj, "68.154.130/0001-12");
    assert.match(footer, /href="\/contato"/);
    assert.equal((footer.match(/href="\/(termos|politica|cancelamento|protecao|diretrizes)/g) ?? []).length, 7);
  });
  test("contato: canais oficiais e dados cadastrais ausentes como pendentes", () => {
    const body = renderContactBody();
    for (const c of Object.values(institutional.channels)) assert.ok(body.includes(`href="mailto:${c.email}"`), c.email);
    assert.equal(Object.keys(institutional.channels).length, 7);
    assert.equal(institutional.registeredName, null);
    assert.equal(institutional.address, null);
    assert.equal((body.match(/Pendente de validação cadastral/g) ?? []).length, 2);
    assert.ok(!/\bLTDA\b/i.test(body));
    assert.equal((body.match(/<h1/g) ?? []).length, 1);
    assert.match(renderContactHead(), /rel="canonical" href="https:\/\/edusearch\.com\.br\/contato"/);
  });
  test("navegação entre Termos e Privacidade e um único h1", () => {
    const body = renderLegalBody(doc("## Seção\n\nTexto."));
    assert.equal((body.match(/<h1/g) ?? []).length, 1);
    assert.match(body, /href="\/politica-de-privacidade"/);
    assert.match(body, /aria-current="page"/);
  });
});

describe("documentos-fonte (docs/legal)", () => {
  const read = (slug) => renderMarkdown(readFileSync(new URL(`../../../docs/legal/${slug}.md`, import.meta.url), "utf8"));
  const terms = read("termos-de-uso");
  const privacy = read("politica-de-privacidade");
  const supplemental = [
    ["politica-de-cookies", "Cookies no site institucional"],
    ["termos-do-professor", "Perfil e informações profissionais"],
    ["cancelamento-reembolso", "Direito de arrependimento"],
    ["protecao-de-aula", "Conclusão e consentimento"],
    ["diretrizes-da-comunidade", "Respeito e segurança"],
  ].map(([slug, heading]) => ({ doc: read(slug), heading }));

  test("continuam como rascunho enquanto houver pendências", () => {
    for (const d of [terms, privacy, ...supplemental.map((x) => x.doc)]) {
      assert.ok(d.pending > 0);
      assert.notEqual(d.meta.status, "aprovado");
    }
  });
  test("documentos adicionais são específicos e permanecem preliminares", () => {
    for (const { doc: d, heading } of supplemental) {
      assert.ok(d.toc.length >= 5);
      assert.ok(d.pending > 0);
      assert.ok(d.toc.some((item) => item.text.includes(heading)), `faltou a seção específica: ${heading}`);
    }
  });
  test("Termos cobrem os 25 temas exigidos (seções numeradas)", () => {
    assert.ok(terms.toc.filter((t) => t.level === 2).length >= 25);
    const all = terms.toc.map((t) => t.text).join(" | ");
    for (const k of ["Quem somos", "Crianças e adolescentes", "Comissão", "Cancelamento", "Repasses", "Aulas online", "indicações", "Condutas proibidas", "Propriedade intelectual", "foro"]) {
      assert.ok(all.toLowerCase().includes(k.toLowerCase()), `faltou a seção: ${k}`);
    }
  });
  test("comissão padrão de 15% e nenhuma regra de benefício inventada", () => {
    const html = terms.html;
    assert.match(html, /comissão padrão prevista é de <strong[^>]*>15% \(quinze por cento\) sobre o valor de cada aula<\/strong>/);
    assert.ok(!/\b(10|12|12,5|13|14)%/.test(html), "percentuais de desconto não aprovados");
    assert.match(html, /ainda não têm regras definitivas/);
    assert.match(html, /A homologação comercial dos pagamentos está pendente/);
    assert.match(html, /pagamentos de produção/);
  });
  test("Política descreve os tratamentos implementados e não inventa prazos", () => {
    const all = privacy.toc.map((t) => t.text).join(" | ");
    assert.match(all, /Dados que tratamos hoje/);
    assert.match(all, /Dados de alunos e professores/);
    assert.doesNotMatch(all, /planejad[oa]s/);
    assert.match(privacy.html, /homologação comercial está pendente/);
    assert.match(privacy.html, /sem IA generativa/);
    assert.match(privacy.html, /não são aceitas contas reais de menores de 18 anos/);
    assert.ok(!/\b\d+\s*(dias|meses|anos)\b/.test(privacy.html.replace(/até 15 dias|(?:menor|menores|maior|maiores) de 18 anos/g, "")), "prazo de retenção não aprovado (só são aceitos idade e o prazo legal do art. 19 da LGPD)");
  });
  const all = [terms, privacy, ...supplemental.map((x) => x.doc)];
  test("identificação aprovada: só a marca, o CNPJ e o enquadramento informados", () => {
    for (const d of [terms, privacy]) {
      assert.ok(d.html.includes(institutional.brand) && d.html.includes(institutional.cnpj), d.meta.slug);
      assert.match(d.html, /MEI/);
      // Nome empresarial registrado e endereço cadastral não foram informados: continuam pendentes.
      assert.match(d.html, /Pendente de revisão: nome empresarial/);
      assert.match(d.html, /Pendente de revisão: endereço cadastral/);
    }
    for (const d of all) {
      assert.ok(!/\bLTDA\b/i.test(d.html), `${d.meta.slug}: sufixo LTDA`);
      const cnpjs = [...d.html.matchAll(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g)].map((m) => m[0]);
      assert.ok(cnpjs.every((c) => c === institutional.cnpj), `${d.meta.slug}: CNPJ diferente do aprovado`);
    }
  });
  test("somente canais oficiais da configuração institucional", () => {
    const official = Object.values(institutional.channels).map((c) => c.email);
    for (const d of all) {
      const emails = [...d.html.matchAll(/[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]+/gi)].map((m) => m[0].toLowerCase());
      for (const e of emails) assert.ok(official.includes(e), `${d.meta.slug}: e-mail não oficial ${e}`);
    }
    assert.match(terms.html, /suporte@edusearch\.com\.br/);
    assert.match(privacy.html, /privacidade@edusearch\.com\.br/);
    assert.match(read("cancelamento-reembolso").html, /financeiro@edusearch\.com\.br/);
  });
  test("versão 1.0 candidata, nunca marcada como vigente", () => {
    for (const d of all) {
      assert.equal(d.meta.version, "1.0", d.meta.slug);
      assert.equal(d.meta.status, "candidata", d.meta.slug);
    }
  });
  test("regras comerciais reais: AbacatePay, Pix, 15% e nenhuma promessa de saque", () => {
    const teacher = read("termos-do-professor").html;
    const refund = read("cancelamento-reembolso").html;
    for (const html of [terms.html, teacher]) assert.match(html, /AbacatePay/);
    assert.match(terms.html, /Pix/);
    assert.match(teacher, /15% sobre o valor de cada aula/);
    assert.match(teacher, /saques solicitados pela Plataforma não estão disponíveis/i);
    assert.match(refund, /não é automático/);
    assert.match(refund, /art\. 49 do CDC/);
    assert.match(read("protecao-de-aula").html, /decidida por uma pessoa da equipe/);
  });
});
