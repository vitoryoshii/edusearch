/** Regras puras do Smart Match no app (testadas em scripts/unit.test.mjs). */
import type { MatchQuery } from "./api/matching";

/** Monta a query (listas repetem a chave: weekdays=seg&weekdays=qua). Pura; testada. */
export function matchSearch(q: MatchQuery): string {
  const params = new URLSearchParams({ subject: q.subject });
  if (q.level) params.set("level", q.level);
  if (q.budget_max_cents != null) params.set("budget_max_cents", String(q.budget_max_cents));
  if (q.modality) params.set("modality", q.modality);
  for (const d of q.weekdays ?? []) params.append("weekdays", d);
  for (const p of q.periods ?? []) params.append("periods", p);
  params.set("use_profile", q.use_profile === false ? "false" : "true");
  return params.toString();
}

