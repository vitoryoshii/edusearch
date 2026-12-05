#!/usr/bin/env node
/**
 * Teste de navegador da JORNADA DE CREDENCIAMENTO (Trust Engine).
 *
 * Mesmo servidor do checkout (VITE_STAGE_PROFILE_PERSISTENCE=testing, API num host fictício);
 * Supabase/GIS/Storage FICTÍCIOS, interceptados no navegador. As regras reais (inspeção do conteúdo,
 * regras versionadas, aprovação só com evidência, RLS, elegibilidade comercial) são testadas no
 * backend (tests/db/test_trust_engine_db.py). Aqui: o FRONTEND não envia estado de aprovação, envia
 * arquivos só para a pasta do próprio usuário, mostra progresso real (sem percentuais) e é acessível.
 *
 *   node scripts/credentialing.mjs http://localhost:5194 [pasta-de-capturas]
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
const T = { id: "00000000-0000-4000-8000-0000000000c3", email: "prof.t@example.com", name: "Professora Teste T" };

const b = await launch();
const failures = [];
const apiLog = [];
const uploads = [];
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

const NOW = new Date().toISOString();
const state = { dossier: null, documents: [], phase: "none", contestation: null, profile: null, storageFail: false, registerFail: false };
/* Cadastro de professor já salvo (GET /v1/me/teacher-profile) — usado na etapa 5 do onboarding. */
const PROFILE = {
  headline: null, bio: "Professora de matemática há oito anos, com foco em ENEM e reforço escolar.", subjects: ["matematica"], subject_levels: {},
  specialty_slugs: [], specialties: null, academic_background: "Licenciatura em Matemática", experience: "5-mais", teaching_methods: ["exercicios"],
  methodology: null, price_cents: 8000, lesson_durations_minutes: [60], lesson_duration_minutes: 60, modality: "online", available_weekdays: ["ter"],
  available_periods: ["tarde"], verification_status: "pending", is_published: false, published_at: null, created_at: NOW, updated_at: NOW,
};
const EVIDENCE = (identity) => [
  { validator: "registration_validator", requirement: "registration.terms_current", mandatory: true, result: "passed", source: "self_declared", reason_code: "registration.terms_accepted", observed_at: NOW },
  { validator: "document_validator", requirement: "document.identity_valid", mandatory: true, result: "passed", source: "file_analysis", reason_code: "document.content_verified", observed_at: NOW },
  { validator: "identity_validator", requirement: "identity.verified", mandatory: true, result: identity, source: "external_registry", reason_code: identity === "passed" ? "identity.verified_by_registry" : "identity.trusted_source_unavailable", observed_at: NOW },
  { validator: "curriculum_analyzer", requirement: "curriculum.experience_described", mandatory: false, result: "inconclusive", source: "self_declared", reason_code: "curriculum.experience_brief", observed_at: NOW },
];
const verificationOut = () => ({ ...state.dossier, documents: state.documents.map(({ kind, version, status, uploaded_at }) => ({ document_kind: kind, version, status, uploaded_at })) });
const progressOut = () => {
  const phase = state.phase;
  const human = { changes_requested: "changes_requested", suspended: "rejected" }[phase];
  const decision = human
    ? { id: "dec-h", decision: human, reasons: [phase === "suspended" ? "verification.credential_revoked_document" : "document.identity_unreadable"], actor_kind: "human", rules_version: null, decided_at: NOW, contestable: false }
    : ["pending_external", "approved", "contested"].includes(phase)
    ? { id: "dec-1", decision: phase === "approved" ? "approved" : "pending_external", reasons: [], actor_kind: "service", rules_version: "trust-rules-2026.11-v1", decided_at: NOW, contestable: phase === "pending_external" }
    : null;
  return {
    status: state.dossier.status,
    review_reason: { pending_external: "identity.trusted_source_unavailable", changes_requested: "document.identity_unreadable", suspended: "verification.credential_revoked_document" }[phase] ?? null,
    submitted_at: state.dossier.submitted_at, processing: phase === "submitted", decision,
    evidence: decision ? EVIDENCE(phase === "approved" || phase === "suspended" ? "passed" : "unavailable") : [],
    contestation: state.contestation,
    documents: state.documents.map(({ kind, version, status, uploaded_at, review_reason }) => ({ kind, version, status, inspection_status: "passed", inspection_code: "inspection.content_verified", review_reason: review_reason ?? null, uploaded_at })),
  };
};
const err = (status, code, detail) => [status, { detail, code }];

function api(method, path, sub, body) {
  if (path === "/v1/subjects") return [200, [{ slug: "matematica", name: "Matemática" }]];
  if (sub !== T.id) return err(401, "not_authenticated", "Faça login para continuar.");
  if (path === "/v1/me" && method === "GET")
    return [200, { id: T.id, email: T.email, display_name: T.name, avatar_url: "https://lh3.googleusercontent.com/a/foto-ficticia=s96-c", status: "active", roles: ["teacher"],
      onboarding: { student: null, teacher: { status: "completed", verification_status: state.phase === "approved" ? "approved" : "pending", is_published: state.phase === "approved" } }, created_at: NOW, updated_at: NOW }];
  if (path === "/v1/scheduling/status") return [200, { stage: "testing", calendar_configured: true, payments_enabled: false, commercial_lessons_enabled: false }];
  if (path === "/v1/me/teacher-profile" && method === "GET") return state.profile ? [200, state.profile] : err(404, "teacher_profile_not_found", "Cadastro ainda não salvo.");
  if (path === "/v1/me/teacher-profile" && method === "PUT") {
    if ("verification_status" in body || "is_published" in body) return err(422, "validation_error", "Campo não permitido.");
    state.profile = { ...PROFILE, ...body };
    return [200, state.profile];
  }
  if (path === "/v1/me/teacher-verification" && method === "GET") return state.dossier ? [200, verificationOut()] : err(404, "teacher_verification_not_found", "Dossiê de credenciamento ainda não iniciado.");
  if (path === "/v1/me/teacher-verification" && method === "PUT") {
    if ("status" in body || "is_published" in body || "teacher_id" in body) return err(422, "validation_error", "Campo não permitido.");
    state.dossier = { status: "draft", qualification_kind: body.qualification_kind, institution: body.institution, qualification: body.qualification, submitted_at: null, review_reason: null, terms_version: body.terms_version, terms_accepted_at: NOW };
    return [200, verificationOut()];
  }
  if (path === "/v1/me/teacher-verification/progress") return state.dossier ? [200, progressOut()] : err(404, "teacher_verification_not_found", "Dossiê ainda não iniciado.");
  if (path === "/v1/me/teacher-verification/documents" && method === "POST") {
    if (!body.storage_path.startsWith(`${T.id}/`)) return err(422, "invalid_document_path", "Caminho de documento inválido.");
    if (state.registerFail) {
      state.registerFail = false;
      return err(422, "document_content_rejected", "O PDF contém scripts ou anexos e não pode ser aceito.");
    }
    const version = state.documents.filter((d) => d.kind === body.document_kind).length + 1;
    const doc = { kind: body.document_kind, version, status: "quarantined", uploaded_at: NOW };
    state.documents.push(doc);
    return [201, { document_kind: doc.kind, version, status: doc.status, uploaded_at: NOW }];
  }
  if (path === "/v1/me/teacher-verification/submit" && method === "POST") {
    state.dossier.status = "submitted";
    state.dossier.submitted_at = NOW;
    state.phase = "submitted";
    return [200, verificationOut()];
  }
  if (path === "/v1/me/teacher-verification/contest" && method === "POST") {
    if ((body.reason ?? "").length < 20) return err(422, "contestation_reason_invalid", "Explique a contestação com 20 a 2000 caracteres.");
    state.contestation = { status: "open", created_at: NOW, resolution: null, resolved_at: null };
    state.dossier.status = "under_review";
    state.phase = "contested";
    return [200, progressOut()];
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
  // Storage privado (fictício): só registra o caminho e o dono do token.
  const storage = url.pathname.match(/^\/storage\/v1\/object\/teacher-verification\/(.+)$/);
  if (storage && request.method === "POST") {
    if (state.storageFail) {
      state.storageFail = false;
      return reply(500, { statusCode: "500", error: "internal", message: "falha simulada" });
    }
    uploads.push({ path: decodeURIComponent(storage[1]), sub: claims?.sub ?? null });
    return reply(200, { Key: `teacher-verification/${storage[1]}`, Id: crypto.randomUUID() });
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
const chooseFile = (kind, name, type, content) =>
  act(`arquivo ${kind}`, `(() => {
    const input = document.querySelector('[data-testid="upload-${kind}"]');
    if (!input) return false;
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(content)}], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true; })()`);
const clickButton = (label) =>
  act(`botão ${label}`, `(() => { const x = [...document.querySelectorAll('button')].find((y) => y.textContent.trim() === ${JSON.stringify(label)} && !y.disabled); if (!x) return false; x.click(); return true; })()`);
async function axe(label) {
  await waitFor(`document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)`, 4000);
  if (!(await b.evaluate("!!window.axe"))) await b.evaluate(`${AXE};1`);
  const v = await b.evaluate(`axe.run(document, { runOnly: { type: "tag", values: ["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"] } }).then((r) => r.violations.map((v) => v.id + " (" + v.nodes.length + "): " + v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")))`);
  await check(v.length === 0, `acessibilidade (axe): ${label}${v.length ? " — " + v.join("; ") : ""}`);
}
const reload = async () => {
  await b.go(base + "/conta/credenciamento", 1200);
  await waitFor(`!!document.querySelector('[data-testid=credentialing]')`);
};

/* -------------------------------- Jornada -------------------------------- */
await b.go(base + "/", 1500);
await waitFor(`!!document.querySelector('[data-fake-gis]')`);
await act("botão do Google", `(() => { document.querySelector('[data-fake-gis]').click(); return true; })()`);
await waitFor(`location.pathname.startsWith('/conta')`);

await check(await b.evaluate(`[...document.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/conta/credenciamento')`), "menu do professor leva ao credenciamento");
await reload();
await check(await waitFor(text("Não iniciado")), "dossiê não iniciado");
await check(await b.evaluate(`!!document.querySelector('[data-testid=dossier-form]')`), "formulário de dados profissionais");
await axe("credenciamento — dados");
if (shots) await b.screenshot(join(shots, "credenciamento-dados.png"));

await setField("Data de nascimento", "1990-01-02");
await setField("Instituição de ensino", "Universidade Fictícia");
await setField("Curso / titulação", "Licenciatura em Matemática");
await setField("Experiência profissional", "Cinco anos de aulas particulares e reforço escolar para o ensino médio.");
await setField("Resumo do currículo", "Planejamento didático, listas comentadas e acompanhamento de aprendizagem.");
await setField("Últimos 4 dígitos", "1234");
await act("aceite dos termos", `(() => { const c = document.querySelector('[data-testid=dossier-form] input[type=checkbox]'); if (!c) return false; c.click(); return c.checked; })()`);
await clickButton("Salvar dados");
await check(await waitFor(`!!document.querySelector('[data-testid=documents-card]')`), "dados salvos liberam o envio de documentos");
const put = apiLog.find((r) => r.method === "PUT" && r.path === "/v1/me/teacher-verification");
await check(!!put && !("status" in put.body) && !("is_published" in put.body) && put.body.terms_version === "teacher-terms-2026-11", "dossiê não envia estado/publicação e usa a versão vigente dos termos");

await chooseFile("identity", "virus.exe", "application/x-msdownload", "MZ");
await check(await waitFor(text("Envie PDF, PNG ou JPEG.")), "tipo não permitido é recusado antes do envio");
await check(uploads.length === 0, "arquivo recusado não chega ao Storage");
await chooseFile("identity", "rg.pdf", "application/pdf", "%PDF-1.7\n%%EOF");
await check(await waitFor(`!!document.querySelector('[data-kind=identity]')?.innerText.includes('Arquivo recebido') && !/verificad/i.test(document.querySelector('[data-kind=identity]').innerText)`), "identidade recebida sem ser marcada como verificada");
await chooseFile("academic_proof", "diploma.pdf", "application/pdf", "%PDF-1.7\n% diploma\n%%EOF");
await check(await waitFor(`!!document.querySelector('[data-kind=academic_proof]')?.innerText.includes('Arquivo recebido')`), "comprovante acadêmico recebido para análise");
await check(uploads.length === 2 && uploads.every((u) => u.sub === T.id && u.path.startsWith(`${T.id}/`)), "uploads só na pasta do próprio usuário, com o token dele");
await axe("credenciamento — documentos");
if (shots) await b.screenshot(join(shots, "credenciamento-documentos.png"));

await clickButton("Enviar para validação");
await check(await waitFor(text("Em validação")), "submissão entra na fila de validação");

state.phase = "pending_external";
state.dossier.status = "pending_external";
await reload();
await check(await waitFor(text("Aguardando análise")), "sem fonte oficial automática, o credenciamento aguarda a análise da equipe");
await check(await waitFor(`!!document.querySelector('[data-requirement="identity.verified"][data-result=unavailable]')`), "evidência de identidade mostra fonte indisponível");
await check(!(await b.evaluate(`/\\d+\\s?%/.test(document.querySelector('[data-testid=credentialing]').innerText)`)), "nenhum percentual fictício de validação");
await check(await b.evaluate(`!document.querySelector('[data-testid=dossier-form]')`), "dossiê bloqueado para edição durante a validação");
await axe("credenciamento — resultado pendente");
if (shots) await b.screenshot(join(shots, "credenciamento-pendente.png"));

await act("motivo da contestação", `(() => { const t = document.querySelector('[data-testid=contest-form] textarea'); if (!t) return false; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, 'Meu diploma é digital e pode ser validado no portal do emissor.'); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await clickButton("Enviar contestação");
await check(await waitFor(`!!document.querySelector('[data-testid=contest-open]')`), "contestação registrada e em análise");

/* Correção pedida na análise humana: motivo exato, documento recusado, edição reaberta. */
state.phase = "changes_requested";
state.dossier.status = "changes_requested";
state.dossier.submitted_at = null;
state.contestation = null;
const keptDocuments = state.documents;
state.documents = state.documents.map((d) => (d.kind === "identity" ? { ...d, status: "rejected", review_reason: "document.identity_unreadable" } : d));
await reload();
await check(await waitFor(text("Correção necessária")), "correção solicitada exibida");
await check(await waitFor(text("Envie uma nova foto ou PDF do documento de identidade")), "professor vê exatamente o que corrigir");
await check(await b.evaluate(`!/revisor|analista|justificativa interna/i.test(document.querySelector('[data-testid=credentialing]').innerText)`), "nenhum dado de revisor ou evidência interna exposto");
await check(await b.evaluate(`!/\bverificad[oa]\b/i.test(document.querySelector('[data-testid=credentialing]').innerText)`), "nada aparece como verificado antes de uma decisão efetiva");
await check(await waitFor(`!!document.querySelector('[data-testid=dossier-form]')`), "edição reaberta para corrigir e reenviar");
await axe("credenciamento — correção solicitada");
if (shots) await b.screenshot(join(shots, "credenciamento-correcao.png"));
state.documents = keptDocuments;

state.phase = "approved";
state.dossier.status = "approved";
state.dossier.submitted_at = NOW;
await reload();
await check(await waitFor(text("Credenciado")), "credenciamento aprovado exibido");
await check(await waitFor(`!!document.querySelector('[data-requirement="identity.verified"][data-result=passed]')`), "aprovação mostra os requisitos comprovados");
for (const [width, dark] of [[1440, false], [390, true], [320, false]]) {
  await b.viewport(width, { dark });
  await reload();
  await check(await b.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), `sem overflow horizontal em ${width}px`);
  if (shots) await b.screenshot(join(shots, `credenciamento-aprovado-${width}-${dark ? "escuro" : "claro"}.png`));
}
await axe("credenciamento — aprovado");

state.phase = "suspended";
state.dossier.status = "suspended";
await reload();
await check(await waitFor(text("Suspenso")), "credenciamento suspenso exibido");
await check(await waitFor(text("não recebe novas reservas")), "suspensão explica o efeito sem expor a análise interna");
await axe("credenciamento — suspenso");

/* ------------- Cadastro do professor: etapa 5 "Verificação de formação" (mesmo fluxo) ------------- */
const stepIs = (id) => `document.querySelector('section[data-step]')?.dataset.step === ${JSON.stringify(id)}`;
const continueStep = () =>
  act("Continuar", `(() => { const x = [...document.querySelectorAll('section[data-step] button')].find((y) => y.textContent.trim() === 'Continuar'); if (!x) return false; x.click(); return true; })()`);
const verificationState = `document.querySelector('[data-testid=academic-verification]')?.dataset.state`;
const docState = (kind) => `document.querySelector('[data-testid=academic-verification] [data-kind=${kind}]')?.dataset.state`;
const docText = (kind) => `(document.querySelector('[data-testid=academic-verification] [data-kind=${kind}]')?.innerText ?? '')`;
async function toStep5() {
  await b.go(base + "/conta/cadastro/professor", 1500);
  await waitFor(stepIs("voce"));
  for (let i = 0; i < 4; i++) await continueStep();
  return waitFor(`${stepIs("documentos")} && !!${verificationState} && !document.querySelector('[data-testid=academic-verification] [aria-busy=true]')`);
}
const chooseBigFile = (kind) =>
  act(`arquivo grande ${kind}`, `(() => {
    const input = document.querySelector('[data-testid="upload-${kind}"]');
    if (!input) return false;
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'grande.pdf', { type: 'application/pdf' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true; })()`);
const registrationCount = () => apiLog.filter((r) => r.method === "POST" && r.path === "/v1/me/teacher-verification/documents").length;
let registrationBase = 0;
const registrations = () => registrationCount() - registrationBase;

Object.assign(state, { dossier: null, documents: [], phase: "none", contestation: null, profile: PROFILE });
uploads.length = 0;
registrationBase = registrationCount();
await b.viewport(1440, { dark: false });
await check(await toStep5(), "cadastro salvo: as quatro primeiras etapas levam à Verificação de formação");
await check(await b.evaluate(`${text("Verificação de formação")} && !${text("Etapa futura")} && !${text("Não envie documentos agora")}`), "etapa 5 ativa (sem o aviso de etapa futura)");
await check(await waitFor(`${verificationState} === 'none' && !!document.querySelector('[data-testid=academic-verification] [data-testid=dossier-form]')`), "sem dossiê: estado \"Não iniciado\" e formulário de dados");
await check(await b.evaluate(`!!document.querySelector('[data-testid=documents-privacy]') && ${text("acesso restrito")} && ${text("Nenhum documento é enviado a serviços de inteligência artificial")}`), "finalidade, acesso restrito e tratamento explicados com o texto da política vigente");
await axe("cadastro — verificação de formação sem documento");
if (shots) await b.screenshot(join(shots, "cadastro-verificacao-sem-documento.png"));

await setField("Data de nascimento", "1990-01-02");
await setField("Instituição de ensino", "Universidade Fictícia");
await setField("Curso / titulação", "Licenciatura em Matemática");
await setField("Experiência profissional", "Oito anos de aulas particulares e reforço escolar para o ensino médio.");
await setField("Resumo do currículo", "Planejamento didático, listas comentadas e acompanhamento de aprendizagem.");
await setField("Últimos 4 dígitos", "4321");
await act("aceite dos termos", `(() => { const c = document.querySelector('[data-testid=dossier-form] input[type=checkbox]'); if (!c) return false; c.click(); return c.checked; })()`);
await clickButton("Salvar dados");
await check(await waitFor(`${docState("identity")} === 'missing' && ${docText("identity")}.includes('Não enviado')`), "documentos liberados: identidade \"Não enviado\"");
await check(await b.evaluate(`${docState("academic_proof")} === 'missing'`), "comprovante acadêmico \"Não enviado\"");

await chooseFile("identity", "virus.exe", "application/x-msdownload", "MZ");
await check(await waitFor(`document.querySelector('[data-testid=upload-error-identity][role=alert]')?.textContent.includes('Envie PDF, PNG ou JPEG.')`), "tipo inválido: erro acessível ao lado do documento (role=alert)");
await chooseBigFile("identity");
await check(await waitFor(`document.querySelector('[data-testid=upload-error-identity]')?.textContent.includes('excede 10 MiB')`), "tamanho acima de 10 MiB recusado antes do envio");
await check(uploads.length === 0 && registrations() === 0, "arquivos inválidos não chegam ao Storage nem à API");

state.storageFail = true;
await chooseFile("identity", "rg.pdf", "application/pdf", "%PDF-1.7\n% rg\n%%EOF");
await check(await waitFor(`document.querySelector('[data-testid=upload-error-identity]')?.textContent.includes('Não foi possível enviar o arquivo')`), "falha no Storage: mensagem clara, nada registrado");
await check(registrations() === 0, "falha no Storage não registra documento");
state.registerFail = true;
await chooseFile("identity", "rg.pdf", "application/pdf", "%PDF-1.7\n% rg\n%%EOF");
await check(await waitFor(`document.querySelector('[data-testid=upload-error-identity]')?.textContent.includes('scripts ou anexos')`), "recusa do servidor (inspeção do conteúdo) exibida ao professor");
await check(await b.evaluate(`${docState("identity")} === 'missing'`), "documento recusado pelo servidor continua \"Não enviado\"");
await axe("cadastro — verificação de formação com erro de envio");

await chooseFile("identity", "rg.pdf", "application/pdf", "%PDF-1.7\n% rg ok\n%%EOF");
await check(await waitFor(`${docText("identity")}.includes('Arquivo recebido (v1)') && !document.querySelector('[data-testid=upload-error-identity]')`), "upload válido: \"Arquivo recebido (v1)\" e erro anterior limpo");
await chooseFile("academic_proof", "diploma.pdf", "application/pdf", "%PDF-1.7\n% diploma\n%%EOF");
await check(await waitFor(`${docText("academic_proof")}.includes('Arquivo recebido (v1)')`), "comprovante acadêmico recebido");
await chooseFile("identity", "rg-novo.pdf", "application/pdf", "%PDF-1.7\n% rg novo\n%%EOF");
await check(await waitFor(`${docText("identity")}.includes('Arquivo recebido (v2)') && !${docText("identity")}.includes('(v1)')`), "reenvio: só a versão nova (v2) aparece como vigente");
await check(await b.evaluate(`(() => { const t = document.querySelector('[data-testid=academic-verification]').innerText; return !/\\bverificad[oa]\\b/i.test(t) && !t.includes('Aceito (v'); })()`), "upload não aparece como verificado nem aceito");
// 4 objetos: o recusado pela inspeção do servidor chegou ao Storage (sem UPDATE/DELETE por desenho), mas não foi registrado.
await check(uploads.length === 4 && registrations() === 4 && uploads.every((u) => u.sub === T.id && u.path.startsWith(`${T.id}/`) && /^[^/]+\/[0-9a-f-]{36}\.pdf$/.test(u.path)), "arquivos só na pasta do próprio professor, com nome aleatório (sem nome original)");
await check(await b.evaluate(`!/teacher-verification\\/|storage\\/v1|token=/.test(document.body.innerHTML)`), "nenhum caminho interno, URL do Storage ou credencial no navegador");
await axe("cadastro — verificação de formação com documentos recebidos");
if (shots) await b.screenshot(join(shots, "cadastro-verificacao-recebidos.png"));

await clickButton("Enviar para validação");
await check(await waitFor(`${verificationState} === 'submitted' && ${text("Em validação")}`), "envio para validação mostra o estado real");
await continueStep();
await check(await waitFor(`${stepIs("revisao")} && ${text("Em validação")}`), "revisão do cadastro mostra o estado do credenciamento");

state.phase = "pending_external";
state.dossier.status = "pending_external";
await check(await toStep5(), "reabrir o cadastro durante a análise");
await check(await waitFor(`${verificationState} === 'pending_external' && ${text("Aguardando análise")}`), "aguardando análise exibido na etapa 5");
await check(await b.evaluate(`!document.querySelector('[data-testid=academic-verification] input[type=file]') && !document.querySelector('[data-testid=academic-verification] [data-testid=dossier-form]')`), "durante a análise não há envio nem edição");
await check(await b.evaluate(`[...document.querySelectorAll('[data-testid=academic-verification] a')].some((a) => a.getAttribute('href') === '/conta/credenciamento')`), "link para resultados e contestação em Minha conta");
await axe("cadastro — verificação de formação aguardando análise");
if (shots) await b.screenshot(join(shots, "cadastro-verificacao-aguardando.png"));

state.phase = "changes_requested";
state.dossier.status = "changes_requested";
state.dossier.submitted_at = null;
state.documents = state.documents.map((d) => (d.kind === "identity" && d.version === 2 ? { ...d, status: "rejected", review_reason: "document.identity_unreadable" } : d));
await check(await toStep5(), "reabrir o cadastro com correção solicitada");
await check(await waitFor(`${verificationState} === 'changes_requested' && ${text("Correção necessária")}`), "correção solicitada exibida na etapa 5");
await check(await waitFor(`${docState("identity")} === 'rejected' && ${docText("identity")}.includes('Envie uma nova foto ou PDF do documento de identidade')`), "professor vê exatamente o que corrigir no documento");
await check(await b.evaluate(`!/revisor|analista|justificativa interna/i.test(document.querySelector('[data-testid=academic-verification]').innerText)`), "sem dados de revisor ou justificativa interna");
await axe("cadastro — verificação de formação com correção solicitada");
if (shots) await b.screenshot(join(shots, "cadastro-verificacao-correcao.png"));
await chooseFile("identity", "rg-legivel.pdf", "application/pdf", "%PDF-1.7\n% rg legivel\n%%EOF");
await check(await waitFor(`${docState("identity")} === 'quarantined' && ${docText("identity")}.includes('Arquivo recebido (v3)') && !${docText("identity")}.includes('Recusado')`), "reenvio após correção: v3 recebida, recusa anterior deixa de valer");

state.phase = "approved";
state.dossier.status = "approved";
state.dossier.submitted_at = NOW;
await check(await toStep5(), "reabrir o cadastro aprovado");
await check(await waitFor(`${verificationState} === 'approved' && ${text("Credenciado")}`), "aprovado exibido somente com a decisão do servidor");
for (const [width, dark] of [[390, true], [320, false]]) {
  await b.viewport(width, { dark });
  await toStep5();
  await check(await b.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), `etapa 5 sem overflow horizontal em ${width}px`);
  if (shots) await b.screenshot(join(shots, `cadastro-verificacao-aprovado-${width}.png`));
}
await axe("cadastro — verificação de formação aprovada");

/* ------------------------------ Resultado ------------------------------ */
const errs = b.errors.filter((e) => !/status of (401|403|404|409|422|503)|ERR_FAILED|supabase\.co|edusearch-ci\.test|googleusercontent/.test(e));
await check(errs.length === 0, `sem erros de console inesperados${errs.length ? " — " + errs.slice(0, 3).join(" | ") : ""}`);
await b.close();
if (failures.length) {
  console.log(`\n${failures.length} falha(s):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nCredenciamento: todas as verificações passaram.");
