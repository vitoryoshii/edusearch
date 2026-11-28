#!/usr/bin/env node
/**
 * Produção sem demonstração: com VITE_DEMO_MODE desligado, as rotas antigas (/aluno, /professor,
 * /perfil-de-acesso) não exibem dados fictícios e a entrada não oferece "Explorar demonstração".
 *
 *   node scripts/no-demo.mjs http://localhost:5199
 */
import { launch, sleep } from "./lib/cdp.mjs";

const base = (process.argv[2] ?? "http://localhost:5199").replace(/\/$/, "");
const b = await launch();
const failures = [];
const check = (ok, msg) => (ok ? console.log(`  ✓ ${msg}`) : (failures.push(msg), console.log(`  ✗ ${msg}`)));
const FAKE = ["Marina Duarte", "Rafael Nogueira", "Explorar demonstração", "Continuar demonstração", "dados fictícios"];
const text = () => b.evaluate("document.body.innerText");

await b.go(base + "/", 1500);
check(!(await text()).includes("Explorar demonstração"), "entrada sem \"Explorar demonstração\"");

for (const path of ["/aluno", "/aluno/buscar", "/aluno/assistente", "/aluno/professores/t-marina", "/aluno/aulas/l-1", "/professor", "/professor/recebimentos", "/perfil-de-acesso"]) {
  await b.go(base + path, 1200);
  await sleep(400);
  const where = await b.evaluate("location.pathname + location.search");
  const body = await text();
  const leaked = FAKE.filter((f) => body.includes(f));
  check(!where.startsWith("/aluno") && !where.startsWith("/professor") && !where.startsWith("/perfil-de-acesso"), `${path} → ${where} (fluxo real)`);
  check(leaked.length === 0, `${path}: nenhum dado fictício${leaked.length ? " — " + leaked.join(", ") : ""}`);
}
await b.close();
if (failures.length) {
  console.log(`\n${failures.length} falha(s)`);
  process.exit(1);
}
console.log("\nProdução sem demonstração: todas as verificações passaram.");
