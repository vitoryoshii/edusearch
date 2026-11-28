#!/usr/bin/env node
/**
 * Teste de navegador da PROTEÇÃO DE AULA (Lesson Protection Engine), como aluno e como professor.
 *
 * Mesmo servidor do checkout (pagamentos sandbox, API num host fictício); Supabase/GIS FICTÍCIOS.
 * As regras reais (janelas, tolerância, conclusão por evidência, bloqueio de valores, saque, RLS,
 * concorrência) são testadas no backend (tests/db/test_lesson_protection_db.py). Aqui: o FRONTEND
 * nunca envia horário de check-in, só oferece as ações que a API libera, explica a proteção, mostra
 * valores pendentes/bloqueados/elegíveis do professor e é acessível.
 *
 *   node scripts/lessonProtection.mjs http://localhost:5194 [pasta-de-capturas]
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
const T = { id: "00000000-0000-4000-8000-0000000000d4", email: "conta.dupla@example.com", name: "Conta Teste Dupla" };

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
const MIN = 60_000;
const POLICY = { version: "lesson-protection-2026.11-v1", early_checkin_minutes: 15, checkin_tolerance_minutes: 15, contest_window_hours: 48 };
const OTHER = { id: "00000000-0000-4000-8000-0000000000e5", display_name: "Pessoa Parceira" };
const ME = { id: T.id, display_name: T.name };
const L1 = "11111111-1111-4111-8111-111111111111";
const L2 = "22222222-2222-4222-8222-222222222222";
// L1: a conta é ALUNA (aula começou há 5 min). L2: a conta é PROFESSORA (começou há 20 min).
const state = {
  lessons: {
    [L1]: { role: "student", start: NOW - 5 * MIN, status: "scheduled", teacherIn: null, studentIn: null, reported: null, confirmed: null, dispute: null, earning: null, events: [] },
    [L2]: { role: "teacher", start: NOW - 20 * MIN, status: "scheduled", teacherIn: iso(NOW - 19 * MIN), studentIn: null, reported: null, confirmed: null, dispute: null, earning: { amount_cents: 6800, state: "pending_completion", eligible_at: null }, events: [] },
  },
};
const ev = (l, event, actor_kind, detail = {}) => l.events.push({ event, actor_kind, detail, created_at: new Date().toISOString() });
for (const l of Object.values(state.lessons)) ev(l, "protection.started", "service");
ev(state.lessons[L2], "attendance.checked_in", "teacher", { late: false });
const protectionOut = (id) => {
  const l = state.lessons[id];
  const now = Date.now();
  const ends = l.start + 60 * MIN;
  const deadline = ends + 48 * 60 * MIN;
  const mine = l.role === "teacher" ? l.teacherIn : l.studentIn;
  const active = ["scheduled", "in_progress"].includes(l.status);
  const windowOpen = now >= l.start && now <= deadline && !["cancelled", "disputed", "not_held"].includes(l.status);
  return {
    lesson_id: id, role: l.role, delivery_status: l.status, outcome_reason: l.outcome ?? null,
    starts_at: iso(l.start), ends_at: iso(ends), policy: POLICY, checkin_opens_at: iso(l.start - 15 * MIN), contest_deadline: iso(deadline),
    teacher_checked_in_at: l.teacherIn, student_checked_in_at: l.studentIn, teacher_reported_at: l.reported, student_confirmed_at: l.confirmed,
    completed_at: l.status === "completed" ? l.confirmed : null, resolution_justification: null,
    dispute: l.dispute, reschedule: null, earning: l.role === "teacher" ? l.earning : null,
    notes: l.reported ? { topics: ["Frações", "Equações"], notes: null, student_consent: false } : null,
    actions: {
      check_in: active && now >= l.start - 15 * MIN && now < ends && !mine,
      report_completion: false,
      confirm_completion: l.role === "student" && now >= l.start && ["scheduled", "in_progress", "awaiting_confirmation"].includes(l.status),
      report_absence: windowOpen && now >= l.start + 15 * MIN,
      dispute: windowOpen,
      respond_dispute: false,
      propose_reschedule: ["not_held", "disputed"].includes(l.status),
    },
    events: l.events,
  };
};
const lessonOut = (id) => {
  const l = state.lessons[id];
  const party = l.role === "teacher" ? { teacher: ME, student: OTHER } : { teacher: OTHER, student: ME };
  return {
    id, role: l.role, ...party, subject: "matematica", starts_at: iso(l.start), ends_at: iso(l.start + 60 * MIN), status: "scheduled", is_test: false,
    payment: { id: `pay-${id.slice(0, 4)}`, status: "paid", amount_cents: 8000 }, calendar_sync_status: "synced",
    meet_url: "https://meet.google.com/abc-defg-hij", cancelled_at: null, cancelled_by_role: null, created_at: iso(NOW - 86_400_000),
    protection_status: l.status,
  };
};
const err = (status, code, detail) => [status, { detail, code }];
const lessonId = (path) => path.match(/^\/v1\/lessons\/([0-9a-f-]{36})\//)?.[1];

function api(method, path, sub, body) {
  if (path === "/v1/subjects") return [200, [{ slug: "matematica", name: "Matemática" }]];
  if (sub !== T.id) return err(401, "not_authenticated", "Faça login para continuar.");
  if (path === "/v1/me" && method === "GET")
    return [200, { id: T.id, email: T.email, display_name: T.name, avatar_url: "https://lh3.googleusercontent.com/a/foto-ficticia=s96-c", status: "active", roles: ["student", "teacher"],
      onboarding: { student: { status: "completed" }, teacher: { status: "completed", verification_status: "approved", is_published: true } }, created_at: iso(NOW), updated_at: iso(NOW) }];
  if (path === "/v1/scheduling/status") return [200, { stage: "testing", calendar_configured: true, payments_enabled: true, commercial_lessons_enabled: true }];
  if (path === "/v1/payments/status") return [200, { stage: "sandbox", configured: true, commission_bps: 1500, split_enabled: false, hold_minutes: 15 }];
  if (path === "/v1/me/lessons") return [200, Object.keys(state.lessons).map(lessonOut)];
  if (path === "/v1/me/payments") return [200, []];
  if (path === "/v1/me/payout-account") return [200, { status: "split_unavailable" }];
  if (path === "/v1/me/lesson-earnings") {
    const e = state.lessons[L2].earning;
    return [200, { environment: "sandbox", pending_completion_cents: e.state === "pending_completion" ? 6800 : 0, blocked_cents: e.state === "blocked" ? 6800 : 0, eligible_cents: 0, refunded_cents: 0, withdrawn_cents: 0, withdrawal_pending_cents: 0, available_to_withdraw_cents: 0, withdrawals_enabled: false }];
  }
  const id = lessonId(path);
  if (id && !state.lessons[id]) return err(404, "lesson_not_found", "Aula não encontrada.");
  if (id && path.endsWith("/protection") && method === "GET") return [200, protectionOut(id)];
  if (id && path.endsWith("/check-in") && method === "POST") {
    if (body && Object.keys(body).length) return err(422, "validation_error", "O check-in não aceita dados do cliente.");
    const l = state.lessons[id];
    const stamp = new Date().toISOString(); // horário do "servidor"
    if (l.role === "teacher") l.teacherIn ??= stamp;
    else l.studentIn ??= stamp;
    ev(l, "attendance.checked_in", l.role);
    return [200, protectionOut(id)];
  }
  if (id && path.endsWith("/confirm") && method === "POST") {
    const l = state.lessons[id];
    if (l.role !== "student") return err(409, "lesson_action_not_allowed", "Esta ação não está disponível para a aula agora.");
    l.status = "completed";
    l.confirmed = new Date().toISOString();
    l.outcome = "student_confirmed";
    ev(l, "lesson.completed", "student", { rule: "student_confirmed" });
    return [200, protectionOut(id)];
  }
  if (id && path.endsWith("/disputes") && method === "POST") {
    const l = state.lessons[id];
    if (!body?.description || body.description.length < 10) return err(422, "dispute_description_invalid", "Descreva o ocorrido em 10 a 1000 caracteres.");
    const absence = body.reason === (l.role === "student" ? "teacher_absent" : "student_absent");
    l.dispute = { id: "d1", status: "open", reason: body.reason, opened_by_role: l.role, description: body.description, counter_statement: null, resolution: null, resolution_justification: null, created_at: new Date().toISOString(), resolved_at: null };
    l.status = absence ? "not_held" : "disputed";
    l.outcome = absence ? (l.role === "teacher" ? "student_no_show" : "teacher_no_show") : null;
    if (l.earning) l.earning.state = "blocked";
    ev(l, "dispute.opened", l.role, { reason: body.reason });
    return [200, protectionOut(id)];
  }
  if (path === "/v1/me/teacher-finance")
    return [200, { period: "30d", environment: "sandbox", commission_bps: 1500, summary: { gross_cents: 8000, commission_cents: 1200, teacher_share_cents: 6800, gateway_fee_cents: 0, paid_lessons: 1, pending_lessons: 0, cancelled_lessons: 0, refunded_lessons: 0 }, payout_account: { status: "split_unavailable" }, payments: [] }];
  if (path === "/v1/me/commission-progress")
    return [200, { environment: "sandbox", policy_version: "v1", progression_active: false, current_level: 0, current_rate_bps: 1500, next_rate_bps: null, eligible_paid_lessons: 1, next_level_paid_lessons: null, lessons_remaining: null, evaluation_days: 90, eligibility: "no_next_level", simulation_amount_cents: 10000, simulation_commission_cents: 1500, simulation_teacher_share_cents: 8500 }];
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
const openLesson = async (id) => {
  await b.go(`${base}/conta/aulas/${id}`, 1200);
  await waitFor(`!!document.querySelector('[data-testid=lesson-protection]') || document.body.innerText.includes('não encontrada')`);
};

/* -------------------------------- Jornada -------------------------------- */
await b.go(base + "/", 1500);
await waitFor(`!!document.querySelector('[data-fake-gis]')`);
await act("botão do Google", `(() => { document.querySelector('[data-fake-gis]').click(); return true; })()`);
await waitFor(`location.pathname.startsWith('/conta')`);

await b.go(base + "/conta/aulas", 1200);
await check(await waitFor(`document.querySelectorAll('[data-testid=lesson-protection-link]').length === 2`), "aulas pagas mostram o acompanhamento da Proteção de Aula");
await check(await waitFor(text("Aula agendada")), "lista exibe o status de realização separado do pagamento");
await axe("minhas aulas — proteção");

// ---- Aluno: check-in e confirmação
await openLesson(L1);
await check((await waitFor(`!!document.querySelector('[data-testid=protection-explainer]')`)) && (await b.evaluate(text("não limita seus direitos como consumidor"))), "aluno: explicação da Proteção de Aula e dos direitos do consumidor");
await check(await b.evaluate(text("Abrir o link da chamada não comprova presença")), "aluno: clicar no link não é tratado como presença");
await check(await b.evaluate(`!document.querySelector('[data-testid=lesson-earning]')`), "aluno: valores do professor não são exibidos");
await check(await b.evaluate(`!!document.querySelector('[data-testid=check-in]')`), "aluno: botão contextual de check-in na janela permitida");
await axe("aula — aluno antes do check-in");
if (shots) await b.screenshot(join(shots, "protecao-aluno-checkin.png"));
await act("check-in", `(() => { document.querySelector('[data-testid=check-in]').click(); return true; })()`);
await check(await waitFor(text("Seu check-in foi registrado")), "aluno: check-in registrado com horário do servidor");
const checkinCall = apiLog.find((r) => r.method === "POST" && r.path.endsWith("/check-in"));
await check(!!checkinCall && (checkinCall.body === null || Object.keys(checkinCall.body).length === 0), "check-in não envia horário nem dados do cliente");
await check(await waitFor(`[...document.querySelectorAll('a')].some((a) => a.href.startsWith('https://meet.google.com/'))`), "após o check-in, botão de entrada no Meet");

state.lessons[L1].status = "awaiting_confirmation";
state.lessons[L1].teacherIn = iso(NOW - 4 * MIN);
state.lessons[L1].reported = new Date().toISOString();
ev(state.lessons[L1], "lesson.completion_reported", "teacher");
await openLesson(L1);
await check(await waitFor(`!!document.querySelector('[data-testid=confirm-card]')`), "aluno: confirmação disponível após o relato do professor");
await check(await b.evaluate(`[...document.querySelectorAll('[data-testid=protection-history] li')].length >= 3`), "histórico de eventos exibido");
await act("consentimento", `(() => { const c = document.querySelector('[data-testid=confirm-card] input[type=checkbox]'); if (!c) return false; c.click(); return c.checked; })()`);
await act("confirmar aula", `(() => { document.querySelector('[data-testid=confirm-lesson]').click(); return true; })()`);
await check(await waitFor(`document.querySelector('[data-testid=lesson-protection]')?.dataset.status === 'completed'`), "aluno: aula concluída após confirmação");
const confirmCall = apiLog.find((r) => r.method === "POST" && r.path.endsWith("/confirm"));
await check(confirmCall?.body?.learning_consent === true, "consentimento do Learning Engine é explícito e opcional");
await axe("aula — concluída");
if (shots) await b.screenshot(join(shots, "protecao-aluno-concluida.png"));

// ---- Professor: ausência do aluno e valor bloqueado
await openLesson(L2);
await check(await waitFor(`document.querySelector('[data-testid=lesson-earning]')?.innerText.includes('Pendente de conclusão')`), "professor: parcela pendente de conclusão");
await check(await waitFor(`!!document.querySelector('[data-testid=dispute-form]')`), "professor: pode informar ausência após a tolerância");
await check(
  await b.evaluate(`[...document.querySelectorAll('[data-testid=dispute-form] option')].some((o) => o.value === 'student_absent') && ![...document.querySelectorAll('[data-testid=dispute-form] option')].some((o) => o.value === 'teacher_absent')`),
  "professor só informa ausência da outra parte",
);
await setField("Descreva o ocorrido", "Aguardei 20 minutos na sala e o aluno não entrou.");
await clickButton("Enviar contestação");
await check(await waitFor(`document.querySelector('[data-testid=lesson-protection]')?.dataset.status === 'not_held'`), "professor: aula registrada como não realizada");
await check(await waitFor(`document.querySelector('[data-testid=lesson-earning]')?.innerText.includes('Bloqueado')`), "professor: parcela bloqueada até a análise");
await check(await b.evaluate(`!!document.querySelector('[data-testid=dispute-card]') && !!document.querySelector('[data-testid=reschedule-card]')`), "contestação e reagendamento exibidos");
await axe("aula — não realizada");
if (shots) await b.screenshot(join(shots, "protecao-professor-nao-realizada.png"));

await b.go(base + "/conta/pagamentos", 1200);
await check(await waitFor(`!!document.querySelector('[data-testid=lesson-earnings]')`), "financeiro: valores da Proteção de Aula");
await check(
  await waitFor(`document.querySelector('[data-testid=earnings-blocked_cents]')?.innerText.includes('68,00') && document.querySelector('[data-testid=earnings-available_to_withdraw_cents]')?.innerText.includes('0,00')`),
  "financeiro: bloqueado e disponível para saque vêm da API (nada sacável sem conclusão)",
);
await check(await b.evaluate(text("Saques pela EduSearch ainda não estão habilitados")), "financeiro: saques desabilitados informados");
await axe("financeiro — proteção");
if (shots) await b.screenshot(join(shots, "protecao-financeiro.png"));

for (const [width, dark] of [[1440, false], [390, true], [320, false]]) {
  await b.viewport(width, { dark });
  await openLesson(L2);
  await check(await b.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), `sem overflow horizontal em ${width}px`);
  if (shots) await b.screenshot(join(shots, `protecao-${width}-${dark ? "escuro" : "claro"}.png`));
}

// Aula de outra pessoa (ou inexistente): nenhum estado vaza.
await b.go(`${base}/conta/aulas/33333333-3333-4333-8333-333333333333`, 1200);
await check(await waitFor(text("Aula não encontrada")), "aula de outra pessoa: não encontrada");

/* ------------------------------ Resultado ------------------------------ */
const errs = b.errors.filter((e) => !/status of (401|403|404|409|422|503)|ERR_FAILED|supabase\.co|edusearch-ci\.test|googleusercontent/.test(e));
await check(errs.length === 0, `sem erros de console inesperados${errs.length ? " — " + errs.slice(0, 3).join(" | ") : ""}`);
await b.close();
if (failures.length) {
  console.log(`\n${failures.length} falha(s):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nProteção de Aula: todas as verificações passaram.");
