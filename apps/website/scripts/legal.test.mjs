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
  const vigente = (body) => renderMarkdown(`---\ntitle: Teste\nslug: termos-de-uso\nstatus: vigente\nversion: 1.0\nupdated: 2026-11-30\neffective: 2026-12-15\ndescription: Documento de teste\n---\n${body}`);
  test("redação final: versão, data de atualização, sem banner e sem vigência presumida", () => {
    const r = doc("## Seção\n\nTexto.", "final");
    const body = renderLegalBody(r);
    assert.match(body, /data-status="final"/);
    assert.match(body, /Versão 0\.1/);
    assert.match(body, /Atualizado em <time datetime="2026-11-18"[^>]*>18\/11\/2026<\/time>/);
    assert.match(body, /Início de vigência informado nesta página na publicação/);
    assert.ok(!/Em vigor desde/.test(body));
    assert.ok(!/role="note"|Documento em (revisão|validação)|candidata|preliminar|pendência|Pendente/i.test(body), "sem banners editoriais");
    assert.match(renderLegalHead(r), /noindex/);
    assert.doesNotThrow(() => assertPublishable(r));
  });
  test("redação final ou vigente com marcador interno: o build falha", () => {
    assert.throws(() => assertPublishable(doc("Texto [[REVISAR: CNPJ]].", "final")), /marcador/);
    assert.throws(() => assertPublishable(vigente("Texto [[REVISAR: CNPJ]].")), /marcador/);
    assert.doesNotThrow(() => assertPublishable(doc("Texto [[REVISAR: x]].", "rascunho")));
  });
  test("vigente exige data efetiva; com ela, indexável e com data de vigência", () => {
    assert.throws(() => assertPublishable(doc("Texto.", "vigente")), /data efetiva/);
    assert.throws(() => assertPublishable(doc("Texto.", "aprovado")), /status desconhecido/);
    const r = vigente("Texto final.");
    assert.match(renderLegalHead(r), /index, follow/);
    assert.match(renderLegalBody(r), /Em vigor desde 15\/12\/2026/);
    assert.doesNotThrow(() => assertPublishable(r));
  });
  test("cabeçalho: símbolo até 439 px, logo horizontal a partir de 440 px, dimensões reais das imagens", () => {
    const body = renderLegalBody(doc("## Seção\n\nTexto."));
    assert.match(body, /src="\/brand\/logo\.webp" alt="" width="498" height="96" class="hidden [^"]*min-\[440px\]:block/);
    assert.match(body, /src="\/brand\/symbol\.webp" alt="" width="152" height="120" class="[^"]*min-\[440px\]:hidden/);
    assert.ok(!body.includes("min-[360px]"), "breakpoint antigo (360 px) não pode voltar");
  });
  test("documentos relacionados e canais de atendimento em todas as páginas", () => {
    const body = renderLegalBody(doc("## Seção\n\nTexto.", "final"));
    const related = body.slice(body.indexOf('id="relacionados"'), body.indexOf("</section>", body.indexOf('id="relacionados"')));
    assert.equal((related.match(/<a href="\//g) ?? []).length, 6, "os outros seis documentos");
    for (const c of Object.values(institutional.channels)) assert.ok(body.includes(`href="mailto:${c.email}"`), c.email);
  });
  test("rodapé institucional padronizado: assinatura, CNPJ, localização, direitos, documentos e canais", () => {
    const footer = renderSiteFooter("termos-de-uso");
    for (const line of ["EduSearch — uma solução VyteTech Solutions.", "CNPJ: 68.154.130/0001-12", "São Paulo – SP, Brasil.", "© 2026 EduSearch. Todos os direitos reservados."]) {
      assert.ok(footer.includes(`>${line}</p>`), line);
    }
    assert.match(footer, /href="\/contato"/);
    assert.equal((footer.match(/href="\/(termos|politica|cancelamento|protecao|diretrizes)/g) ?? []).length, 7);
    assert.equal((footer.match(/href="mailto:[a-z]+@edusearch\.com\.br"/g) ?? []).length, 7);
  });
  test("contato: apresentação aprovada, canais oficiais e nenhum placeholder cadastral", () => {
    const body = renderContactBody();
    for (const c of Object.values(institutional.channels)) assert.ok(body.includes(`href="mailto:${c.email}"`), c.email);
    assert.equal(Object.keys(institutional.channels).length, 7);
    assert.match(body, /plataforma digital de intermediação de serviços educacionais, operada sob a marca empresarial VyteTech Solutions, inscrita no CNPJ sob o nº 68\.154\.130\/0001-12, com localização em São Paulo, Estado de São Paulo, Brasil/);
    assert.match(body, /Localização<\/dt><dd class="text-fg">São Paulo – SP, Brasil/);
    assert.ok(!/Pendente|pendente|\[\[REVISAR|\bLTDA\b|\bMEI\b/.test(body));
    // Nome empresarial cadastral não fornecido: não é exibido nem presumido.
    assert.equal(institutional.registeredName, null);
    assert.ok(!body.includes("Nome empresarial</dt>"));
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
  const slugs = ["termos-de-uso", "politica-de-privacidade", "politica-de-cookies", "termos-do-professor", "cancelamento-reembolso", "protecao-de-aula", "diretrizes-da-comunidade"];
  const docs = Object.fromEntries(slugs.map((s) => [s, read(s)]));
  const all = Object.values(docs);
  const terms = docs["termos-de-uso"];
  const privacy = docs["politica-de-privacidade"];

  test("versão 1.0 em redação final: sem marcadores, sem banner e sem vigência presumida", () => {
    for (const d of all) {
      assert.equal(d.meta.version, "1.0", d.meta.slug);
      assert.equal(d.meta.status, "final", d.meta.slug);
      assert.ok(!d.meta.effective, `${d.meta.slug}: data efetiva só na publicação vigente`);
      assert.equal(d.pending, 0, `${d.meta.slug}: marcadores internos`);
      assert.doesNotThrow(() => assertPublishable(d));
      assert.ok(!/<aside[^>]*role="note"|versão preliminar|candidata|versão 0\.1\b|Pendente de (revisão|validação)|checklist de publicação/i.test(d.html), `${d.meta.slug}: anotação editorial`);
    }
  });
  test("documentos adicionais são específicos", () => {
    for (const [slug, heading] of [
      ["politica-de-cookies", "Cookies no site institucional"],
      ["termos-do-professor", "Perfil e informações profissionais"],
      ["cancelamento-reembolso", "Direito de arrependimento"],
      ["protecao-de-aula", "Conclusão e consentimento"],
      ["diretrizes-da-comunidade", "Respeito e segurança"],
    ]) {
      assert.ok(docs[slug].toc.length >= 5, slug);
      assert.ok(docs[slug].toc.some((item) => item.text.includes(heading)), `faltou a seção específica: ${heading}`);
    }
  });
  test("revisão anual não expira os sete documentos", () => {
    for (const d of all) {
      assert.match(d.html, /revisão periódica deste documento ocorre a cada 12 meses/);
      assert.match(d.html, /próxima revisão prevista para um ano após a data efetiva/);
      assert.match(d.html, /não provoca expiração automática/);
      assert.match(d.html, /permanece vigente até ser substituído/);
      assert.match(d.html, /Revisões extraordinárias/);
    }
  });
  test("Termos preservam as 26 seções", () => {
    assert.equal(terms.toc.filter((t) => t.level === 2 && /^\d+\./.test(t.text)).length, 26);
    const all26 = terms.toc.map((t) => t.text).join(" | ");
    for (const k of ["Quem somos", "Crianças e adolescentes", "Comissão", "Cancelamento", "Repasses", "Aulas online", "indicações", "Condutas proibidas", "Propriedade intelectual", "foro", "Suspensão e encerramento"]) {
      assert.ok(all26.toLowerCase().includes(k.toLowerCase()), `faltou a seção: ${k}`);
    }
  });
  test("identificação aprovada, sem LTDA e sem dados cadastrais presumidos", () => {
    const presentation = /plataforma digital de intermediação de serviços educacionais, operada sob a marca empresarial <strong[^>]*>VyteTech Solutions<\/strong>, inscrita no CNPJ sob o nº <strong[^>]*>68\.154\.130\/0001-12<\/strong>, com localização em São Paulo, Estado de São Paulo, Brasil/;
    assert.match(terms.html, presentation);
    assert.match(privacy.html, /VyteTech Solutions<\/strong>, marca empresarial inscrita no CNPJ sob o nº <strong[^>]*>68\.154\.130\/0001-12<\/strong>, com localização em São Paulo/);
    for (const d of all) {
      assert.ok(!/\bLTDA\b|\bEIRELI\b|\bS\/A\b/i.test(d.html), `${d.meta.slug}: denominação societária não informada`);
      const cnpjs = [...d.html.matchAll(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g)].map((m) => m[0]);
      assert.ok(cnpjs.every((c) => c === institutional.cnpj), `${d.meta.slug}: CNPJ diferente do aprovado`);
      assert.ok(!/\bCEP\b|\d{5}-\d{3}/.test(d.html), `${d.meta.slug}: endereço não fornecido`);
    }
  });
  test("canais oficiais com link mailto e nenhum e-mail fora da configuração", () => {
    const official = Object.values(institutional.channels).map((c) => c.email);
    for (const d of all) {
      const emails = [...d.html.matchAll(/[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]+/gi)].map((m) => m[0].toLowerCase());
      assert.ok(emails.length > 0, `${d.meta.slug}: sem canal`);
      for (const e of emails) assert.ok(official.includes(e), `${d.meta.slug}: e-mail não oficial ${e}`);
      const plain = d.html.replace(/<a [^>]*href="mailto:[^"]+"[^>]*>[^<]*<\/a>/g, "").replace(/href="mailto:[^"]+"/g, "");
      assert.ok(!/[a-z]+@edusearch\.com\.br/.test(plain), `${d.meta.slug}: e-mail sem link mailto`);
    }
    assert.match(terms.html, /href="mailto:suporte@edusearch\.com\.br"/);
    assert.match(privacy.html, /href="mailto:privacidade@edusearch\.com\.br"/);
    assert.match(docs["cancelamento-reembolso"].html, /href="mailto:financeiro@edusearch\.com\.br"/);
  });
  test("regras comerciais: cadastro gratuito, 15%, AbacatePay, Pix, split e serviços sujeitos à disponibilidade", () => {
    const teacher = docs["termos-do-professor"].html;
    const refund = docs["cancelamento-reembolso"].html;
    assert.match(terms.html, /cadastro na Plataforma é <strong[^>]*>gratuito<\/strong>/);
    assert.match(terms.html, /comissão padrão prevista é de <strong[^>]*>15% \(quinze por cento\) sobre o valor de cada aula<\/strong>/);
    assert.ok(!/\b(10|12|12,5|13|14)%/.test(terms.html), "percentuais de desconto não aprovados");
    for (const html of [terms.html, teacher]) {
      assert.match(html, /AbacatePay/);
      assert.match(html, /split/);
      assert.match(html, /sujeitos? à disponibilidade/);
    }
    assert.match(terms.html, /Pix/);
    assert.match(teacher, /15% sobre o valor de cada aula/);
    assert.match(refund, /não é automático/);
    assert.match(refund, /art\. 49 do CDC/);
    assert.match(docs["protecao-de-aula"].html, /decidida por uma pessoa da equipe/);
  });
  test("pagamentos comerciais não são apresentados como disponíveis", () => {
    assert.match(privacy.html, /homologação comercial está pendente/);
    for (const d of all) assert.ok(!/pagamentos? (comerciais )?(já )?(estão|está) disponíve/i.test(d.html), d.meta.slug);
  });
  test("direitos do consumidor e foro preservados", () => {
    assert.match(terms.html, /foro do seu domicílio/);
    assert.ok(!/foro (exclusivo|de eleição)|renuncia(ndo)? a qualquer outro/i.test(terms.html));
    assert.match(terms.html, /Nada nestes Termos limita ou exclui direitos garantidos ao consumidor/);
  });
  test("Política descreve os tratamentos implementados e não inventa prazos", () => {
    const toc = privacy.toc.map((t) => t.text).join(" | ");
    assert.match(toc, /Dados que tratamos hoje/);
    assert.match(toc, /Dados de alunos e professores/);
    assert.match(privacy.html, /sem IA generativa/);
    assert.match(privacy.html, /não são aceitas contas reais de menores de 18 anos/);
    assert.ok(!/\b\d+\s*(dias|meses|anos)\b/.test(privacy.html.replace(/A revisão periódica deste documento ocorre a cada 12 meses|até 15 dias|(?:menor|menores|maior|maiores) de 18 anos/g, "")), "prazo de retenção não aprovado");
  });
});
