import { useEffect, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { Chip, ErrorState, LoadingState, Textarea, useToast } from "@edusearch/ui";
import { hasRole, useAccount, useDisplayProfile, useServerMe } from "../../app/account";
import { useOnboardingLoad, type Option } from "../../app/onboarding-data";
import { ProfileSummary } from "../../components/AccountProfile";
import { ChipGroup, OnboardingFlow, PreviewNotice, ReviewList, SaveBlocked, SaveNotice, SaveProfile, type FlowStep } from "../../components/Onboarding";
import { SubjectPicker } from "../../components/SubjectPicker";
import { accountApi } from "../../lib/api/account";
import { describeError } from "../../lib/api/client";
import type { DayPeriod, Difficulty, Level } from "../../lib/api/types";
import { DIFFICULTY_LABELS, LEVEL_LABELS, PERIOD_LABELS } from "../../lib/format";
import { queryClient } from "../../lib/query/client";
import { clearCatalogDrafts, loadCatalogDraft, saveCatalogDraft } from "../../lib/catalogDraft";
import { invalidateStudentProfile, useAcademicTreeQuery, useAccountUid } from "../../lib/query/hooks";
import { CATALOG_FROM_API } from "../../lib/features";
import {
  BUDGET_LABELS,
  LIMITS,
  MODALITY_LABELS,
  STUDENT_STEPS,
  WEEKDAYS,
  WELCOME_PATH,
  emptyStudentDraft,
  firstIncomplete,
  studentDraftToPayload,
  studentPayloadToDraft,
  studentStepIssue,
  toggle,
  type BudgetRange,
  type Modality,
  type StudentDraft,
  type StudentStep,
} from "../../lib/onboarding";

const opts = <T extends string>(labels: Record<T, string>) => (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));
const list = (values: string[], label: (v: string) => string) => values.map(label).join(", ");

/**
 * Cadastro do aluno em etapas curtas.
 * - Modo servidor: carrega o cadastro salvo (GET) e salva ao final (PUT /v1/me/student-profile).
 * - Modo prévia: nada é enviado nem salvo (comportamento anterior).
 */
export default function StudentOnboarding() {
  const account = useAccount();
  const me = useServerMe();
  if (account.mode === "server" && !hasRole(me, "student")) return <Navigate to={WELCOME_PATH} replace />;
  return <StudentLoader server={account.mode === "server"} />;
}

function StudentLoader({ server }: { server: boolean }) {
  const load = useOnboardingLoad(server, accountApi.getStudentProfile);
  if (load.status === "loading") return <LoadingState label="Carregando seu cadastro…" className="py-16" />;
  if (load.status === "role_missing") return <Navigate to={WELCOME_PATH} replace />;
  if (load.status === "error")
    return (
      <div className="py-10" data-testid="onboarding-load-error">
        <ErrorState title="Não foi possível carregar seu cadastro" description={describeError(load.error)} onRetry={load.retry} />
      </div>
    );
  return (
    <StudentForm
      server={server}
      subjects={load.subjects}
      initial={load.initial ? studentPayloadToDraft(load.initial) : null}
    />
  );
}

function StudentForm({ server, subjects, initial }: { server: boolean; subjects: Option[]; initial: StudentDraft | null }) {
  const profile = useDisplayProfile();
  const account = useAccount();
  const navigate = useNavigate();
  const toast = useToast();
  // Somente em memória (estado do componente). Sem localStorage/sessionStorage.
  const uid = useAccountUid();
  // Disciplinas escolhidas persistidas automaticamente (sessionStorage, só slugs do catálogo).
  const [d, setD] = useState<StudentDraft>(() => {
    const base = initial ?? emptyStudentDraft();
    const saved = server ? loadCatalogDraft("student", uid) : null;
    return saved ? { ...base, subjects: saved.subjects } : base;
  });
  useEffect(() => {
    if (server) saveCatalogDraft("student", uid, { subjects: d.subjects, levels: {}, specialties: [] });
  }, [server, uid, d.subjects]);
  // Objetivos sugeridos pelo catálogo (só no modo servidor; a prévia não chama a API).
  const tree = useAcademicTreeQuery(CATALOG_FROM_API);
  const goals = tree.data?.goals ?? [];
  if (!profile) return null;
  const set = <K extends keyof StudentDraft>(k: K, v: StudentDraft[K]) => setD((s) => ({ ...s, [k]: v }));
  const weekday = (v: string) => WEEKDAYS.find((w) => w.value === v)?.label ?? v;
  const subjectName = (slug: string) => subjects.find((s) => s.value === slug)?.label ?? slug;
  const notice = server ? <SaveNotice saved={initial !== null} /> : <PreviewNotice />;

  const save = async () => {
    const pending = firstIncomplete(STUDENT_STEPS, d, studentStepIssue);
    if (pending) throw new Error(studentStepIssue(pending, d) ?? "Complete todas as etapas.");
    await accountApi.saveStudentProfile(studentDraftToPayload(d));
    clearCatalogDrafts(uid);
    // Salvo. Atualiza o estado da conta (se falhar, a conta recarrega sozinha).
    if (account.mode === "server") {
      try {
        account.setMe(await accountApi.me());
        if (account.me) invalidateStudentProfile(queryClient, account.me.id);
      } catch {
        account.reload();
      }
    }
    toast({ tone: "success", title: "Cadastro de aluno salvo", description: "Suas respostas foram salvas na sua conta." });
    navigate("/conta", { replace: true });
  };

  const content: Record<StudentStep, Omit<FlowStep, "id" | "issue">> = {
    voce: {
      title: "Este é você?",
      description: "Usaremos o nome e a foto da sua conta no seu perfil de aluno.",
      content: (
        <>
          <ProfileSummary profile={profile} size="xl" />
          {notice}
        </>
      ),
    },
    objetivo: {
      title: "O que você quer aprender?",
      description: "Isso ajuda a recomendar professores compatíveis.",
      content: (
        <>
          <Textarea
            label="Seu objetivo"
            hint="Ex.: passar no ENEM, melhorar em cálculo, conversar em inglês no trabalho."
            rows={3}
            maxLength={LIMITS.goal.max}
            value={d.goal}
            onChange={(e) => set("goal", e.target.value)}
          />
          {goals.length > 0 && (
            <div role="group" aria-label="Sugestões de objetivo" data-testid="goal-suggestions">
              <p className="text-xs text-fg-muted">Sugestões (preenchem o campo acima; você pode editar):</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {goals.map((g) => (
                  <Chip key={g.slug} className="min-h-8 px-3 text-xs" selected={d.goal.trim() === g.name} onClick={() => set("goal", g.name)}>
                    {g.name}
                  </Chip>
                ))}
              </div>
            </div>
          )}
          <ChipGroup<Level> label="Nível atual" options={opts(LEVEL_LABELS)} selected={d.level ? [d.level] : []} onToggle={(v) => set("level", v)} />
        </>
      ),
    },
    materias: {
      title: "Disciplinas e dificuldades",
      content: (
        <>
          <SubjectPicker
            mode="student"
            server={CATALOG_FROM_API}
            canSuggest={server}
            fallback={subjects}
            label="Disciplinas de interesse"
            hint="Busque pelo nome (ex.: cálculo, inglês, violão) ou navegue pelas categorias."
            value={{ subjects: d.subjects, levels: {}, specialties: [] }}
            onChange={(v) => set("subjects", v.subjects)}
          />
          <ChipGroup<Difficulty>
            label="Principais dificuldades"
            hint="Opcional."
            options={opts(DIFFICULTY_LABELS)}
            selected={d.difficulties}
            onToggle={(v) => set("difficulties", toggle(d.difficulties, v))}
          />
        </>
      ),
    },
    rotina: {
      title: "Quando e como estudar",
      content: (
        <>
          <ChipGroup label="Dias disponíveis" options={WEEKDAYS} selected={d.days} onToggle={(v) => set("days", toggle(d.days, v))} />
          <ChipGroup<DayPeriod> label="Períodos" options={opts(PERIOD_LABELS)} selected={d.periods} onToggle={(v) => set("periods", toggle(d.periods, v))} />
          <ChipGroup<Modality> label="Modalidade" options={opts(MODALITY_LABELS)} selected={d.modality ? [d.modality] : []} onToggle={(v) => set("modality", v)} />
          <ChipGroup<BudgetRange> label="Valor por aula" options={opts(BUDGET_LABELS)} selected={d.budget ? [d.budget] : []} onToggle={(v) => set("budget", v)} />
        </>
      ),
    },
    revisao: {
      title: "Revise seu perfil",
      description: server
        ? "Confira suas respostas e salve para concluir o cadastro."
        : "Confira suas respostas. O envio será liberado quando a API de perfis estiver disponível.",
      content: (
        <>
          <ReviewList
            items={[
              { label: "Nome", value: profile.displayName },
              { label: "Objetivo", value: d.goal.trim() },
              { label: "Nível", value: d.level ? LEVEL_LABELS[d.level] : "" },
              { label: "Disciplinas", value: list(d.subjects, subjectName) },
              { label: "Dificuldades", value: list(d.difficulties, (v) => DIFFICULTY_LABELS[v as Difficulty]) },
              { label: "Disponibilidade", value: [list(d.days, weekday), list(d.periods, (v) => PERIOD_LABELS[v as DayPeriod])].filter(Boolean).join(" · ") },
              { label: "Modalidade", value: d.modality ? MODALITY_LABELS[d.modality] : "" },
              { label: "Valor por aula", value: d.budget ? BUDGET_LABELS[d.budget] : "" },
            ]}
          />
          {notice}
        </>
      ),
    },
  };

  const steps: FlowStep[] = STUDENT_STEPS.map((id) => ({ id, ...content[id], issue: studentStepIssue(id, d) }));

  return (
    <OnboardingFlow
      label="Cadastro de aluno"
      steps={steps}
      backTo={{ to: server ? "/conta" : WELCOME_PATH, label: server ? "Minha conta" : "Trocar perfil" }}
      finish={server ? <SaveProfile onSave={save} legal="student" /> : <SaveBlocked />}
    />
  );
}
