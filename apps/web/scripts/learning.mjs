#!/usr/bin/env node
/**
 * Teste de navegador do LEARNING SPACE V1 (Meus estudos), como aluno.
 *
 * API FICTÍCIA. Regras reais (só aulas concluídas, isolamento, RLS do checklist) estão em
 * apps/api/tests/db/test_learning_db.py. Aqui: progresso só com contagens reais, tópicos e
 * anotações do professor, checklist (criar, marcar, remover, adicionar tópico), cronograma pelos
 * dias preferidos, nenhum resumo gerado, acessível de 320 a 1440 px.
 *
 *   node scripts/learning.mjs http://localhost:5194 [pasta-de-capturas]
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
const T = { id: "00000000-0000-4000-8000-0000000000a7", email: "aluna.estudos@example.com", name: "Aluna Teste Estudos" };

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
const LESSON = "33333333-4444-4555-8666-777777777777";
const state = { items: [], seq: 0 };
const err = (status, code, detail) => [status, { detail, code }];
const learningOut = () => ({
  goal: "Passar no ENEM",
  preferred_weekdays: ["ter", "qui"],
  preferred_periods: ["noite"],
  progress: {
    lessons_completed: 1, minutes_studied: 60, distinct_topics: 2,
    items_done: state.items.filter((i) => i.done).length, items_total: state.items.length,
    by_subject: [{ subject: "matematica", subject_name: "Matemática", lessons_completed: 1, minutes_studied: 60, topics: ["Frações", "Porcentagem"] }],
  },
  completed: [{ lesson_id: LESSON, subject: "matematica", subject_name: "Matemática", teacher_name: "Professora Credenciada", starts_at: iso(NOW - 2 * 86_400_000), ends_at: iso(NOW - 2 * 86_400_000 + 3_600_000), completed_at: iso(NOW - 86_400_000), topics: ["Frações", "Porcentagem"], teacher_notes: "Refazer a lista 2.", learning_consent: true }],
  upcoming: [],
  plan: [{ day: new Date(NOW + 86_400_000).toISOString().slice(0, 10), weekday: "ter", period: "noite", focus: "Revisar: Frações" }],
  items: state.items,
});
function api(method, path, sub, body) {
  if (path === "/v1/subjects") return [200, [{ slug: "matematica", name: "Matemática" }]];
  if (sub !== T.id) return err(401, "not_authenticated", "Faça login para continuar.");
  if (path === "/v1/me" && method === "GET")
    return [200, { id: T.id, email: T.email, display_name: T.name, avatar_url: "https://lh3.googleusercontent.com/a/foto-ficticia=s96-c", status: "active", roles: ["student"],
      onboarding: { student: { status: "completed" }, teacher: null }, created_at: iso(NOW), updated_at: iso(NOW) }];
  if (path === "/v1/scheduling/status") return [200, { stage: "testing", calendar_configured: true, payments_enabled: true, commercial_lessons_enabled: true }];
  if (path === "/v1/payments/status") return [200, { stage: "sandbox", configured: true, commission_bps: 1500, split_enabled: false, hold_minutes: 15 }];
  if (path === "/v1/me/lessons") return [200, []];
  if (path === "/v1/me/learning") return [200, learningOut()];
  if (path === "/v1/me/study-items" && method === "POST") {
    if (!body?.title || body.title.length < 2) return err(422, "validation_error", "Título inválido.");
    const item = { id: `00000000-0000-4000-8000-${String(++state.seq).padStart(12, "0")}`, title: body.title, subject: null, lesson_id: null, done: false, done_at: null, created_at: iso(Date.now()) };
    state.items.push(item);
    return [201, item];
  }
  const m = path.match(/^\/v1\/me\/study-items\/(.+)$/);
  if (m && method === "PUT") {
    const item = state.items.find((i) => i.id === m[1]);
    if (!item) return err(404, "study_item_not_found", "Item não encontrado.");
    item.done = body.done; item.done_at = body.done ? iso(Date.now()) : null;
    return [200, item];
  }
  if (m && method === "DELETE") {
    state.items = state.items.filter((i) => i.id !== m[1]);
    return [204, ""];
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
await b.go(base + "/", 1500);
await waitFor(`!!document.querySelector('[data-fake-gis]')`);
await act("botão do Google", `(() => { document.querySelector('[data-fake-gis]').click(); return true; })()`);
await waitFor(`location.pathname.startsWith('/conta')`);

await b.go(base + "/conta/aulas", 1200);
await check(await waitFor(`!!document.querySelector('[data-testid=learning-entry]')`), "Minhas aulas leva a Meus estudos");
await act("abrir estudos", `(() => { document.querySelector('[data-testid=learning-entry]').click(); return true; })()`);
await check(await waitFor(`!!document.querySelector('[data-testid=learning-space]')`), "área de estudos carregada");
await check(await b.evaluate(text("Passar no ENEM")), "objetivo do aluno exibido");
await check(await b.evaluate(`document.querySelector('[data-testid=learning-progress]').innerText.includes('Aulas concluídas') && document.querySelector('[data-testid=learning-progress]').innerText.includes('1 h')`), "progresso com contagens reais");
await check(!(await b.evaluate(`/\\d+\\s?%/.test(document.querySelector('[data-testid=learning-space]').innerText)`)), "nenhum percentual inventado");
await check(await b.evaluate(text("Anotações do professor: Refazer a lista 2.")) && (await b.evaluate(text("Porcentagem"))), "tópicos e anotações do professor");
await check(!(await b.evaluate(`/resumo gerado|gerado por ia|inteligência artificial/i.test(document.body.innerText)`)), "nenhum resumo gerado automaticamente");
await check(await b.evaluate(text("Revisar: Frações")) && (await b.evaluate(text("Noite"))), "cronograma pelos dias preferidos e tópicos reais");
await axe("estudos — início");

await setField("Novo item", "Lista de exercícios 3");
await clickButton("Adicionar");
await check(await waitFor(`document.querySelectorAll('[data-testid=study-item]').length === 1`), "item adicionado ao checklist");
await act("marcar item", `(() => { document.querySelector('[data-testid=study-item] input[type=checkbox]').click(); return true; })()`);
await check(await waitFor(`document.querySelector('[data-testid=study-item]')?.dataset.done === 'true'`), "item marcado como feito");
await check(await waitFor(text("1 de 1")), "progresso do checklist atualizado");
await clickButton("+ Revisar Porcentagem");
await check(await waitFor(`document.querySelectorAll('[data-testid=study-item]').length === 2`), "tópico da aula vira item do checklist");
await act("remover item", `(() => { document.querySelector('[data-testid=study-item] button[aria-label^="Remover"]').click(); return true; })()`);
await check(await waitFor(`document.querySelectorAll('[data-testid=study-item]').length === 1`), "item removido");
await axe("estudos — checklist");
if (shots) await b.screenshot(join(shots, "estudos.png"));

for (const [width, dark] of [[1440, false], [390, true], [320, false]]) {
  await b.viewport(width, { dark });
  await b.go(base + "/conta/estudos", 1200);
  await waitFor(`!!document.querySelector('[data-testid=learning-space]')`);
  await check(await b.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), `sem overflow horizontal em ${width}px`);
  if (shots) await b.screenshot(join(shots, `estudos-${width}-${dark ? "escuro" : "claro"}.png`));
}

/* ------------------------------ Resultado ------------------------------ */
const errs = b.errors.filter((e) => !/status of (401|403|404|409|422|503)|ERR_FAILED|supabase\.co|edusearch-ci\.test|googleusercontent/.test(e));
await check(errs.length === 0, `sem erros de console inesperados${errs.length ? " — " + errs.slice(0, 3).join(" | ") : ""}`);
await b.close();
if (failures.length) {
  console.log(`\n${failures.length} falha(s):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nMeus estudos: todas as verificações passaram.");
