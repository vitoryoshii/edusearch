#!/usr/bin/env node
/**
 * Teste de navegador do ACEITE JURÍDICO VERSIONADO (documentos vigentes, reaceite e histórico).
 *
 * API FICTÍCIA. As regras reais (versão vigente, RLS, imutabilidade, reaceite) estão em
 * apps/api/tests/db/test_legal_db.py. Aqui: sem versão vigente nada é pedido; com versão vigente o
 * diálogo exige marcar cada documento (nada pré-marcado), envia só documentos e contexto (o servidor
 * define versão e data), some depois do aceite, o histórico aparece nas Configurações com a
 * assinatura institucional, acessível de 320 a 1440 px.
 *
 *   node scripts/legal.mjs http://localhost:5194 [pasta-de-capturas]
 */
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { launch, sleep } from "./lib/cdp.mjs";

const base = (process.argv[2] ?? "http://localhost:5194").replace(/\/$/, "");
const shots = process.argv[3];
if (shots) mkdirSync(shots, { recursive: true });
const origin = new URL(base).origin;
const API_HOST = "api.edusearch-ci.test";
const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const T = { id: "00000000-0000-4000-8000-0000000000b8", email: "aceite.juridico@example.com", name: "Pessoa Teste Aceite" };

const b = await launch();
const failures = [];
const apiLog = [];
async function check(ok, msg) {
  if (ok) return console.log(`  ✓ ${msg}`);
  const page = await b.evaluate(`({ caminho: location.pathname, texto: document.querySelector('main')?.innerText.slice(0, 300) ?? null })`).catch(() => ({}));
  const info = JSON.stringify({ ...page, api: apiLog.slice(-4).map((r) => `${r.method} ${r.path} → ${r.status}`) });
  failures.push(`${msg}\n      diagnóstico: ${info}`);
  console.log(`  ✗ ${msg}\n      diagnóstico: ${info}`);
}
async function waitFor(expression, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if (await b.evaluate(expression)) return true;
    } catch {
      /* navegação */
    }
    await sleep(150);
  }
  return false;
}

/* --------------------------------- Mocks --------------------------------- */
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const decode = (jwt) => JSON.parse(Buffer.from(String(jwt).split(".")[1], "base64url").toString());
const FAKE_GIS = `(() => {
  let cfg = null;
  const b64 = (o) => btoa(JSON.stringify(o)).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
  window.google = { accounts: { id: {
    initialize(c) { cfg = c; },
    renderButton(el, o) { const btn = document.createElement("button"); btn.type = "button"; btn.dataset.fakeGis = ""; btn.textContent = "Continuar com o Google";
      btn.style.cssText = "width:" + (o.width || 320) + "px;height:40px"; btn.onclick = () => {
        const claims = { iss: "https://accounts.google.com", aud: cfg.client_id, sub: "g", email: "x@example.com", exp: Math.floor(Date.now() / 1000) + 3600, nonce: cfg.nonce };
        cfg.callback({ credential: b64({ alg: "RS256" }) + "." + b64(claims) + ".assinatura-ficticia", select_by: "btn" }); };
      el.appendChild(btn); },
    disableAutoSelect() {}, cancel() {},
  } } };
})();`;
const user = {
  id: T.id, aud: "authenticated", role: "authenticated", email: T.email, email_confirmed_at: "2026-11-20T10:00:00Z",
  app_metadata: { provider: "google", providers: ["google"] }, user_metadata: { full_name: T.name, avatar_url: "https://lh3.googleusercontent.com/a/foto-ficticia=s96-c" },
  identities: [], created_at: "2026-11-20T10:00:00Z", updated_at: "2026-11-20T10:00:00Z",
};
const session = () => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: `${b64url({ alg: "ES256", kid: "ci" })}.${b64url({ iss: "https://edusearch-ci-fake.supabase.co/auth/v1", sub: T.id, role: "authenticated", aud: "authenticated", exp, email: T.email })}.assinatura-ficticia`,
    token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-T", user,
  };
};

const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const err = (status, code, detail) => [status, { detail, code }];
const V = (id, document, title, version, kind, extra = {}) => ({
  id, document, title, url: `https://edusearch.com.br/${document}`, version, status: "current", audience: "all",
  acceptance_kind: kind, requires_reacceptance: false, summary: "Versão fictícia de teste", effective_at: iso(NOW), ...extra,
});
const TERMS_1 = V("10000000-0000-4000-8000-000000000001", "termos-de-uso", "Termos de Uso", "1.0", "accept", { status: "superseded" });
const TERMS_2 = V("10000000-0000-4000-8000-000000000002", "termos-de-uso", "Termos de Uso", "2.0", "accept", { requires_reacceptance: true });
const PRIVACY = V("10000000-0000-4000-8000-000000000003", "politica-de-privacidade", "Política de Privacidade", "1.0", "acknowledge");
const state = {
  published: false,
  acceptances: [{ id: "20000000-0000-4000-8000-000000000001", document: "termos-de-uso", version: "1.0", acceptance_kind: "accept", context: "signup", accepted_at: iso(NOW - 30 * 86_400_000), version_id: TERMS_1.id }],
};
const mine = () => {
  const current = state.published ? [TERMS_2, PRIVACY] : [];
  const pending = current.filter((v) => !state.acceptances.some((a) => a.version_id === v.id) && (v.requires_reacceptance || !state.acceptances.some((a) => a.document === v.document)));
  return { current, pending, acceptances: [...state.acceptances].reverse().map(({ version_id, ...a }) => a) };
};
function api(method, path, sub, body) {
  if (path === "/v1/subjects") return [200, [{ slug: "matematica", name: "Matemática" }]];
  if (sub !== T.id) return err(401, "not_authenticated", "Faça login para continuar.");
  if (path === "/v1/me" && method === "GET")
    return [200, { id: T.id, email: T.email, display_name: T.name, avatar_url: "https://lh3.googleusercontent.com/a/foto-ficticia=s96-c", status: "active", roles: ["student"],
      onboarding: { student: { status: "completed" }, teacher: null }, created_at: iso(NOW), updated_at: iso(NOW) }];
  if (path === "/v1/scheduling/status") return [200, { stage: "testing", calendar_configured: true, payments_enabled: true, commercial_lessons_enabled: true }];
  if (path === "/v1/payments/status") return [200, { stage: "sandbox", configured: true, commission_bps: 1500, split_enabled: false, hold_minutes: 15 }];
  if (path === "/v1/me/lessons") return [200, []];
  if (path === "/v1/me/legal" && method === "GET") return [200, mine()];
  if (path === "/v1/me/legal/acceptances" && method === "POST") {
    const current = mine().current;
    for (const d of body?.documents ?? []) {
      const v = current.find((x) => x.document === d);
      if (!v) return err(409, "legal_document_not_current", "Documento ainda não vigente.");
      if (!state.acceptances.some((a) => a.version_id === v.id))
        state.acceptances.push({ id: `20000000-0000-4000-8000-${String(state.acceptances.length + 1).padStart(12, "0")}`, document: d, version: v.version, acceptance_kind: v.acceptance_kind, context: body.context, accepted_at: iso(Date.now()), version_id: v.id });
    }
    return [201, mine()];
  }
  return err(404, "not_found", "Recurso não encontrado.");
}

await b.send("Fetch.enable", {
  patterns: [
    { urlPattern: "*accounts.google.com*", requestStage: "Request" },
    { urlPattern: "*supabase.co*", requestStage: "Request" },
    { urlPattern: "*googleusercontent.com*", requestStage: "Request" },
    { urlPattern: `*${API_HOST}*`, requestStage: "Request" },
  ],
});
b.on(async (m) => {
  if (m.method !== "Fetch.requestPaused") return;
  const { requestId, request } = m.params;
  const url = new URL(request.url);
  const reply = (status, body, type = "application/json") =>
    b.send("Fetch.fulfillRequest", {
      requestId,
      responseCode: status,
      responseHeaders: [
        { name: "Content-Type", value: type },
        { name: "Access-Control-Allow-Origin", value: origin },
        { name: "Access-Control-Allow-Headers", value: "authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-upsert, cache-control" },
        { name: "Access-Control-Allow-Methods", value: "GET, POST, PUT, DELETE, OPTIONS" },
      ],
      body: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)).toString("base64"),
    });
  if (url.host === "accounts.google.com") return reply(200, FAKE_GIS, "text/javascript");
  if (url.host.endsWith("googleusercontent.com"))
    return reply(200, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#146A7A"/></svg>`, "image/svg+xml");
  if (request.method === "OPTIONS") return reply(204, "");
  const bearer = String(request.headers.Authorization ?? request.headers.authorization ?? "").replace(/^Bearer /, "");
  let claims = null;
  try {
    claims = bearer ? decode(bearer) : null;
  } catch {
    claims = null;
  }
  if (url.host === API_HOST) {
    let body = null;
    try {
      body = request.postData ? JSON.parse(request.postData) : null;
    } catch {
      body = null;
    }
    const [status, payload] = api(request.method, url.pathname, claims?.sub ?? null, body);
    apiLog.push({ method: request.method, path: url.pathname, body, status });
    return reply(status, payload);
  }
  if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "id_token") return reply(200, session());
  if (url.pathname === "/auth/v1/user") return reply(200, user);
  if (url.pathname === "/auth/v1/logout") return reply(204, "");
  return reply(404, "{}");
});

/* ------------------------------- Auxiliares ------------------------------- */
const PAGE_TEXT = `document.body.innerText.replace(/[\\u00a0\\u202f]/g, ' ')`;
const text = (s) => `${PAGE_TEXT}.includes(${JSON.stringify(s)})`;
async function act(label, expression) {
  const ok = await b.evaluate(expression).catch(() => false);
  if (!ok) await check(false, `ação: ${label}`);
  await sleep(200);
}
const setField = (label, value) =>
  act(`campo ${label}`, `(() => {
    const lab = [...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(${JSON.stringify(label)}));
    const el = lab && (document.getElementById(lab.htmlFor) ?? lab.querySelector('input,select,textarea'));
    if (!el) return false;
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    return true; })()`);
const clickButton = (label) =>
  act(`botão ${label}`, `(() => { const x = [...document.querySelectorAll('button')].find((y) => y.textContent.trim() === ${JSON.stringify(label)} && !y.disabled); if (!x) return false; x.click(); return true; })()`);
async function axe(label) {
  await waitFor(`document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)`, 4000);
  if (!(await b.evaluate("!!window.axe"))) await b.evaluate(`${AXE};1`);
  const v = await b.evaluate(`axe.run(document, { runOnly: { type: "tag", values: ["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"] } }).then((r) => r.violations.map((v) => v.id + " (" + v.nodes.length + "): " + v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")))`);
  await check(v.length === 0, `acessibilidade (axe): ${label}${v.length ? " — " + v.join("; ") : ""}`);
}
/* -------------------------------- Jornada -------------------------------- */
const gateOpen = `!!document.querySelector('dialog[open] [data-testid=legal-gate]')`;
await b.go(base + "/", 1500);
await waitFor(`!!document.querySelector('[data-fake-gis]')`);
await check(await waitFor(`!document.querySelector('[data-testid=email-open], [data-testid=email-access]') && !/Continuar com e-mail|acesso por e-mail|dispon[ií]vel em breve/i.test(document.body.innerText)`), "entrada de produção (e-mail off): Google como único método, sem aviso de e-mail");
await check(await b.evaluate(`[...document.querySelectorAll('[data-testid=entry-footer] nav a')].map((a) => a.getAttribute('href')).join(',') === 'https://edusearch.com.br/termos-de-uso,https://edusearch.com.br/politica-de-privacidade,https://edusearch.com.br/contato' && document.querySelector('[data-testid=entry-copyright]')?.textContent.trim() === '© 2026 EduSearch' && !document.querySelector('[data-testid=institutional-signature]') && !/CNPJ|VyteTech|Todos os direitos reservados/.test(document.body.innerText)`), "tela de entrada: rodapé simplificado (Termos de Uso · Privacidade · Ajuda, © 2026 EduSearch), sem bloco institucional");
await act("botão do Google", `(() => { document.querySelector('[data-fake-gis]').click(); return true; })()`);
await waitFor(`location.pathname.startsWith('/conta')`);

// 1) Documentos apenas candidatos (não vigentes): nada é pedido.
await b.go(base + "/conta", 1500);
await sleep(800);
await check(!(await b.evaluate(gateOpen)), "sem versão vigente: nenhum aceite é pedido");
await check(!apiLog.some((r) => r.method === "POST" && r.path === "/v1/me/legal/acceptances"), "nenhum aceite é registrado sem ação da pessoa");

// 2) Nova versão vigente que exige reaceite + Política (ciência).
state.published = true;
await b.go(base + "/conta", 1500);
await check(await waitFor(gateOpen), "versão vigente pendente: diálogo de aceite");
await check(!apiLog.some((r) => r.method === "POST" && r.path === "/v1/me/legal/acceptances"), "login com Google não é aceite automático: nenhum aceite registrado antes da ação da pessoa");
await check(await b.evaluate(text("Documentos atualizados")), "reaceite identificado (aceite anterior preservado)");
await check(await b.evaluate(`[...document.querySelectorAll('[data-testid=legal-gate] input[type=checkbox]')].every((c) => !c.checked)`), "nenhuma caixa vem marcada");
await check(await b.evaluate(`document.querySelector('[data-testid=legal-accept]').disabled`), "aceitar fica bloqueado até marcar todos");
await check(await b.evaluate(`[...document.querySelectorAll('[data-testid=legal-gate] a')].map((a) => a.getAttribute('href')).join(',') === 'https://edusearch.com.br/termos-de-uso,https://edusearch.com.br/politica-de-privacidade'`), "links para as versões publicadas no website");
await check(await b.evaluate(text("Li e estou ciente da Política de Privacidade")) && (await b.evaluate(text("(versão 2.0)"))), "aceite × ciência e versão exibidos");
await axe("aceite jurídico — diálogo");
for (const [width, dark] of [[320, false], [390, true], [1440, false]]) {
  await b.viewport(width, { dark });
  await sleep(300);
  await check(await b.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), `diálogo sem overflow horizontal em ${width}px`);
  if (shots) await b.screenshot(join(shots, `aceite-${width}-${dark ? "escuro" : "claro"}.png`));
}
await b.viewport(1280);
await act("fechar o diálogo", `(() => { const x = document.querySelector('dialog[open] button[aria-label="Fechar"]'); if (!x) return false; x.click(); return true; })()`);
await check(await waitFor(`!document.querySelector('dialog[open] [data-testid=legal-gate]')`), "fechar só adia nesta página");
await check(!apiLog.some((r) => r.method === "POST" && r.path === "/v1/me/legal/acceptances"), "fechar não registra aceite");
await b.go(base + "/conta", 1500);
await check(await waitFor(gateOpen), "o pedido volta ao recarregar até o aceite");
await act("marcar termos", `(() => { document.querySelectorAll('[data-testid=legal-gate] input[type=checkbox]')[0].click(); return true; })()`);
await check(await b.evaluate(`document.querySelector('[data-testid=legal-accept]').disabled`), "uma caixa só não basta");
await act("marcar política", `(() => { document.querySelectorAll('[data-testid=legal-gate] input[type=checkbox]')[1].click(); return true; })()`);
await act("aceitar", `(() => { const x = document.querySelector('[data-testid=legal-accept]'); if (x.disabled) return false; x.click(); return true; })()`);
await check(await waitFor(`!document.querySelector('dialog[open] [data-testid=legal-gate]')`), "diálogo some depois do aceite");
const post = apiLog.filter((r) => r.method === "POST" && r.path === "/v1/me/legal/acceptances");
await check(post.length === 1 && JSON.stringify(post[0].body) === JSON.stringify({ documents: ["termos-de-uso", "politica-de-privacidade"], context: "reacceptance" }), "envia só documentos e contexto (versão e data são do servidor)");

// 3) Histórico nas Configurações.
await b.go(base + "/conta/configuracoes", 1500);
await check(await waitFor(`document.querySelectorAll('[data-testid=legal-history] li').length === 3`), "histórico com os três aceites (o anterior preservado)");
await check(await b.evaluate(text("Termos de Uso, versão 1.0")) && (await b.evaluate(text("Termos de Uso, versão 2.0"))), "versões antiga e nova no histórico");
await check(await b.evaluate(`document.querySelector('[data-testid=legal-card] [data-testid=institutional-signature]') && [...document.querySelectorAll('[data-testid=legal-card] [data-testid=institutional-signature] p')].map((p) => p.textContent).join('|') === 'EduSearch — uma solução VyteTech Solutions.|CNPJ: 68.154.130/0001-12|São Paulo – SP, Brasil.|© 2026 EduSearch. Todos os direitos reservados.'`), "rodapé institucional padronizado nas Configurações");
await check(await b.evaluate(`document.querySelectorAll('[data-testid=legal-card] a[href^="mailto:"]').length === 7`), "os sete canais oficiais nas Configurações");
await check(await b.evaluate(`[...document.querySelectorAll('[data-testid=legal-card] a[href^="mailto:"]')].every((a) => a.getAttribute('href').endsWith('@edusearch.com.br'))`), "somente canais oficiais");
await check(!(await b.evaluate(gateOpen)), "nada mais pendente");
await axe("configurações — documentos e atendimento");
if (shots) await b.screenshot(join(shots, "configuracoes-documentos.png"));
for (const width of [320, 1440]) {
  await b.viewport(width);
  await sleep(300);
  await check(await b.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), `configurações sem overflow horizontal em ${width}px`);
}

/* ------------------------------ Resultado ------------------------------ */
const errs = b.errors.filter((e) => !/status of (401|403|404|409|422|503)|ERR_FAILED|supabase\.co|edusearch-ci\.test|googleusercontent/.test(e));
await check(errs.length === 0, `sem erros de console inesperados${errs.length ? " — " + errs.slice(0, 3).join(" | ") : ""}`);
await b.close();
if (failures.length) {
  console.log(`\n${failures.length} falha(s):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nAceite jurídico: todas as verificações passaram.");
