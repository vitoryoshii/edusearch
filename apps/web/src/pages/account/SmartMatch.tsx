import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Badge, Button, Card, Checkbox, Input, SearchIcon, Select, SparkIcon, buttonClasses } from "@edusearch/ui";
import { hasRole, useServerMe } from "../../app/account";
import { PageHeader } from "../../components/PageHeader";
import { describeError } from "../../lib/api/client";
import {
  BREAKDOWN_LABELS,
  matchingApi,
  type MatchModality,
  type MatchPeriod,
  type MatchQuery,
  type MatchWeekday,
  type MatchLevel,
} from "../../lib/api/matching";
import { FEATURES } from "../../lib/features";
import { formatBRL } from "../../lib/payments";
import { SubjectCombobox } from "../../components/SubjectCombobox";
import { CATALOG_FROM_API } from "../../lib/features";
import { useAccountUid, useSubjectsQuery } from "../../lib/query/hooks";

const LEVELS: { value: MatchLevel; label: string }[] = [
  { value: "fundamental", label: "Ensino Fundamental" },
  { value: "medio", label: "Ensino Médio" },
  { value: "tecnico", label: "Ensino Técnico" },
  { value: "pre-vestibular", label: "Pré-vestibular" },
  { value: "graduacao", label: "Graduação" },
  { value: "pos-graduacao", label: "Pós-graduação" },
  { value: "concursos", label: "Concursos" },
  { value: "livre", label: "Curso livre" },
];
const WEEKDAYS: { value: MatchWeekday; label: string }[] = [
  { value: "seg", label: "Seg" },
  { value: "ter", label: "Ter" },
  { value: "qua", label: "Qua" },
  { value: "qui", label: "Qui" },
  { value: "sex", label: "Sex" },
  { value: "sab", label: "Sáb" },
  { value: "dom", label: "Dom" },
];
const PERIODS: { value: MatchPeriod; label: string }[] = [
  { value: "manha", label: "Manhã" },
  { value: "tarde", label: "Tarde" },
  { value: "noite", label: "Noite" },
];
const when = new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

type Draft = { subject: string; level: string; budget: string; modality: string; weekdays: MatchWeekday[]; periods: MatchPeriod[]; useProfile: boolean };

/** Recomendação determinística (Smart Match V1): nota 0–100 explicada, só professores elegíveis. */
export default function SmartMatch() {
  const me = useServerMe();
  const uid = useAccountUid();
  const subjects = useSubjectsQuery();
  const [names, setNames] = useState<Map<string, string>>(() => new Map());
  const [draft, setDraft] = useState<Draft>({ subject: "", level: "", budget: "", modality: "", weekdays: [], periods: [], useProfile: true });
  const [query, setQuery] = useState<MatchQuery | null>(null);
  const result = useQuery({
    queryKey: ["edusearch", "user", uid, "match", query],
    queryFn: ({ signal }) => matchingApi.teachers(query!, signal),
    enabled: !!uid && !!query,
  });
  if (!me) return null;
  if (FEATURES.scheduling === "off" || !hasRole(me, "student")) return <Navigate to="/conta" replace />;

  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.subject) return;
    const budget = draft.budget.trim() ? Math.round(Number(draft.budget.replace(",", ".")) * 100) : null;
    setQuery({
      subject: draft.subject,
      level: (draft.level || null) as MatchLevel | null,
      budget_max_cents: budget != null && Number.isFinite(budget) && budget >= 0 ? budget : null,
      modality: (draft.modality || null) as MatchModality | null,
      weekdays: draft.weekdays,
      periods: draft.periods,
      use_profile: draft.useProfile,
    });
  };
  const data = result.data;

  return (
    <>
      <PageHeader
        title="Recomendações para você"
        description="Professores credenciados, ordenados por compatibilidade com o que você precisa. Cada nota mostra seus motivos."
      />
      <Card className="mb-6">
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="match-form">
          <SubjectCombobox
            label="Disciplina"
            placeholder={draft.subject ? "Trocar disciplina" : "Busque pelo nome"}
            server={CATALOG_FROM_API}
            isSelected={(slug) => slug === draft.subject}
            onPick={(s) => {
              setNames((m) => new Map(m).set(s.slug, s.name));
              setDraft((d) => ({ ...d, subject: s.slug }));
            }}
            selectedName={draft.subject ? (names.get(draft.subject) ?? subjects.data?.find((s) => s.slug === draft.subject)?.name ?? draft.subject) : null}
            onClear={() => setDraft((d) => ({ ...d, subject: "" }))}
            testId="match-subject"
          />
          <Select label="Nível (opcional)" placeholder="Do meu perfil" options={LEVELS} value={draft.level} onChange={(e) => setDraft((d) => ({ ...d, level: e.target.value }))} />
          <Input label="Orçamento máximo por aula (R$)" inputMode="decimal" placeholder="Do meu perfil" value={draft.budget} onChange={(e) => setDraft((d) => ({ ...d, budget: e.target.value }))} />
          <Select
            label="Modalidade (opcional)"
            placeholder="Do meu perfil"
            options={[{ value: "online", label: "Online" }, { value: "presencial", label: "Presencial" }]}
            value={draft.modality}
            onChange={(e) => setDraft((d) => ({ ...d, modality: e.target.value }))}
          />
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-medium text-fg-strong">Dias preferidos</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {WEEKDAYS.map((w) => (
                <Checkbox key={w.value} label={w.label} checked={draft.weekdays.includes(w.value)} onChange={() => setDraft((d) => ({ ...d, weekdays: toggle(d.weekdays, w.value) }))} />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="text-sm font-medium text-fg-strong">Períodos</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {PERIODS.map((p) => (
                <Checkbox key={p.value} label={p.label} checked={draft.periods.includes(p.value)} onChange={() => setDraft((d) => ({ ...d, periods: toggle(d.periods, p.value) }))} />
              ))}
            </div>
          </fieldset>
          <div className="flex flex-col justify-end gap-3">
            <Checkbox label="Completar com meu perfil" checked={draft.useProfile} onChange={(e) => setDraft((d) => ({ ...d, useProfile: e.target.checked }))} />
            <Button type="submit" leftIcon={<SearchIcon className="h-4 w-4" />} disabled={!draft.subject} loading={result.isFetching}>
              Recomendar professores
            </Button>
          </div>
        </form>
      </Card>

      {!query && (
        <p className="text-sm text-fg-muted" data-testid="match-intro">
          Escolha a disciplina para ver as recomendações. A nota (0 a 100) soma disciplina (35), disponibilidade (25), orçamento (20), experiência (15) e
          modalidade (5). Sem avaliações inventadas: só dados reais do cadastro.
        </p>
      )}
      {result.error && <p className="text-sm text-danger-text">{describeError(result.error)}</p>}
      {data && (
        <section aria-labelledby="match-results" data-testid="match-results">
          <h2 id="match-results" className="sr-only">Resultados</h2>
          {data.criteria.from_profile.length > 0 && (
            <p className="mb-3 text-xs text-fg-muted">Alguns critérios vieram do seu perfil. Desmarque "Completar com meu perfil" para ignorá-los.</p>
          )}
          {data.results.length === 0 ? (
            <Card data-testid="match-empty">
              <p className="font-semibold text-fg-strong">Nenhum professor compatível agora</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-fg">
                {data.suggestions.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              <Link to="/conta/explorar" className={buttonClasses({ variant: "secondary", className: "mt-4" })}>
                Ver todos os professores
              </Link>
            </Card>
          ) : (
            <ol className="space-y-4">
              {data.results.map((r) => (
                <li key={r.teacher.id}>
                  <Card data-testid="match-result">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <p className="font-semibold text-fg-strong">{r.teacher.display_name}</p>
                        {r.teacher.headline && <p className="text-sm text-fg">{r.teacher.headline}</p>}
                        <p className="mt-1 text-sm text-fg-muted">
                          {formatBRL(r.teacher.price_cents)} por aula
                          {r.next_slot ? ` · próximo horário: ${when.format(new Date(r.next_slot))}` : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-left sm:text-right">
                        <Badge tone={r.score >= 75 ? "success" : r.score >= 50 ? "primary" : "neutral"}>
                          <SparkIcon className="h-3.5 w-3.5" aria-hidden /> Compatibilidade {r.score}/100
                        </Badge>
                      </div>
                    </div>
                    <ul className="mt-3 space-y-1 text-sm text-fg" aria-label="Motivos da recomendação">
                      {r.reasons.map((reason) => (
                        <li key={reason}>• {reason}</li>
                      ))}
                    </ul>
                    <dl className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted" aria-label="Composição da nota">
                      {(Object.keys(BREAKDOWN_LABELS) as (keyof typeof BREAKDOWN_LABELS)[]).map((k) => (
                        <div key={k} className="flex gap-1">
                          <dt>{BREAKDOWN_LABELS[k]}:</dt>
                          <dd className="tabular-nums">
                            {r.breakdown[k]}/{data.weights[k]}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <Link to={`/conta/professores/${r.teacher.id}`} className={buttonClasses({ size: "sm", className: "mt-4" })}>
                      Ver perfil e horários
                    </Link>
                  </Card>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </>
  );
}
