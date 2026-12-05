#!/usr/bin/env node
/**
 * Jornada comportamental do Admin. GIS, Supabase e FastAPI são falsos somente
 * neste processo de Chrome; o build nunca contém esses mocks.
 *
 * Uso: node tests/admin.e2e.mjs http://localhost:5195 ./screens
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, sleep } from "../../web/scripts/lib/cdp.mjs";

const base = (process.argv[2] ?? "http://localhost:5195").replace(/\/$/, "");
const shots = process.argv[3];
if (shots) mkdirSync(shots, { recursive: true });

const b = await launch();
const failures = [];
const check = async (value, description) => {
  if (value) console.log(`  ✓ ${description}`);
  else {
    failures.push(description);
    console.log(`  ✗ ${description}`);
  }
};
const waitFor = async (expression, timeout = 6000) => {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try { if (await b.evaluate(expression)) return true; } catch {}
    await sleep(100);
  }
  return false;
};
const click = (selector) => b.evaluate(`document.querySelector(${JSON.stringify(selector)})?.click() ?? false`);
const auditAccessibility = async (label) => {
  await b.evaluate(readFileSync(new URL("../../web/node_modules/axe-core/axe.min.js", import.meta.url), "utf8"));
  const report = await b.evaluate(`(async () => {
    const result = await axe.run(document, {runOnly: {type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});
    return {
      userAgent: navigator.userAgent, theme: document.documentElement.dataset.theme,
      width: innerWidth, height: innerHeight,
      dialogPanels:[...document.querySelectorAll('dialog[open]>div')].map(p=>{const s=getComputedStyle(p);return {opacity:s.opacity,color:s.color,background:s.backgroundColor,animation:s.animationName};}),
      contrastPasses:result.passes.filter(v=>v.id==='color-contrast').flatMap(v=>v.nodes.map(n=>({target:n.target,checks:[...n.any,...n.all,...n.none].filter(c=>c.id==='color-contrast').map(c=>c.data)}))),
      violations: result.violations.map(v => ({id:v.id,impact:v.impact,description:v.description,helpUrl:v.helpUrl,
        nodes:v.nodes.map(n => {
          let element; try { element=document.querySelector(n.target[0]); } catch {}
          const style=element ? getComputedStyle(element) : null;
          const ancestors=[]; for(let e=element;e && ancestors.length<8;e=e.parentElement){const s=getComputedStyle(e);ancestors.push({tag:e.tagName,className:e.className,color:s.color,background:s.backgroundColor,opacity:s.opacity,animation:s.animationName});}
          return {target:n.target,html:n.html,failureSummary:n.failureSummary,
            checks:[...n.any,...n.all,...n.none].map(c=>({id:c.id,data:c.data,message:c.message})),
            computed:style ? {color:style.color,background:style.backgroundColor,fontSize:style.fontSize,fontWeight:style.fontWeight,opacity:style.opacity} : null,ancestors};
        })}))
    };
  })()`);
  if (report.violations.length) console.log(`AXE_DIAGNOSTIC ${label} ${JSON.stringify(report)}`);
  if (shots) writeFileSync(join(shots, `axe-${label.replace(/[^a-z0-9]+/gi, "-")}.json`), JSON.stringify(report, null, 2));
  await check(report.violations.length === 0, `axe ${label}: ${report.violations.map(v=>v.id).join(', ') || 'sem violações'}`);
};
// Mesma troca do produto (applyTheme em @edusearch/ui): o botão de tema fica inerte atrás do modal.
const setTheme = (theme) => b.evaluate(`(() => { const r = document.documentElement; r.setAttribute('data-theme-switching', ''); r.dataset.theme = ${JSON.stringify(theme)}; void r.offsetWidth; r.removeAttribute('data-theme-switching'); })()`);
// Causa raiz da instabilidade: transições de cor (150 ms) interpolando entre os temas durante o axe.
const colorTransitions = () => b.evaluate("document.getAnimations().filter(a => a instanceof CSSTransition && a.playState === 'running' && /color/.test(a.transitionProperty)).map(a => a.transitionProperty + ' ' + (a.effect?.target?.textContent || '').trim().slice(0, 30))");
const auditDialogStates = async (label) => {
  const previous = await b.evaluate("document.documentElement.dataset.theme");
  for (const theme of ["light", "dark"]) {
    await setTheme(theme);
    const running = await colorTransitions();
    await check(running.length === 0, `sem cores interpolando após trocar o tema: ${label} ${theme}${running.length ? " " + JSON.stringify(running) : ""}`);
    const panels = await b.evaluate(`(() => {
      return [...document.querySelectorAll('dialog[open]>div')].map(panel=>{
        panel.style.animation='none'; panel.getBoundingClientRect(); panel.style.removeProperty('animation');
        const animations=panel.getAnimations().filter(a=>a.effect?.target===panel);
        const frames=animations.flatMap(a=>a.effect.getKeyframes()).map(f=>f.opacity).filter(v=>v!==undefined);
        animations.forEach(a=>{a.pause();a.currentTime=Number(a.effect.getTiming().duration)*0.25;});
        return {opacity:getComputedStyle(panel).opacity,frames};
      });
    })()`);
    await check(panels.length>0 && panels.every(p=>p.opacity==="1" && p.frames.every(o=>Number(o)===1)), `diálogo opaco durante animação: ${label} ${theme}`);
    await auditAccessibility(`${label} ${theme} frame25`);
    await b.evaluate("document.querySelectorAll('dialog[open]>div').forEach(p=>p.getAnimations().filter(a=>a.effect?.target===p).forEach(a=>a.finish()))");
  }
  await setTheme(previous);
};
const setJustification = (value) => b.evaluate(`(() => { const area = document.querySelector('textarea'); if (!area) return false; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, ${JSON.stringify(value)}); area.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);

const MOCK = `(() => {
  const encode = (value) => btoa(JSON.stringify(value)).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
  const token = () => encode({alg:"RS256",typ:"JWT"}) + "." + encode({sub:"admin-e2e",aud:"authenticated",exp:Math.floor(Date.now()/1000)+3600}) + ".test";
  const user = { id:"11111111-1111-4111-8111-111111111111", aud:"authenticated", role:"authenticated", email:"admin@example.test", email_confirmed_at:"2026-01-01T00:00:00Z", app_metadata:{provider:"google"}, user_metadata:{full_name:"Admin de teste"} };
  const session = () => ({access_token:token(),refresh_token:"refresh-test",token_type:"bearer",expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user});
  const documentNumber = Number(sessionStorage.getItem("admin-e2e-document") || "0") + 1;
  sessionStorage.setItem("admin-e2e-document", String(documentNumber));
  const state = window.__adminE2E = { documentNumber, authorized:true, api401:false, api403:false, network:false, badNonce:false, posts:0, page:0, cred:{status:"pending_external",reviews:[]}, teacher:{id:"22222222-2222-4222-8222-222222222222",display_name:"Professora E2E",account_status:"active",verification_status:"pending",credential_status:"approved",can_approve:true,is_published:false,price_cents:9000} };
  let gisConfig;
  window.google = {accounts:{id:{
    initialize(config){ gisConfig=config; state.initialize=(state.initialize||0)+1; },
    renderButton(node){ const button=document.createElement("button"); button.type="button"; button.textContent="Continuar com o Google"; button.dataset.e2eGoogle=""; button.onclick=()=>{ const claim={iss:"https://accounts.google.com",aud:gisConfig.client_id,exp:Math.floor(Date.now()/1000)+3600,nonce:state.badNonce?"invalid":"valid"}; gisConfig.callback({credential:encode({alg:"RS256"})+"."+encode(claim)+".test"}); }; node.replaceChildren(button); },
    disableAutoSelect(){ state.autoSelectDisabled=true; }, cancel(){}
  }}};
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init={}) => {
    const url = String(input);
    if (state.network && url.includes("api.admin-e2e.test")) throw new TypeError("network down");
    if (url.includes("supabase-admin-e2e.test/auth/v1/token")) {
      if (state.badNonce) return new Response(JSON.stringify({error:"invalid_nonce"}),{status:400,headers:{"Content-Type":"application/json"}});
      return new Response(JSON.stringify(session()),{status:200,headers:{"Content-Type":"application/json"}});
    }
    if (url.includes("supabase-admin-e2e.test/auth/v1/logout")) return new Response(null,{status:204});
    if (url.includes("api.admin-e2e.test/v1/admin/") && state.api401) return new Response("",{status:401});
    if (url.includes("api.admin-e2e.test/v1/admin/me")) {
      if (!state.authorized) return new Response("",{status:403});
      return Response.json({id:user.id,role:"operations_admin"});
    }
    // Catálogo Acadêmico (módulo administrativo).
    if (url.includes("api.admin-e2e.test/v1/admin/catalog-stats")) return Response.json({categories:21,categories_active:21,subjects:296,subjects_active:295,subjects_draft:1,specialties:419,specialties_active:419,aliases:70,requests_pending:1,requests_resolved_30d:0,teachers_with_catalog:12,version:9});
    if (url.includes("api.admin-e2e.test/v1/admin/catalog/")) {
      const method = init.method || "GET";
      if (method !== "GET") {
        state.catalogPosts = [...(state.catalogPosts || []), { method, url: url.split("/v1/admin/catalog/")[1], body: init.body ? JSON.parse(init.body) : null }];
        if (method === "POST" && url.endsWith("/catalog/subjects") && JSON.parse(init.body).name === "Matemática") return Response.json({detail:"dup",code:"catalog_duplicate"},{status:409});
        return Response.json({ id: "x", status: "approved" }, { status: method === "POST" && !url.includes("/resolve") ? 201 : 200 });
      }
      const kind = url.split("/v1/admin/catalog/")[1].split("?")[0];
      const rows = {
        categories: [{id:"c1",slug:"idiomas",name:"Idiomas",subjects:22,sort_order:70,status:"published",is_active:true}],
        subjects: [{id:"s1",slug:"ingles",name:"Inglês",category:"Idiomas",category_id:"c1",teachers:5,lessons:12,sort_order:10,status:"published",is_active:true},{id:"s2",slug:"hindi",name:"Hindi",category:"Idiomas",category_id:"c1",teachers:0,lessons:0,sort_order:190,status:"draft",is_active:false}],
        specialties: [{id:"p1",slug:"toefl",name:"TOEFL",subject:"ingles",subject_name:"Inglês",teachers:3,sort_order:30,status:"published",is_active:true}],
        aliases: [{id:"a1",alias:"Cálculo I",subject:"calculo-diferencial-e-integral",subject_name:"Cálculo Diferencial e Integral",is_active:true}],
        levels: [{id:"l1",code:"tecnico",name:"Ensino técnico",sort_order:30,is_active:true}],
        goals: [{id:"g1",slug:"reforco-escolar",name:"Reforço escolar",sort_order:10,is_active:true}],
        requests: [{id:"r1",name:"Libras avançada",note:"Para intérpretes",status:"pending",category_id:"c1",category:"Idiomas",requester:"Professora E2E",created_at:"2026-11-30T12:00:00Z"}],
      }[kind] || [];
      return Response.json({ items: rows, total: rows.length, limit: 25, offset: 0 });
    }
    if (url.includes("api.admin-e2e.test/v1/admin/trust/queue")) return Response.json({total:1,items:[{teacher_id:state.teacher.id,teacher_name:"Professora E2E",status:state.cred.status,qualification_kind:"graduated",submitted_at:"2026-12-04T10:00:00Z",updated_at:"2026-12-04T10:05:00Z",review_reason:"identity.trusted_source_unavailable",human_reviews:state.cred.reviews.length,open_contestation:false}]});
    if (url.includes("api.admin-e2e.test/v1/admin/trust/documents/") && url.endsWith("/signed-url")) { state.signed=(state.signed||0)+1; return Response.json({url:"https://storage.admin-e2e.test/object/sign/teacher-verification/x?token=t",expires_in:60,content_type:"application/pdf",kind:"identity",version:1}); }
    if (url.includes("api.admin-e2e.test/v1/admin/trust/teachers/") && url.endsWith("/review")) {
      const done = new Set(state.cred.reviews.filter(r=>r.result==="passed").map(r=>r.requirement));
      const auto = ["registration.terms_current","registration.profile_complete","registration.adult","document.identity_valid","document.academic_valid"];
      const items = [...auto.map((r,i)=>({requirement:r,human_reviewable:false,document_kind:null,automated_evidence_id:i+1,human_review_id:null,last_human_result:null,last_human_review_current:false,satisfied:true})),
        ...[["identity.verified","identity"],["academic.issuer_verified","academic_proof"]].map(([r,k])=>({requirement:r,human_reviewable:true,document_kind:k,automated_evidence_id:null,human_review_id:done.has(r)?"h-"+r:null,last_human_result:done.has(r)?"passed":null,last_human_review_current:done.has(r),satisfied:done.has(r)}))];
      const open = ["pending_external","under_review"].includes(state.cred.status);
      return Response.json({teacher_id:state.teacher.id,teacher_name:"Professora E2E",account_status:"active",credential_status:state.cred.status,
        profile:{headline:null,bio:"Professora fictícia de matemática para testes.",academic_background:"Licenciatura em Matemática",experience:"3-5",modality:"online",price_cents:8000,lesson_durations_minutes:[60],verification_status:"pending",is_published:false,subjects:["Matemática"]},
        documents_current:[{id:"doc-identity",kind:"identity",version:1,status:"quarantined",inspection_status:"passed",content_type:"application/pdf",size_bytes:1024,uploaded_at:"2026-12-04T09:00:00Z",review_reason:null},{id:"doc-academic",kind:"academic_proof",version:1,status:"quarantined",inspection_status:"passed",content_type:"application/pdf",size_bytes:2048,uploaded_at:"2026-12-04T09:01:00Z",review_reason:null}],
        requirements:{complete:items.every(i=>i.satisfied),job_id:"job-1",rules_version:"trust-rules-2026.11-v1",items},
        human_rules:[{requirement:"academic.issuer_verified",document_kind:"academic_proof",allowed_methods:["official_public_registry","institution_confirmation","digital_certificate"],required_checks:["holder_matches_identity","institution_recognized","qualification_matches_declaration","source_confirms_record"]},{requirement:"identity.verified",document_kind:"identity",allowed_methods:["document_examination","official_public_registry","digital_certificate"],required_checks:["name_matches_profile","document_authentic_features","document_valid","no_tampering_signs"]}],
        human_reviews:state.cred.reviews.map((r,i)=>({id:"h"+i,requirement:r.requirement,method:r.method,document_id:r.document_id,document_version:1,result:r.result,checks:r.checks,reference:r.reference,justification:r.justification,reviewer_name:"Admin de teste",recorded_at:"2026-12-05T10:00:00Z"})),
        history:[{action:"teacher.verification_submitted",from_status:"draft",to_status:"submitted",detail:null,actor_kind:"teacher",occurred_at:"2026-12-04T10:00:00Z"},{action:"trust.decision_recorded",from_status:"submitted",to_status:"pending_external",detail:"pending_external:identity.trusted_source_unavailable",actor_kind:"service",occurred_at:"2026-12-04T10:05:00Z"}],
        can_review:open,can_decide:open,can_revoke:state.cred.status==="approved",permissions:{verify:true,approve:true,reject:true,suspend:true},require_distinct_approver:false});
    }
    if (url.includes("api.admin-e2e.test/v1/admin/trust/teachers/") && url.endsWith("/evidence") && init.method==="POST") {
      const body=JSON.parse(init.body); state.cred.reviews=[...state.cred.reviews,body]; state.cred.status="under_review";
      return Response.json({id:"h"+state.cred.reviews.length,status:"under_review"});
    }
    if (url.includes("api.admin-e2e.test/v1/admin/trust/teachers/") && ["approve","request-changes","reject","revoke"].includes(url.split("/").pop()) && init.method==="POST") {
      const action=url.split("/").pop(); state.decisionPosts=[...(state.decisionPosts||[]),{action,body:JSON.parse(init.body)}];
      await new Promise(resolve=>setTimeout(resolve,400));
      state.cred.status={approve:"approved","request-changes":"changes_requested",reject:"rejected",revoke:"suspended"}[action];
      return Response.json({status:state.cred.status,decision_id:"dec-1"});
    }
    if (url.includes("api.admin-e2e.test/v1/admin/trust/contestations/") && init.method==="POST") {
      state.trustPosts=[...(state.trustPosts||[]),JSON.parse(init.body)];
      return Response.json({status:"submitted",resolution:"reprocess"});
    }
    if (url.includes("api.admin-e2e.test/v1/admin/trust/teachers/")) return Response.json({teacher_id:state.teacher.id,teacher_name:"Professora E2E",status:"under_review",qualification:"Licenciatura",institution:"Universidade",documents:[{kind:"identity",version:1,status:"quarantined",inspection_status:"passed",detected_content_type:"application/pdf",signature_present:false,sha256_prefix:"abcdef012345"}],jobs:[{id:"j1",status:"completed",evidence:[{requirement:"identity.verified",mandatory:true,result:"unavailable",source:"external_registry",reason_code:"identity.trusted_source_unavailable",observed_at:"2026-11-26T00:00:00Z"}]}],decisions:[{decision:"pending_external",actor_kind:"service",justification:null,decided_at:"2026-11-26T00:00:00Z"}],contestations:[]});
    if (url.includes("api.admin-e2e.test/v1/admin/lessons/") && url.endsWith("/resolve") && init.method==="POST") {
      state.lessonPosts=[...(state.lessonPosts||[]),JSON.parse(init.body)];
      return Response.json({lesson_id:"l1",resolution:"refund_due"});
    }
    if (url.includes("api.admin-e2e.test/v1/admin/lessons/") && url.endsWith("/case")) return Response.json({lesson_id:"l1",delivery_status:"not_held",outcome_reason:"teacher_no_show",subject:"Matemática",teacher_name:"Professora E2E",student_name:"Aluno E2E",teacher_checked_in_at:null,student_checked_in_at:"2026-11-27T14:02:00Z",teacher_reported_at:null,student_confirmed_at:null,payment:{status:"paid",amount_cents:8000,teacher_share_cents:6800,environment:"sandbox"},earning:{state:"blocked",custody:"teacher_subaccount",amount_cents:6800},ledger:[{from_state:null,to_state:"pending_completion",amount_cents:6800,actor:"gateway",reason:"payment_paid",created_at:"2026-11-27T10:00:00Z"},{from_state:"pending_completion",to_state:"blocked",amount_cents:6800,actor:"service",reason:"delivery_not_held",created_at:"2026-11-27T14:20:00Z"}],disputes:[{id:"d1",status:"open",reason:"teacher_absent",opened_by_role:"student",description:"O professor não entrou na chamada.",counter_statement:null,resolution:null,resolution_justification:null,created_at:"2026-11-27T14:20:00Z",resolved_at:null}],refund_requests:[],events:[{event:"attendance.checked_in",actor_kind:"student",detail:{},created_at:"2026-11-27T14:02:00Z"},{event:"dispute.opened",actor_kind:"student",detail:{},created_at:"2026-11-27T14:20:00Z"}]});
    if (url.includes("api.admin-e2e.test/v1/admin/lessons/protection")) return Response.json({counts:{scheduled:4,in_progress:0,awaiting_confirmation:2,completed:9,not_held:1,disputed:1,cancelled:1},open_disputes:2,needs_review:1,amounts:{pending_completion_cents:40800,blocked_cents:13600,eligible_cents:61200,refunded_cents:0,platform_exposure_cents:54400},cases:[{lesson_id:"l1",delivery_status:"not_held",outcome_reason:"teacher_no_show",starts_at:"2026-11-27T14:00:00Z",ends_at:"2026-11-27T15:00:00Z",contest_deadline:"2026-11-29T15:00:00Z",teacher_name:"Professora E2E",student_name:"Aluno E2E",subject:"Matemática",amount_cents:6800,earning_state:"blocked",teacher_checked_in:false,student_checked_in:true,teacher_reported:false,dispute_reason:"teacher_absent",dispute_opened_by:"student"}]});
    if (url.includes("api.admin-e2e.test/v1/admin/trust")) return Response.json({counts:{processing:1,failed_jobs:1,pending_external:3,under_review:1,auto_approved:0,pending_documents:4,open_contestations:1,legacy_unpublished:0},jobs:[{id:"j2",teacher_id:state.teacher.id,teacher_name:"Professora E2E",status:"failed",attempts:10,error_code:"processing_error",created_at:"2026-11-26T00:00:00Z"}],decisions:[{id:"d1",teacher_id:state.teacher.id,teacher_name:"Professora E2E",decision:"pending_external",reasons:["identity.trusted_source_unavailable"],actor_kind:"service",rules_version:"trust-rules-2026.11-v1",decided_at:"2026-11-26T00:00:00Z"}],contestations:[{id:"c1",teacher_id:state.teacher.id,teacher_name:"Professora E2E",status:"open",reason:"Meu diploma pode ser validado no portal do emissor.",resolution:null,created_at:"2026-11-26T00:00:00Z"}],validator_failures:[{validator:"identity_validator",requirement:"identity.verified",result:"unavailable",reason_code:"identity.trusted_source_unavailable",occurrences:3}]});
    if (url.includes("api.admin-e2e.test/v1/admin/teachers/") && (init.method||"GET")==="POST") {
      state.posts++;
      state.lastTeacherPayload=JSON.parse(init.body);
      if(state.holdTeacher) await new Promise(resolve=>{state.releaseTeacher=resolve;});
      if(state.blockApproval) return Response.json({code:"trust_credential_required"},{status:422});
      if (state.api403) return new Response("",{status:403});
      const action=url.split("/").at(-1);
      if(action==="approve"){state.teacher.verification_status="approved";state.teacher.is_published=true;}
      if(action==="reject"){state.teacher.verification_status="rejected";state.teacher.is_published=false;}
      if(action==="suspend") state.teacher.account_status="suspended";
      if(action==="reactivate") state.teacher.account_status="active";
      return Response.json(state.teacher);
    }
    if (url.includes("api.admin-e2e.test/v1/admin/teachers")) return Response.json({items:[state.teacher],limit:25,offset:state.page*25});
    if (url.includes("api.admin-e2e.test/v1/admin/dashboard")) {const environment=new URL(url).searchParams.get("environment") || "production"; const amount=environment==="sandbox"?900000:9000;return Response.json({students:2,teachers:1,teachers_approved:0,teachers_pending:1,lessons_scheduled:1,lessons_cancelled:0,financial_environment:environment,finance_available:true,finance:{payments_paid:1,payments_pending:0,transacted_volume_cents:amount,platform_commission_cents:amount*0.15,gateway_fees_cents:100,refunds_cents:0,refunded_commission_cents:0,net_revenue_cents:amount*0.15-100,fees_unknown_count:0,disputed_count:0}});}
    if (url.includes("api.admin-e2e.test/v1/admin/")) return Response.json({items:[],limit:25,offset:state.page*25});
    return originalFetch(input,init);
  };
})();`;

await b.send("Page.addScriptToEvaluateOnNewDocument", { source: MOCK });
await b.go(base);
await check(await waitFor("!!document.querySelector('[data-e2e-google]')"), "tela de login e GIS simulado disponíveis");
await click("[data-e2e-google]");
await check(await waitFor("!!document.querySelector('aside nav[aria-label]')"), "login autorizado valida /v1/admin/me");
await check(await b.evaluate("window.__adminE2E.initialize === 1"), "GIS inicializado uma única vez");

const documentNumber = () => b.evaluate("Number(sessionStorage.getItem('admin-e2e-document') || 0)");
const waitForNewDocument = (previous) => waitFor(`Number(sessionStorage.getItem('admin-e2e-document') || 0) > ${previous} && !!document.querySelector('[data-e2e-google]')`);
const logOutDocument = await documentNumber();
await b.evaluate("[...document.querySelectorAll('button')].find((b)=>b.textContent==='Sair')?.click()");
await check(await waitForNewDocument(logOutDocument), "logout remove a sessão e reinicia a jornada administrativa");
await click("[data-e2e-google]");
await check(await waitFor("!!document.querySelector('aside nav[aria-label]')"), "novo login após logout valida o servidor");

for (const path of ["/students", "/teachers", "/credentialing", "/trust", "/catalog", "/protection", "/lessons", "/payments", "/payout-accounts", "/notifications", "/audit", "/administrators"]) {
  await b.go(base + path);
  await check(await waitFor("!document.querySelector('[role=status]')"), `navegação administrativa ${path}`);
}

// Menu lateral: "Credenciamento" no grupo "Confiança e segurança", antes de "Trust Engine", e navega pelo clique.
const navGroup = `[...document.querySelectorAll('#admin-navigation .nav-group')].find(g => g.querySelector('p')?.textContent === 'Confiança e segurança')`;
const navLabels = `[...(${navGroup})?.querySelectorAll('a') ?? []].map(a => a.getAttribute('aria-label'))`;
const menuButton = (label) => b.evaluate(`(() => { const x = [...document.querySelectorAll('aside button')].find(y => y.textContent === ${JSON.stringify(label)}); if (!x) return false; x.click(); return true; })()`);
const clickNav = (href) =>
  b.evaluate(`(() => { const a = document.querySelector('#admin-navigation a[href="${href}"]'); if (!a) return false; const r = a.getBoundingClientRect(); if (!r.width || !r.height) return false; a.click(); return true; })()`);
const onCredentialing = "location.pathname === '/credentialing' && document.querySelector('#admin-navigation a[href=\"/credentialing\"]')?.getAttribute('aria-current') === 'page' && document.querySelector('.admin-header [aria-current=page]')?.textContent === 'Credenciamento'";
async function checkCredentialingNav(context, width, { dark = false, open = false } = {}) {
  await b.viewport(width, { dark });
  await b.go(base + "/teachers");
  await waitFor("!document.querySelector('[role=status]') && !!document.querySelector('#admin-navigation')");
  if (open) await check(await menuButton("Abrir menu"), `menu ${context}: botão "Abrir menu" mostra a navegação`);
  await check(await b.evaluate(`JSON.stringify(${navLabels}) === JSON.stringify(['Credenciamento','Trust Engine','Proteção de Aula'])`), `menu ${context}: Credenciamento em Confiança e segurança, antes de Trust Engine`);
  await check((await clickNav("/credentialing")) && (await waitFor(onCredentialing)), `menu ${context}: clique navega para /credentialing e marca o item atual`);
}
await checkCredentialingNav("expandido (1440 px)", 1440);
await check(await menuButton("Recolher menu"), "menu desktop pode ser recolhido");
await check(await waitFor("document.querySelector('.shell')?.classList.contains('shell-collapsed') && document.querySelector('#admin-navigation a[href=\"/credentialing\"]')?.getAttribute('title') === 'Credenciamento'"), "menu recolhido: item mantém nome acessível e dica");
await check((await clickNav("/trust")) && (await waitFor("location.pathname === '/trust'")) && (await clickNav("/credentialing")) && (await waitFor(onCredentialing)), "menu recolhido: Credenciamento navega para /credentialing");
await checkCredentialingNav("mobile (390 px)", 390, { dark: true, open: true });
await check(await b.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), "menu mobile sem rolagem horizontal");
await b.viewport(1440, { dark: false });

await b.go(base + "/teachers");
await check(await waitFor("!![...document.querySelectorAll('button')].find((b)=>b.textContent==='Aprovar')"), "professor pendente expõe aprovação");

await b.evaluate("window.__adminE2E.teacher.credential_status='draft';window.__adminE2E.teacher.can_approve=false;[...document.querySelectorAll('button')].find(b=>b.textContent==='Atualizar')?.click()");
await check(await waitFor("!document.querySelector('[role=status]') && document.body.textContent.includes('Rascunho') && ![...document.querySelectorAll('button')].some(b=>b.textContent==='Aprovar')"), "rascunho Trust não oferece aprovação e orienta credenciamento");
await b.evaluate("window.__adminE2E.teacher.credential_status='approved';window.__adminE2E.teacher.can_approve=true;window.__adminE2E.blockApproval=true;[...document.querySelectorAll('button')].find(b=>b.textContent==='Atualizar')?.click()");
await waitFor("[...document.querySelectorAll('button')].some(b=>b.textContent==='Aprovar')");
await b.evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Aprovar')?.click()");
await setJustification("Credenciamento alterado no servidor");
await b.evaluate("[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='Confirmar')?.click()");
await check(await waitFor("document.querySelector('dialog[open] [role=alert]')?.textContent.includes('Central de credenciamento')"), "422 por evidência ausente permanece visível no diálogo");
await auditDialogStates("confirmação administrativa erro 422");
await check(await b.evaluate("window.__adminE2E.teacher.verification_status==='pending' && window.__adminE2E.lastTeacherPayload.justification==='Credenciamento alterado no servidor'"), "recusa preserva o professor e o payload corresponde ao FastAPI");
await b.evaluate("window.__adminE2E.blockApproval=false;window.__adminE2E.posts=0;[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='Cancelar')?.click()");

await b.evaluate("[...document.querySelectorAll('button')].find((b)=>b.textContent==='Aprovar')?.click()");
await check(await waitFor("!!document.querySelector(':is(dialog[open],[role=dialog])')"), "confirmação de ação administrativa");
await auditDialogStates("confirmação administrativa vazia");
await setJustification("Documentos verificados");
await b.evaluate("window.__adminE2E.holdTeacher=true");
await b.evaluate("(() => {const button=[...document.querySelectorAll(':is(dialog[open],[role=dialog]) button')].find(b=>b.textContent==='Confirmar');button?.click();button?.click();})()");
await check(await waitFor("document.querySelector('dialog[open]')?.textContent.includes('Enviando')"), "envio administrativo bloqueia nova submissão");
await auditDialogStates("confirmação administrativa enviando");
await b.evaluate("window.__adminE2E.holdTeacher=false;window.__adminE2E.releaseTeacher?.()");
await check(await waitFor("!document.querySelector(':is(dialog[open],[role=dialog])') && window.__adminE2E.posts===1"), "aprovação atualiza a listagem sem reenvio");

// Exercita as outras transições reais com o mesmo endpoint; cada caso começa no estado aplicável.
for (const [state, label] of [["pending", "Rejeitar"], ["approved", "Suspender"], ["suspended", "Reativar"]]) {
  await b.evaluate(`window.__adminE2E.teacher.account_status=${JSON.stringify(state === "suspended" ? "suspended" : "active")};window.__adminE2E.teacher.verification_status=${JSON.stringify(state)};history.pushState({},'', '/students');window.dispatchEvent(new PopStateEvent('popstate'));setTimeout(()=>{history.pushState({},'', '/teachers');window.dispatchEvent(new PopStateEvent('popstate'))}, 50)`);
  await waitFor(`!![...document.querySelectorAll('button')].find((b)=>b.textContent===${JSON.stringify(label)})`);
  await b.evaluate(`([...document.querySelectorAll('button')].find((b)=>b.textContent===${JSON.stringify(label)}))?.click()`);
  await waitFor("!!document.querySelector(':is(dialog[open],[role=dialog])')");
  await setJustification("Operação autorizada");
  await b.evaluate("[...document.querySelectorAll(':is(dialog[open],[role=dialog]) button')].find((b)=>b.textContent==='Confirmar')?.click()");
  await check(await waitFor("!document.querySelector(':is(dialog[open],[role=dialog])')"), `${label.toLowerCase()} envia uma mutação única`);
}

await b.evaluate("window.__adminE2E.api403=true;window.__adminE2E.teacher.verification_status='pending';window.__adminE2E.teacher.account_status='active';window.dispatchEvent(new PopStateEvent('popstate'))");
await b.evaluate("history.pushState({},'', '/students');window.dispatchEvent(new PopStateEvent('popstate'));setTimeout(()=>{history.pushState({},'', '/teachers');window.dispatchEvent(new PopStateEvent('popstate'))}, 50)");
await waitFor("!![...document.querySelectorAll('button')].find((b)=>b.textContent==='Aprovar')");
await b.evaluate("[...document.querySelectorAll('button')].find((b)=>b.textContent==='Aprovar')?.click()");
await setJustification("Sem permissão");
await b.evaluate("[...document.querySelectorAll(':is(dialog[open],[role=dialog]) button')].find((b)=>b.textContent==='Confirmar')?.click()");
await check(await waitFor("document.body.textContent.includes('não possui permissão')"), "HTTP 403 fica restrito à operação");

await b.evaluate("window.__adminE2E.api403=false;window.__adminE2E.network=true;history.replaceState({},'', '/payments');window.dispatchEvent(new PopStateEvent('popstate'))");
await check(await waitFor("document.querySelector('[role=alert]')?.textContent.includes('network down') || document.querySelector('[role=alert]')?.textContent.includes('Não foi possível')"), "falha de rede apresenta estado de erro");
await b.evaluate("window.__adminE2E.network=false;window.__adminE2E.api401=true;[...document.querySelectorAll('a')].find((a)=>a.getAttribute('href')==='/students')?.click()");
await check(await waitFor("document.querySelector('.gate h1')?.textContent.includes('Acesso administrativo')"), "HTTP 401 encerra a sessão administrativa");

const rejectedDocument = await documentNumber();
await b.evaluate("window.__adminE2E.api401=false;window.__adminE2E.badNonce=true");
await click("[data-e2e-google]");
await check(await waitForNewDocument(rejectedDocument), "nonce inválido reinicia o documento antes de nova tentativa");
await check(await b.evaluate("!document.querySelector('aside') && !!document.querySelector('[data-e2e-google]')"), "nonce inválido não cria sessão");
await b.evaluate("window.__adminE2E.badNonce=false;window.__adminE2E.authorized=false");
await click("[data-e2e-google]");
await check(await waitFor("document.body.textContent.includes('Acesso restrito') && !document.querySelector('aside')"), "conta sem RBAC recebe acesso restrito");

await b.go(base + "/trust");
await check(await waitFor("!!document.querySelector('[data-testid=trust-monitor]')"), "Trust Engine: monitoramento carregado");
await check(await b.evaluate("document.querySelector('[data-testid=trust-monitor]').textContent.includes('Aguardando fonte oficial')"), "Trust Engine: contadores exibidos");
await check(await b.evaluate("![...document.querySelectorAll('[data-testid=trust-monitor] button')].some(x => /aprovar/i.test(x.textContent) && !/não aprovar/i.test(x.textContent))"), "Trust Engine: nenhuma ação humana de aprovação");
await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === 'Evidências')?.click()");
await check(await waitFor("document.querySelector('dialog[open]')?.textContent.includes('identity.trusted_source_unavailable')"), "Trust Engine: evidências do dossiê sem conteúdo de documento");
await auditDialogStates("dossiê Trust");
if (shots) await b.screenshot(join(shots, "admin-trust-dossier.png"));
await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === 'Fechar')?.click()");
await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === 'Reprocessar')?.click()");
await setJustification("Reprocessar após integração");
await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === 'Confirmar')?.click()");
await check(await waitFor("window.__adminE2E.trustPosts?.[0]?.resolution === 'reprocess'"), "Trust Engine: contestação resolvida com justificativa");


/* Central de credenciamento (Trust V2): evidência humana fundamentada e decisão auditada */
const setField = (selector, value) => b.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`);
const checkAll = () => b.evaluate("[...document.querySelectorAll('.evidence-form fieldset:last-of-type input[type=checkbox]')].forEach(x => { if (!x.checked) x.click(); })");
await b.go(base + "/credentialing");
await check(await waitFor("document.querySelector('[data-testid=credentialing-center] tbody')?.textContent.includes('Professora E2E')"), "Credenciamento: fila carregada com filtro padrão");
await auditAccessibility("Credenciamento fila");
// Botão real de tema: a troca é instantânea e o contraste vale já no primeiro quadro.
for (let i = 0; i < 2; i++) {
  const before = await b.evaluate("document.documentElement.dataset.theme");
  await b.evaluate("[...document.querySelectorAll('.header-tools button')].find(x => /^Tema (claro|escuro)$/.test(x.textContent))?.click()");
  await waitFor(`document.documentElement.dataset.theme !== ${JSON.stringify(before)}`);
  const running = await colorTransitions();
  await check(running.length === 0, `Tema: troca pelo botão sem cores interpolando (${before} → outro)${running.length ? " " + JSON.stringify(running) : ""}`);
  await auditAccessibility(`troca de tema pelo botão a partir de ${before}`);
}
await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === 'Abrir dossiê')?.click()");
await check(await waitFor("!!document.querySelector('[data-testid=credential-dossier] [data-testid=requirements]')"), "Credenciamento: dossiê com requisitos da política");
await check(await b.evaluate("[...document.querySelectorAll('[data-testid=decision-bar] button')].find(x => x.textContent === 'Aprovar credenciamento')?.disabled === true"), "Credenciamento: aprovação bloqueada sem evidência humana");
await check(await b.evaluate("!document.querySelector('[data-testid=credential-dossier]').textContent.includes('storage_path') && !document.querySelector('[data-testid=credential-dossier] a[href*=storage]')"), "Credenciamento: nenhum link de documento antes do pedido auditado");
await b.evaluate("[...document.querySelectorAll('[data-testid=credential-dossier] button')].filter(x => x.textContent === 'Visualizar').forEach(x => x.click())");
await check(await waitFor("document.querySelectorAll('[data-testid=credential-dossier] a[rel~=noopener]').length >= 1 && window.__adminE2E.signed >= 1"), "Credenciamento: documento aberto por link assinado de curta duração");
await auditDialogStates("dossiê de credenciamento");
// Identidade: exame documental com todas as conferências.
await setField(".evidence-form select", "identity.verified");
await checkAll();
await setField(".evidence-form textarea", "Documento conferido contra o cadastro, sem sinais de adulteração.");
await b.evaluate("document.querySelector('.evidence-form').requestSubmit()");
await check(await waitFor("window.__adminE2E.cred.reviews.length === 1 && window.__adminE2E.cred.reviews[0].checks.length === 4 && window.__adminE2E.cred.reviews[0].document_id === 'doc-identity' && window.__adminE2E.cred.reviews[0].reference === null"), "Credenciamento: evidência de identidade com conferências e documento");
// Formação: registro público oficial exige referência verificável.
await waitFor("!!document.querySelector('.evidence-form select')");
await setField(".evidence-form select", "academic.issuer_verified");
await check(await waitFor("[...document.querySelectorAll('.evidence-form select')[1].options].every(o => o.value !== 'document_examination')"), "Credenciamento: exame documental não é oferecido para formação");
await checkAll();
await setField(".evidence-form textarea", "Diploma confirmado na consulta pública do e-MEC para a instituição.");
await check(await b.evaluate("document.querySelector('.evidence-form button[type=submit]').disabled === true"), "Credenciamento: referência obrigatória para fonte externa");
await setField(".evidence-form input:not([type])", "Consulta e-MEC protocolo ABC-XYZ");
await b.evaluate("document.querySelector('.evidence-form').requestSubmit()");
await check(await waitFor("window.__adminE2E.cred.reviews.length === 2 && window.__adminE2E.cred.reviews[1].method === 'official_public_registry' && window.__adminE2E.cred.reviews[1].reference.includes('e-MEC')"), "Credenciamento: evidência de formação com referência");
await check(await waitFor("[...document.querySelectorAll('[data-testid=decision-bar] button')].find(x => x.textContent === 'Aprovar credenciamento')?.disabled === false"), "Credenciamento: aprovação liberada com todos os requisitos");
await b.evaluate("[...document.querySelectorAll('[data-testid=decision-bar] button')].find(x => x.textContent === 'Não aprovar')?.click()");
await waitFor("!!document.querySelector('[data-testid=decision-dialog]')");
await b.evaluate("[...document.querySelectorAll('dialog[open] button')].find(x => x.textContent === 'Cancelar')?.click()");
await check(await waitFor("!document.querySelector('[data-testid=decision-dialog]') && !!document.querySelector('[data-testid=credential-dossier] [data-testid=requirements]') && (window.__adminE2E.decisionPosts?.length ?? 0) === 0"), "Credenciamento: cancelar a decisão volta ao dossiê sem enviar nada");
await b.evaluate("[...document.querySelectorAll('[data-testid=decision-bar] button')].find(x => x.textContent === 'Aprovar credenciamento')?.click()");
await check(await waitFor("!!document.querySelector('[data-testid=decision-dialog]')"), "Credenciamento: confirmação da decisão");
await setField("[data-testid=decision-dialog] textarea", "Requisitos comprovados por exame documental e registro público.");
await check(await b.evaluate("document.querySelectorAll('dialog[open]').length === 1"), "Credenciamento: um modal por vez (dossiê oculto durante a confirmação)");
await auditDialogStates("decisão de credenciamento");
await b.evaluate("(() => { const btn = [...document.querySelectorAll('dialog[open] button')].find(x => x.textContent === 'Confirmar aprovação'); btn?.click(); btn?.click(); })()");
await check(await waitFor("[...document.querySelectorAll('dialog[open] button')].some(x => x.textContent === 'Enviando…' && x.disabled)"), "Credenciamento: envio bloqueia nova submissão");
await check(await waitFor("!document.querySelector('[data-testid=decision-dialog]') && window.__adminE2E.decisionPosts?.length === 1 && window.__adminE2E.decisionPosts[0].action === 'approve'"), "Credenciamento: uma única decisão enviada");
await check(await waitFor("document.querySelector('[data-testid=credentialing-center] [role=status]')?.textContent.includes('aprovado')"), "Credenciamento: confirmação visível após decisão");
if (shots) await b.screenshot(join(shots, "admin-credenciamento.png"));
// Suspensão de credencial aprovada: motivo padronizado obrigatório e justificativa.
await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === 'Abrir dossiê')?.click()");
await check(await waitFor("[...document.querySelectorAll('[data-testid=credential-dossier] button')].some(x => x.textContent === 'Suspender credenciamento') && ![...document.querySelectorAll('[data-testid=credential-dossier] button')].some(x => x.textContent === 'Aprovar credenciamento')"), "Credenciamento: credencial aprovada oferece suspensão, não nova aprovação");
await b.evaluate("[...document.querySelectorAll('[data-testid=credential-dossier] button')].find(x => x.textContent === 'Suspender credenciamento')?.click()");
await check(await waitFor("!!document.querySelector('[data-testid=decision-dialog] select')"), "Credenciamento: suspensão pede motivo padronizado");
await setField("[data-testid=decision-dialog] textarea", "Conduta incompatível registrada em denúncia confirmada pela equipe.");
await check(await b.evaluate("[...document.querySelectorAll('dialog[open] button')].find(x => x.textContent === 'Confirmar suspensão')?.disabled === true"), "Credenciamento: suspensão bloqueada sem motivo");
await setField("[data-testid=decision-dialog] select", "verification.credential_revoked_conduct");
await b.evaluate("[...document.querySelectorAll('dialog[open] button')].find(x => x.textContent === 'Confirmar suspensão')?.click()");
await check(await waitFor("window.__adminE2E.decisionPosts?.length === 2 && window.__adminE2E.decisionPosts[1].action === 'revoke' && window.__adminE2E.decisionPosts[1].body.reason === 'verification.credential_revoked_conduct'"), "Credenciamento: suspensão enviada com motivo e justificativa");
await check(await waitFor("document.querySelector('[data-testid=credentialing-center] [role=status]')?.textContent.includes('suspenso')"), "Credenciamento: confirmação visível após suspensão");
for (const [width, dark] of [[320,false],[390,true],[768,false],[1024,true],[1440,false]]) {
  await b.viewport(width, { dark });
  await b.go(base + "/credentialing");
  await check(await waitFor("document.querySelector('[data-testid=credentialing-center] tbody')?.textContent.includes('Professora E2E')"), `Credenciamento carregado em ${width}px`);
  await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === 'Abrir dossiê')?.click()");
  await check(await waitFor("!!document.querySelector('[data-testid=credential-dossier] [data-testid=decision-bar]')"), `Dossiê aberto em ${width}px`);
  await auditAccessibility(`Credenciamento dossiê ${width}px ${dark ? "dark" : "light"}`);
  await check(await b.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), `Credenciamento sem overflow horizontal em ${width}px`);
  if (shots) await b.screenshot(join(shots, `admin-credenciamento-${width}-${dark ? "dark" : "light"}.png`));
}
await b.viewport(1440, { dark: false });

await b.go(base + "/protection");
await check(await waitFor("!!document.querySelector('[data-testid=lesson-protection-monitor]')"), "Proteção de Aula: monitoramento carregado");
await check(await b.evaluate("document.querySelector('[data-testid=lesson-protection-monitor]').textContent.includes('Exposição da plataforma')"), "Proteção de Aula: valores bloqueados e exposição exibidos");
await check(await b.evaluate("![...document.querySelectorAll('[data-testid=lesson-protection-monitor] button')].some(x => /estornar|reembolsar agora/i.test(x.textContent))"), "Proteção de Aula: nenhuma ação de estorno automático");
await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === 'Evidências')?.click()");
await check(await waitFor("document.querySelector('dialog[open]')?.textContent.includes('O professor não entrou na chamada.')"), "Proteção de Aula: evidências de presença, contestação e ledger");
await auditDialogStates("caso de Proteção de Aula");
if (shots) await b.screenshot(join(shots, "admin-protecao-caso.png"));
await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === 'Fechar')?.click()");
await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === 'Não realizada: reembolso devido')?.click()");
await setJustification("Professor ausente, sem check-in");
await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === 'Confirmar')?.click()");
await check(await waitFor("window.__adminE2E.lessonPosts?.[0]?.resolution === 'refund_due' && window.__adminE2E.lessonPosts[0].justification.length > 3"), "Proteção de Aula: resolução com justificativa obrigatória");
if (shots) await b.screenshot(join(shots, "admin-protecao.png"));
if (shots) await b.screenshot(join(shots, "admin-trust.png"));

/* Catálogo Acadêmico */
await b.go(base + "/catalog");
await check(await waitFor("!!document.querySelector('[data-testid=catalog-manager]') && document.querySelector('[data-testid=catalog-stats]')?.textContent.includes('296')"), "Catálogo: indicadores reais (categorias, disciplinas, especialidades, solicitações)");
await check(await waitFor("document.querySelectorAll('[data-testid=catalog-manager] tbody tr').length === 2"), "Catálogo: disciplinas listadas com situação e rascunho");
await check(await b.evaluate("document.querySelector('[data-testid=catalog-manager] tbody').textContent.includes('Rascunho') && document.querySelector('[data-testid=catalog-manager] tbody').textContent.includes('Desativado')"), "Catálogo: rascunho e desativado sinalizados");
await check(await b.evaluate("![...document.querySelectorAll('[data-testid=catalog-manager] button')].some((x) => /^excluir$/i.test(x.textContent.trim()))"), "Catálogo: sem exclusão destrutiva de disciplinas (só desativar)");
await b.evaluate("[...document.querySelectorAll('[data-testid=catalog-manager] button')].find((x) => x.textContent === 'Desativar')?.click()");
await check(await waitFor("window.__adminE2E.catalogPosts?.some((p) => p.method === 'PUT' && p.url === 'subjects/s1' && p.body.is_active === false)"), "Catálogo: desativar envia PUT is_active=false");
await b.evaluate("[...document.querySelectorAll('[data-testid=catalog-manager] button')].find((x) => x.textContent === 'Novo')?.click()");
await check(await waitFor("!!document.querySelector('dialog[open]')"), "Catálogo: formulário de cadastro");
await auditDialogStates("formulário do catálogo vazio inválido");
await b.evaluate(`(() => { const f = document.querySelector('dialog[open] form'); const set = (el, v) => { const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
  set(f.querySelector('input'), 'Matemática'); set(f.querySelector('select'), 'c1'); f.requestSubmit(); })()`);
await check(await waitFor("document.querySelector('dialog[open] [role=alert]')?.textContent.includes('Já existe')"), "Catálogo: duplicidade recusada com mensagem clara (409)");
await auditDialogStates("formulário do catálogo erro 409");
await b.evaluate(`(() => { const f = document.querySelector('dialog[open] form'); const i = f.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Libras Avançada'); i.dispatchEvent(new Event('input', { bubbles: true })); f.requestSubmit(); })()`);
await check(await waitFor("window.__adminE2E.catalogPosts?.some((p) => p.method === 'POST' && p.url === 'subjects' && p.body.name === 'Libras Avançada' && p.body.category_id === 'c1') && !document.querySelector('dialog[open]')"), "Catálogo: disciplina criada com categoria");
await b.evaluate("[...document.querySelectorAll('[data-testid=catalog-manager] [role=tab]')].find((x) => x.textContent === 'Solicitações')?.click()");
await check(await waitFor("document.querySelector('[data-testid=catalog-manager] tbody')?.textContent.includes('Libras avançada')"), "Catálogo: solicitações pendentes");
await b.evaluate("[...document.querySelectorAll('[data-testid=catalog-manager] button')].find((x) => x.textContent === 'Decidir')?.click()");
await check(await waitFor("!!document.querySelector('dialog[open]')"), "Catálogo: decisão de sugestão");
await auditDialogStates("decisão de sugestão válida");
await b.evaluate("document.querySelector('dialog[open] form').requestSubmit()");
await check(await waitFor("window.__adminE2E.catalogPosts?.some((p) => p.url === 'requests/r1/resolve' && p.body.resolution === 'approve' && p.body.category_id === 'c1')"), "Catálogo: aprovação de sugestão com categoria");
for (const tab of ["Categorias", "Especialidades", "Sinônimos", "Níveis de ensino", "Objetivos"]) {
  await b.evaluate(`[...document.querySelectorAll('[data-testid=catalog-manager] [role=tab]')].find((x) => x.textContent === ${JSON.stringify(tab)})?.click()`);
  await check(await waitFor("document.querySelectorAll('[data-testid=catalog-manager] tbody tr').length === 1"), `Catálogo: aba ${tab}`);
}
for (const [width, dark] of [[320,true],[360,false],[390,false],[768,true],[1024,false],[1440,true]]) {
  await b.viewport(width, { dark });
  await b.go(base + "/catalog");
  await check(await waitFor("!!document.querySelector('[data-testid=catalog-stats]') && document.querySelectorAll('[data-testid=catalog-manager] tbody tr').length === 2"), `Catálogo carregado em ${width}px`);
  await check(await b.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), `Catálogo sem overflow horizontal da página em ${width}px`);
  if (shots) await b.screenshot(join(shots, `admin-catalogo-${width}-${dark ? "dark" : "light"}.png`));
}
await b.viewport(1440, { dark: false });

await b.go(base + "/");
await check(await waitFor("document.body.textContent.includes('Receita líquida calculada')"), "dashboard usa o contrato financeiro separado");
await b.evaluate("(() => {const select=document.querySelector('.module-toolbar select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'sandbox');select.dispatchEvent(new Event('change',{bubbles:true}));})()");
await check(await waitFor("document.body.textContent.includes('Sandbox: valores de teste') && document.querySelector('.section-heading + .metric-context') !== null && document.body.textContent.includes('9.000,00')"), "ambiente sandbox é explícito e separado do financeiro de produção");

for (const [width, dark] of [...[360,768,1024,1280,1440,1920].flatMap(width=>[[width,false],[width,true]])]) {
  await b.viewport(width, { dark });
  for (const route of ["/", "/teachers", "/payments"]) {
  await b.go(base + route);
  await check(await waitFor("!!document.querySelector('aside') && !document.querySelector('[role=status]')"), `painel autorizado carregado em ${width}px`);
  await auditAccessibility(`Admin ${route} ${width}px ${dark ? "dark" : "light"}`);
  const geometry = await b.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth");
  await check(geometry, `sem overflow horizontal em ${width}px`);
  if (shots) await b.screenshot(join(shots, `admin-${route.replaceAll("/", "") || "dashboard"}-${width}-${dark ? "dark" : "light"}.png`));
}
}

await b.close();
if (failures.length || b.errors.length) {
  console.error([...failures, ...b.errors].join("\n"));
  process.exitCode = 1;
} else console.log("Admin E2E: concluído.");
