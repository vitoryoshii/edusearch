#!/usr/bin/env node
/**
 * Teste de navegador das RECOMENDAÇÕES (Smart Match Engine V1), como aluno.
 *
 * API e Supabase/GIS FICTÍCIOS. A nota, os pesos e a elegibilidade são do servidor e estão testados
 * em apps/api/tests (test_matching.py e tests/db/test_matching_db.py). Aqui: a tela envia só filtros
 * (nunca nota), mostra a compatibilidade com os motivos e a composição, oferece estado vazio com
 * alternativas reais, não inventa avaliações e é acessível de 320 a 1440 px.
 *
 *   node scripts/matching.mjs http://localhost:5194 [pasta-de-capturas]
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
const T = { id: "00000000-0000-4000-8000-0000000000f6", email: "aluna.match@example.com", name: "Aluna Teste Match" };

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
const TEACHER_ID = "11111111-2222-4333-8444-555555555555";
const queries = [];
const err = (status, code, detail) => [status, { detail, code }];
function api(method, path, sub, body, search) {
  if (path === "/v1/subjects") return [200, [{ slug: "matematica", name: "Matemática" }, { slug: "fisica", name: "Física" }]];
  // Catálogo acadêmico (autocomplete do campo de disciplina): público, sem login.
  if (path === "/v1/catalog/subjects") {
    const plain = (s) => s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
    const k = plain(new URLSearchParams(search).get("q") ?? "");
    const items = [{ slug: "matematica", name: "Matemática" }, { slug: "fisica", name: "Física" }].filter((s) => plain(s.name).includes(k));
    return [200, { items, total: items.length, limit: 30, offset: 0 }];
  }
  if (sub !== T.id) return err(401, "not_authenticated", "Faça login para continuar.");
  if (path === "/v1/me" && method === "GET")
    return [200, { id: T.id, email: T.email, display_name: T.name, avatar_url: "https://lh3.googleusercontent.com/a/foto-ficticia=s96-c", status: "active", roles: ["student"],
      onboarding: { student: { status: "completed" }, teacher: null }, created_at: iso(NOW), updated_at: iso(NOW) }];
  if (path === "/v1/scheduling/status") return [200, { stage: "testing", calendar_configured: true, payments_enabled: true, commercial_lessons_enabled: true }];
  if (path === "/v1/payments/status") return [200, { stage: "sandbox", configured: true, commission_bps: 1500, split_enabled: false, hold_minutes: 15 }];
  if (path === "/v1/teachers") return [200, []];
  if (path === "/v1/match/teachers") {
    const q = new URLSearchParams(search);
    queries.push(Object.fromEntries([...q.keys()].map((k) => [k, q.getAll(k).join(",")])));
    const base = {
      model_version: "smart-match-2026.11-v1",
      weights: { subject: 35, availability: 25, budget: 20, experience: 15, modality: 5 },
      criteria: { subject: q.get("subject"), level: "medio", budget_max_cents: 8000, modality: "online", weekdays: q.getAll("weekdays"), periods: q.getAll("periods"), from_profile: ["education_level", "budget_max_cents"] },
    };
    if (q.get("subject") === "fisica")
      return [200, { ...base, results: [], total_candidates: 0, suggestions: ["Ainda não há professores credenciados com horários para esta disciplina.", "Tente outra disciplina ou volte em breve."] }];
    return [200, { ...base, total_candidates: 1, suggestions: [], results: [{
      teacher: { id: TEACHER_ID, display_name: "Professora Credenciada", avatar_url: null, headline: "Matemática para o ENEM", modality: "online", experience: "5-mais", price_cents: 8000, lesson_durations_minutes: [60] },
      score: 88, breakdown: { subject: 35, availability: 13, budget: 20, experience: 15, modality: 5 },
      reasons: ["Ensina Matemática para Ensino Médio", "Atende 1 de 2 combinações de dia e período (noite)", "Dentro do seu orçamento (R$ 80,00 por aula)", "Experiência declarada: mais de 5 anos"],
      next_slot: iso(NOW + 86_400_000),
    }] }];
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
    const [status, payload] = api(request.method, url.pathname, claims?.sub ?? null, body, url.search);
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
/** Autocomplete do catálogo: digita, espera a opção do servidor e escolhe. */
async function pickSubject(term, slug) {
  await act(`buscar ${term}`, `(() => { const i = document.querySelector('[data-testid=match-subject-input]'); if (!i) return false; i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(term)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await waitFor(`!!document.querySelector('[data-testid=match-subject-results] [data-slug=${slug}]')`);
  await act(`escolher ${slug}`, `(() => { const o = document.querySelector('[data-testid=match-subject-results] [data-slug=${slug}]'); if (!o) return false; o.click(); return true; })()`);
}
const clickButton = (label) =>
  act(`botão ${label}`, `(() => { const x = [...document.querySelectorAll('button')].find((y) => y.textContent.trim() === ${JSON.stringify(label)} && !y.disabled); if (!x) return false; x.click(); return true; })()`);
async function axe(label) {
  await waitFor(`document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)`, 4000);
  if (!(await b.evaluate("!!window.axe"))) await b.evaluate(`${AXE};1`);
  const v = await b.evaluate(`axe.run(document, { runOnly: { type: "tag", values: ["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"] } }).then((r) => r.violations.map((v) => v.id + " (" + v.nodes.length + "): " + v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")))`);
  await check(v.length === 0, `acessibilidade (axe): ${label}${v.length ? " — " + v.join("; ") : ""}`);
}
/* -------------------------------- Jornada -------------------------------- */
await b.go(base + "/", 1500);
await waitFor(`!!document.querySelector('[data-fake-gis]')`);
await act("botão do Google", `(() => { document.querySelector('[data-fake-gis]').click(); return true; })()`);
await waitFor(`location.pathname.startsWith('/conta')`);

await b.go(base + "/conta/explorar", 1200);
await check(await waitFor(`!!document.querySelector('[data-testid=match-entry]')`), "Explorar leva às recomendações");
await act("abrir recomendações", `(() => { document.querySelector('[data-testid=match-entry]').click(); return true; })()`);
await check(await waitFor(`location.pathname === '/conta/recomendacoes' && !!document.querySelector('[data-testid=match-intro]')`), "tela de recomendações explica os pesos");
await axe("recomendações — início");
await check(await b.evaluate(`!document.querySelector('[data-testid=match-form] select[required]') && !!document.querySelector('[data-testid=match-subject-input][role=combobox]')`), "disciplina pelo catálogo oficial (autocomplete), sem lista simples");
await pickSubject("matematica", "matematica");
await act("dia segunda", `(() => { const l = [...document.querySelectorAll('label')].find((x) => x.textContent.trim() === 'Seg'); l.click(); return true; })()`);
await clickButton("Recomendar professores");
await check(await waitFor(`!!document.querySelector('[data-testid=match-result]')`), "resultado recomendado exibido");
await check(await b.evaluate(text("Compatibilidade 88/100")), "nota de compatibilidade do servidor (0–100)");
await check(await b.evaluate(text("Dentro do seu orçamento (R$ 80,00 por aula)")) && (await b.evaluate(text("Disponibilidade:"))), "motivos e composição da nota visíveis");
await check(!(await b.evaluate(`/avalia|estrela|★/i.test(document.body.innerText)`)), "nenhuma avaliação inventada");
const sent = queries.at(-1) ?? {};
await check(sent.subject === "matematica" && sent.weekdays === "seg" && sent.use_profile === "true" && !("score" in sent), "app envia só filtros (nunca nota)");
await check(await b.evaluate(`[...document.querySelectorAll('[data-testid=match-result] a')].some((a) => a.getAttribute('href') === '/conta/professores/${TEACHER_ID}')`), "resultado leva ao perfil real do professor");
await axe("recomendações — resultado");
if (shots) await b.screenshot(join(shots, "recomendacoes-resultado.png"));

await pickSubject("fisica", "fisica");
await clickButton("Recomendar professores");
await check(await waitFor(`!!document.querySelector('[data-testid=match-empty]')`) && (await b.evaluate(text("Tente outra disciplina"))), "estado vazio com alternativas reais");
await axe("recomendações — vazio");
if (shots) await b.screenshot(join(shots, "recomendacoes-vazio.png"));

for (const [width, dark] of [[1440, false], [390, true], [320, false]]) {
  await b.viewport(width, { dark });
  await b.go(base + "/conta/recomendacoes", 1200);
  await waitFor(`!!document.querySelector('[data-testid=match-form]')`);
  await check(await b.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), `sem overflow horizontal em ${width}px`);
  if (shots) await b.screenshot(join(shots, `recomendacoes-${width}-${dark ? "escuro" : "claro"}.png`));
}

/* ------------------------------ Resultado ------------------------------ */
const errs = b.errors.filter((e) => !/status of (401|403|404|409|422|503)|ERR_FAILED|supabase\.co|edusearch-ci\.test|googleusercontent/.test(e));
await check(errs.length === 0, `sem erros de console inesperados${errs.length ? " — " + errs.slice(0, 3).join(" | ") : ""}`);
await b.close();
if (failures.length) {
  console.log(`\n${failures.length} falha(s):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nRecomendações: todas as verificações passaram.");
