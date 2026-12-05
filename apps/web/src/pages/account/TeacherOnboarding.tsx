import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { AlertIcon, Button, ErrorState, Input, LoadingState, Textarea, useToast } from "@edusearch/ui";
import { hasRole, useAccount, useDisplayProfile, useServerMe } from "../../app/account";
import { useOnboardingLoad, type Option } from "../../app/onboarding-data";
import { ProfileSummary } from "../../components/AccountProfile";
import {
  CredentialStatusCard,
  DocumentPrivacyNotice,
  DocumentsCard,
  DossierForm,
  SubmitCard,
  useCredentialing,
} from "../../components/CredentialingFlow";
import { canEdit, credentialSummary, hasRequiredDocuments } from "../../lib/credentialing";
import { ChipGroup, OnboardingFlow, PreviewNotice, ReviewList, SaveBlocked, SaveNotice, SaveProfile, type FlowStep } from "../../components/Onboarding";
import { SubjectPicker } from "../../components/SubjectPicker";
import { accountApi } from "../../lib/api/account";
import { describeError } from "../../lib/api/client";
import type { DayPeriod, Level, Methodology } from "../../lib/api/types";
import { STANDARD_COMMISSION_BPS, formatBps, splitLessonAmount } from "../../lib/commission";
import { LEVEL_LABELS, METHODOLOGY_LABELS, PERIOD_LABELS, formatMoney } from "../../lib/format";
import { queryClient } from "../../lib/query/client";
import { clearCatalogDrafts, loadCatalogDraft, saveCatalogDraft } from "../../lib/catalogDraft";
import { invalidateTeacherProfile, useAccountUid, useSpecialtiesQuery } from "../../lib/query/hooks";
import { CATALOG_FROM_API } from "../../lib/features";
import {
  EXPERIENCE_LABELS,
  LESSON_DURATIONS,
  LIMITS,
  MODALITY_LABELS,
  TEACHER_STEPS,
  WEEKDAYS,
  WELCOME_PATH,
  emptyTeacherDraft,
  firstIncomplete,
  parsePriceToCents,
  teacherDraftToPayload,
  teacherPayloadToDraft,
  teacherStepIssue,
  toggle,
  type ExperienceRange,
  type Modality,
  type TeacherDraft,
  type TeacherStep,
} from "../../lib/onboarding";

const opts = <T extends string>(labels: Record<T, string>) => (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));
const DURATION_OPTS = LESSON_DURATIONS.map((m) => ({ value: m, label: `${m} min` }));
const list = (values: Array<string | number>, label: (v: string | number) => string) => values.map(label).join(", ");

/**
 * Cadastro do professor em etapas curtas.
 * - Modo servidor: carrega (GET) e salva ao final (PUT /v1/me/teacher-profile). Salvar NÃO
 *   aprova nem publica: a verificação continua pendente e é feita pelo servidor/equipe.
 * - Modo prévia: nada é enviado nem salvo.
 * - Etapa "Verificação de formação": o MESMO fluxo de credenciamento da Trust V2 (dossiê, envio ao
 *   bucket privado, inspeção no servidor, revisão humana). Exige o cadastro salvo, porque o
 *   servidor só aceita dossiê de quem já tem perfil de professor. Upload não é verificação.
 */
export default function TeacherOnboarding() {
  const account = useAccount();
  const me = useServerMe();
  if (account.mode === "server" && !hasRole(me, "teacher")) return <Navigate to={WELCOME_PATH} replace />;
  return <TeacherLoader server={account.mode === "server"} />;
}

function TeacherLoader({ server }: { server: boolean }) {
  const load = useOnboardingLoad(server, accountApi.getTeacherProfile);
  if (load.status === "loading") return <LoadingState label="Carregando seu cadastro…" className="py-16" />;
  if (load.status === "role_missing") return <Navigate to={WELCOME_PATH} replace />;
  if (load.status === "error")
    return (
      <div className="py-10" data-testid="onboarding-load-error">
        <ErrorState title="Não foi possível carregar seu cadastro" description={describeError(load.error)} onRetry={load.retry} />
      </div>
    );
  return (
    <TeacherForm
      server={server}
      subjects={load.subjects}
      initial={load.initial ? teacherPayloadToDraft(load.initial) : null}
    />
  );
}

function TeacherForm({
  server,
  subjects,
  initial,
}: {
  server: boolean;
  subjects: Option[];
  initial: TeacherDraft | null;
}) {
  const profile = useDisplayProfile();
  const account = useAccount();
  const navigate = useNavigate();
  const toast = useToast();
  // Somente em memória (estado do componente). Sem localStorage/sessionStorage.
  const uid = useAccountUid();
  // Escolhas do catálogo persistidas automaticamente (sessionStorage, sem dado pessoal): recarregar
  // a página ou voltar depois não perde disciplinas, níveis e especialidades ainda não salvos.
  const [d, setD] = useState<TeacherDraft>(() => {
    const base = initial ?? emptyTeacherDraft();
    const saved = server ? loadCatalogDraft("teacher", uid) : null;
    return saved ? { ...base, subjects: saved.subjects, subjectLevels: saved.levels, specialtySlugs: saved.specialties } : base;
  });
  useEffect(() => {
    if (server) saveCatalogDraft("teacher", uid, { subjects: d.subjects, levels: d.subjectLevels, specialties: d.specialtySlugs });
  }, [server, uid, d.subjects, d.subjectLevels, d.specialtySlugs]);
  // Mesma consulta do seletor (cache compartilhado): nomes das especialidades na revisão.
  const specialties = useSpecialtiesQuery(d.subjects, CATALOG_FROM_API);
  // O dossiê de credenciamento só existe depois que o cadastro de professor foi salvo no servidor.
  const [saved, setSaved] = useState(initial !== null);
  const credential = useCredentialing(uid, server && saved);
  if (!profile) return null;
  const specialtyName = (slug: string) => specialties.data?.items.find((s) => s.slug === slug)?.name ?? slug;
  const subjectName = (slug: string) => subjects.find((s) => s.value === slug)?.label ?? slug;
  const notice = server ? <SaveNotice saved={saved} /> : <PreviewNotice />;

  /** Salva o cadastro (PUT). Não aprova nem publica: a visibilidade depende do credenciamento. */
  const persist = async () => {
    const pending = firstIncomplete(TEACHER_STEPS, d, teacherStepIssue);
    if (pending) throw new Error(teacherStepIssue(pending, d) ?? "Complete todas as etapas.");
    await accountApi.saveTeacherProfile(teacherDraftToPayload(d));
    clearCatalogDrafts(uid);
    if (account.mode === "server") {
      try {
        account.setMe(await accountApi.me());
        if (account.me) invalidateTeacherProfile(queryClient, account.me.id);
      } catch {
        account.reload();
      }
    }
    setSaved(true);
  };
  const save = async () => {
    await persist();
    toast({
      tone: "success",
      title: "Cadastro de professor salvo",
      description: "Seu perfil foi salvo e aguarda análise. Ele não fica público antes da aprovação.",
    });
    navigate("/conta", { replace: true });
  };
  const set = <K extends keyof TeacherDraft>(k: K, v: TeacherDraft[K]) => setD((s) => ({ ...s, [k]: v }));
  const weekday = (v: string | number) => WEEKDAYS.find((w) => w.value === v)?.label ?? String(v);
  const cents = parsePriceToCents(d.price);
  const split = cents !== null && cents >= LIMITS.priceCents.min && cents <= LIMITS.priceCents.max ? splitLessonAmount(cents) : null;

  const content: Record<TeacherStep, Omit<FlowStep, "id" | "issue">> = {
    voce: {
      title: "Apresente-se aos alunos",
      description: "Nome e foto vêm da sua conta. A foto não comprova formação ou credenciais.",
      content: (
        <>
          <ProfileSummary profile={profile} size="xl" />
          <Textarea
            label="Biografia profissional"
            hint={`Conte sua trajetória e como você ajuda seus alunos (${d.bio.trim().length}/${LIMITS.bio.max}, mínimo ${LIMITS.bio.min}).`}
            rows={5}
            maxLength={LIMITS.bio.max}
            value={d.bio}
            onChange={(e) => set("bio", e.target.value)}
          />
          {notice}
        </>
      ),
    },
    ensino: {
      title: "O que você ensina",
      content: (
        <>
          <SubjectPicker
            mode="teacher"
            server={CATALOG_FROM_API}
            canSuggest={server}
            fallback={subjects}
            label="Disciplinas"
            hint="Busque ou navegue pelas categorias. Escolher disciplinas não credencia nem publica o perfil: a verificação é feita pela equipe."
            value={{ subjects: d.subjects, levels: d.subjectLevels, specialties: d.specialtySlugs }}
            onChange={(v) => setD((s) => ({ ...s, subjects: v.subjects, subjectLevels: v.levels, specialtySlugs: v.specialties }))}
          />
          <Input
            label="Outras especialidades"
            hint="Opcional, em texto livre, se não encontrou no catálogo. Ex.: preparação para olimpíadas regionais."
            maxLength={LIMITS.specialties.max}
            value={d.specialties}
            onChange={(e) => set("specialties", e.target.value)}
          />
          <Input
            label="Formação acadêmica"
            hint="Ex.: Licenciatura em Matemática — UFMG. A comprovação é feita na etapa Verificação de formação."
            maxLength={LIMITS.education.max}
            value={d.education}
            onChange={(e) => set("education", e.target.value)}
          />
          <ChipGroup<ExperienceRange>
            label="Experiência como professor"
            options={opts(EXPERIENCE_LABELS)}
            selected={d.experience ? [d.experience] : []}
            onToggle={(v) => set("experience", v)}
          />
        </>
      ),
    },
    aulas: {
      title: "Suas aulas",
      content: (
        <>
          <ChipGroup<Methodology>
            label="Metodologia"
            options={opts(METHODOLOGY_LABELS)}
            selected={d.methodologies}
            onToggle={(v) => set("methodologies", toggle(d.methodologies, v))}
          />
          <Textarea
            label="Como são suas aulas"
            hint="Opcional."
            rows={3}
            maxLength={LIMITS.methodology.max}
            value={d.methodologyNotes}
            onChange={(e) => set("methodologyNotes", e.target.value)}
          />
          <div>
            <Input
              label="Valor da aula (R$)"
              inputMode="decimal"
              autoComplete="off"
              placeholder="80,00"
              hint="Entre R$ 20,00 e R$ 1.000,00."
              value={d.price}
              onChange={(e) => set("price", e.target.value)}
            />
            {split && (
              <p className="mt-2 rounded-control bg-soft px-3 py-2 text-sm text-fg" data-testid="commission-preview" aria-live="polite">
                Comissão EduSearch ({formatBps(STANDARD_COMMISSION_BPS)}): {formatMoney(split.commissionCents)} · Você recebe{" "}
                <strong className="font-semibold text-fg-strong">{formatMoney(split.teacherShareCents)}</strong> por aula.
              </p>
            )}
            <p className="mt-2 text-xs text-fg-muted">
              Descontos progressivos e premiações por indicações qualificadas estão planejados e ainda não se aplicam. Nenhum
              pagamento real é processado nesta fase.
            </p>
          </div>
          <ChipGroup label="Duração das aulas" options={DURATION_OPTS} selected={d.durations} onToggle={(v) => set("durations", toggle(d.durations, v))} />
          <ChipGroup<Modality> label="Modalidade" options={opts(MODALITY_LABELS)} selected={d.modality ? [d.modality] : []} onToggle={(v) => set("modality", v)} />
        </>
      ),
    },
    agenda: {
      title: "Sua disponibilidade",
      description: "Uma visão geral. Os horários detalhados serão definidos na agenda.",
      content: (
        <>
          <ChipGroup label="Dias" options={WEEKDAYS} selected={d.days} onToggle={(v) => set("days", toggle(d.days, v))} />
          <ChipGroup<DayPeriod> label="Períodos" options={opts(PERIOD_LABELS)} selected={d.periods} onToggle={(v) => set("periods", toggle(d.periods, v))} />
        </>
      ),
    },
    documentos: {
      title: "Verificação de formação",
      description: server
        ? "Envie os documentos para a equipe de credenciamento confirmar sua identidade e sua formação. Você pode concluir o cadastro e enviar depois."
        : "Na prévia, nenhum documento é enviado.",
      content: (
        <AcademicVerification
          server={server}
          saved={saved}
          uid={uid}
          credential={credential}
          missing={TEACHER_STEPS.slice(0, TEACHER_STEPS.indexOf("documentos"))
            .map((step) => teacherStepIssue(step, d))
            .find(Boolean) ?? null}
          onSaveProfile={persist}
        />
      ),
    },
    revisao: {
      title: "Revise seu perfil",
      description: server
        ? "Confira suas respostas e salve. Salvar não publica o perfil: ele passa por análise."
        : "Confira suas respostas. O envio será liberado quando a API de perfis estiver disponível.",
      content: (
        <>
          <ReviewList
            items={[
              { label: "Nome", value: profile.displayName },
              { label: "Biografia", value: d.bio.trim() },
              {
                label: "Disciplinas",
                value: d.subjects
                  .map((s) => {
                    const lv = (d.subjectLevels[s] ?? []).map((l: Level) => LEVEL_LABELS[l]).join(", ");
                    return lv ? `${subjectName(s)} (${lv})` : subjectName(s);
                  })
                  .join("; "),
              },
              { label: "Especialidades", value: [list(d.specialtySlugs, (v) => specialtyName(String(v))), d.specialties.trim()].filter(Boolean).join(" · ") },
              { label: "Formação", value: d.education.trim() },
              { label: "Experiência", value: d.experience ? EXPERIENCE_LABELS[d.experience] : "" },
              { label: "Metodologia", value: list(d.methodologies, (v) => METHODOLOGY_LABELS[v as Methodology]) },
              { label: "Valor da aula", value: cents !== null ? formatMoney(cents) : "" },
              { label: "Duração", value: list(d.durations, (v) => `${v} min`) },
              { label: "Modalidade", value: d.modality ? MODALITY_LABELS[d.modality] : "" },
              { label: "Disponibilidade", value: [list(d.days, weekday), list(d.periods, (v) => PERIOD_LABELS[v as DayPeriod])].filter(Boolean).join(" · ") },
              {
                label: "Verificação de formação",
                value: !server
                  ? "Indisponível na prévia"
                  : !saved
                    ? "Documentos não enviados"
                    : credential.verification.isLoading || credential.progress.isLoading
                      ? "Carregando…"
                      : credentialSummary(credential.status, credential.documents),
              },
            ]}
          />
          {notice}
        </>
      ),
    },
  };

  const steps: FlowStep[] = TEACHER_STEPS.map((id) => ({ id, ...content[id], issue: teacherStepIssue(id, d) }));

  return (
    <OnboardingFlow
      label="Cadastro de professor"
      steps={steps}
      backTo={{ to: server ? "/conta" : WELCOME_PATH, label: server ? "Minha conta" : "Trocar perfil" }}
      finish={server ? <SaveProfile onSave={save} legal="teacher" /> : <SaveBlocked />}
    />
  );
}

type Credential = ReturnType<typeof useCredentialing>;

/**
 * Etapa 5: conecta o cadastro ao credenciamento existente. Sem caminho paralelo: os mesmos
 * componentes e rotas de /conta/credenciamento. O estado exibido vem sempre do servidor.
 */
function AcademicVerification({
  server,
  saved,
  uid,
  credential,
  missing,
  onSaveProfile,
}: {
  server: boolean;
  saved: boolean;
  uid: string;
  credential: Credential;
  missing: string | null;
  onSaveProfile: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!server) {
    return (
      <div className="space-y-4" data-testid="academic-verification" data-state="preview">
        <PreviewNotice />
        <DocumentPrivacyNotice />
      </div>
    );
  }
  if (!saved) {
    const run = async () => {
      if (saving) return;
      setError(null);
      if (missing) return setError(missing);
      setSaving(true);
      try {
        await onSaveProfile();
      } catch (e) {
        setError(describeError(e));
      } finally {
        setSaving(false);
      }
    };
    return (
      <div className="space-y-4" data-testid="academic-verification" data-state="profile-unsaved">
        <DocumentPrivacyNotice />
        <div className="rounded-card border border-line bg-surface p-5 text-sm">
          <p className="font-semibold text-fg-strong">Salve seu cadastro para liberar o envio</p>
          <p className="mt-1 leading-relaxed text-fg">
            Os documentos ficam vinculados ao seu cadastro de professor. Salvar não publica o perfil: ele continua fora das buscas até o
            credenciamento ser aprovado.
          </p>
          {error && (
            <p role="alert" className="mt-3 flex items-start gap-2 text-danger-text" data-testid="verification-save-error">
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </p>
          )}
          <Button className="mt-4" variant="secondary" loading={saving} onClick={() => void run()} data-testid="save-before-documents">
            Salvar cadastro e enviar documentos
          </Button>
        </div>
      </div>
    );
  }
  const { verification, progress, status, documents } = credential;
  if (verification.isLoading || progress.isLoading) return <LoadingState label="Carregando seu credenciamento…" className="py-8" />;
  if (verification.isError)
    return <ErrorState title="Não foi possível carregar seu credenciamento" description={describeError(verification.error)} onRetry={() => void verification.refetch()} />;
  const editable = canEdit(status);
  return (
    <div className="space-y-6" data-testid="academic-verification" data-state={status ?? "none"}>
      <CredentialStatusCard status={status} progress={progress.data} />
      {editable && <DocumentPrivacyNotice />}
      {editable && <DossierForm initial={verification.data ?? null} uid={uid} />}
      {editable && status !== null && <DocumentsCard uid={uid} documents={documents} />}
      {editable && status !== null && <SubmitCard uid={uid} ready={hasRequiredDocuments(documents)} />}
      <p className="text-sm text-fg-muted">
        Resultados, motivos e contestação ficam em{" "}
        <Link to="/conta/credenciamento" className="font-semibold text-link underline underline-offset-4">
          Minha conta › Credenciamento
        </Link>
        .
      </p>
    </div>
  );
}
