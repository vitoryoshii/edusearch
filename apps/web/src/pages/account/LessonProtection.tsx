import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftIcon,
  Badge,
  Button,
  Card,
  CheckCircleIcon,
  Checkbox,
  ClockIcon,
  ExternalIcon,
  Input,
  Select,
  ShieldIcon,
  Textarea,
  VideoIcon,
  buttonClasses,
  useToast,
} from "@edusearch/ui";
import { useServerMe } from "../../app/account";
import { PageHeader } from "../../components/PageHeader";
import { useSubjectNames } from "../../components/marketplace/LessonList";
import { describeError } from "../../lib/api/client";
import { lessonProtectionApi, type DisputeReason, type LessonProtection } from "../../lib/api/lessonProtection";
import {
  DELIVERY_META,
  EARNING_META,
  OUTCOME_LABELS,
  actorLabel,
  disputeReasons,
  eventLabel,
  hoursLeft,
  parseTopics,
  protectionSteps,
  reasonLabel,
} from "../../lib/lessonProtection";
import { isTrustedMeetUrl } from "../../lib/meeting";
import { formatBRL } from "../../lib/payments";
import { useAccountUid, useLessonsQuery } from "../../lib/query/hooks";
import { queryKeys } from "../../lib/query/keys";
import { lessonWhen } from "../../lib/scheduling";

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const fmt = (iso: string | null) => (iso ? dateTime.format(new Date(iso)) : "—");

/** Acompanhamento da aula paga: presença, conclusão, contestação, remarcação e histórico. */
export default function LessonProtectionPage() {
  const { id = "" } = useParams();
  const me = useServerMe();
  const uid = useAccountUid();
  const lessons = useLessonsQuery(!!me);
  const subjectName = useSubjectNames();
  const protection = useQuery({
    queryKey: queryKeys.lessonProtection(uid, id),
    queryFn: ({ signal }) => lessonProtectionApi.get(id, signal),
    enabled: !!uid && !!id,
    // Estado depende do relógio (andamento, fim da aula, prazo): revalida a cada minuto.
    refetchInterval: 60_000,
  });
  if (!me) return null;
  if (protection.error) {
    return (
      <>
        <PageHeader title="Aula" description="Não foi possível carregar a Proteção de Aula." />
        <Card>
          <p className="text-sm text-fg">{describeError(protection.error)}</p>
          <Link to="/conta/aulas" className={buttonClasses({ variant: "secondary", className: "mt-4" })}>
            Voltar para Minhas aulas
          </Link>
        </Card>
      </>
    );
  }
  const p = protection.data;
  if (!p) return <p className="text-sm text-fg-muted" role="status">Carregando aula…</p>;
  const lesson = lessons.data?.find((l) => l.id === id);
  const other = lesson ? (p.role === "teacher" ? lesson.student : lesson.teacher) : null;
  const meta = DELIVERY_META[p.delivery_status];
  return (
    <>
      <PageHeader
        title={lesson ? subjectName(lesson.subject) : "Aula"}
        description={`${lessonWhen(p.starts_at, p.ends_at)}${other?.display_name ? ` · ${p.role === "teacher" ? "Aluno" : "Professor"}: ${other.display_name}` : ""}`}
        actions={
          <Link to="/conta/aulas" className={buttonClasses({ variant: "ghost", size: "sm" })}>
            <ArrowLeftIcon className="h-4 w-4" /> Minhas aulas
          </Link>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]" data-testid="lesson-protection" data-status={p.delivery_status}>
        <div className="space-y-6">
          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-fg-strong">Status da aula</h2>
              <Badge tone={meta.tone} data-testid="delivery-status">{meta.label}</Badge>
            </div>
            <p className="mt-2 text-sm text-fg">{meta.description}</p>
            {p.outcome_reason && OUTCOME_LABELS[p.outcome_reason] && (
              <p className="mt-1 text-sm text-fg-muted">{OUTCOME_LABELS[p.outcome_reason]}</p>
            )}
            {p.resolution_justification && <p className="mt-1 text-sm text-fg-muted">Justificativa: {p.resolution_justification}</p>}
            <ol className="mt-4 space-y-2" aria-label="Etapas da aula">
              {protectionSteps(p).map((s) => (
                <li key={s.key} className="flex items-center gap-2 text-sm" aria-current={s.current ? "step" : undefined}>
                  {s.done ? (
                    <CheckCircleIcon className="h-4 w-4 text-success-text" aria-hidden />
                  ) : (
                    <ClockIcon className={`h-4 w-4 ${s.current ? "text-primary" : "text-fg-muted"}`} aria-hidden />
                  )}
                  <span className={s.done ? "text-fg-strong" : "text-fg-muted"}>{s.label}</span>
                  <span className="sr-only">{s.done ? "(concluída)" : s.current ? "(etapa atual)" : "(pendente)"}</span>
                </li>
              ))}
            </ol>
          </Card>
          <EntryCard p={p} meetUrl={lesson?.meet_url ?? null} />
          {p.actions.report_completion && <CompletionCard p={p} />}
          {p.actions.confirm_completion && <ConfirmCard p={p} />}
          {p.dispute && <DisputeCard p={p} />}
          {(p.actions.dispute || p.actions.report_absence) && <OpenDisputeCard p={p} />}
          {(p.actions.propose_reschedule || p.reschedule) && <RescheduleCard p={p} />}
          {p.notes && (p.notes.topics.length > 0 || p.notes.notes) && (
            <Card>
              <h2 className="font-semibold text-fg-strong">Tópicos abordados</h2>
              <p className="mt-1 text-xs text-fg-muted">Privado: visível só para você e para a outra parte da aula.</p>
              {p.notes.topics.length > 0 && (
                <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-fg">
                  {p.notes.topics.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              )}
              {p.notes.notes && <p className="mt-3 whitespace-pre-line text-sm text-fg">{p.notes.notes}</p>}
            </Card>
          )}
          <Card>
            <h2 className="font-semibold text-fg-strong">Histórico</h2>
            <ol className="mt-3 space-y-3" data-testid="protection-history">
              {p.events.map((e, i) => (
                <li key={`${e.created_at}-${i}`} className="text-sm">
                  <p className="font-medium text-fg-strong">{eventLabel(e)}</p>
                  <p className="text-fg-muted">
                    {actorLabel(e.actor_kind)} · {fmt(e.created_at)}
                  </p>
                </li>
              ))}
            </ol>
          </Card>
        </div>
        <aside className="space-y-6">
          <ProtectionExplainer p={p} />
          {p.earning && (
            <Card data-testid="lesson-earning">
              <h2 className="font-semibold text-fg-strong">Sua parcela desta aula</h2>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-fg-strong">{formatBRL(p.earning.amount_cents)}</p>
              <Badge className="mt-2" tone={EARNING_META[p.earning.state].tone}>
                {EARNING_META[p.earning.state].label}
              </Badge>
              <p className="mt-3 text-sm text-fg-muted">
                O valor creditado pelo Pix só fica disponível para saque depois que a aula é concluída e o prazo de contestação é respeitado.
              </p>
            </Card>
          )}
          <Card>
            <h2 className="font-semibold text-fg-strong">Registros de presença</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-fg-muted">Check-in do professor</dt><dd className="text-fg-strong">{fmt(p.teacher_checked_in_at)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-fg-muted">Check-in do aluno</dt><dd className="text-fg-strong">{fmt(p.student_checked_in_at)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-fg-muted">Conclusão informada</dt><dd className="text-fg-strong">{fmt(p.teacher_reported_at)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-fg-muted">Confirmação do aluno</dt><dd className="text-fg-strong">{fmt(p.student_confirmed_at)}</dd></div>
            </dl>
            <p className="mt-3 text-xs text-fg-muted">Horários registrados pelo servidor da EduSearch (Brasília). Não gravamos áudio nem vídeo.</p>
          </Card>
        </aside>
      </div>
    </>
  );
}

function ProtectionExplainer({ p }: { p: LessonProtection }) {
  return (
    <Card data-testid="protection-explainer">
      <div className="flex items-center gap-2">
        <ShieldIcon className="h-5 w-5 text-primary" aria-hidden />
        <h2 className="font-semibold text-fg-strong">Proteção de Aula EduSearch</h2>
      </div>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-fg">
        <li>O valor pago fica protegido até a aula ser realizada: o professor só pode sacar a parcela de aulas concluídas.</li>
        <li>
          Check-in a partir de {p.policy.early_checkin_minutes} min antes do início, com tolerância de {p.policy.checkin_tolerance_minutes} min de
          atraso. Abrir o link da chamada não comprova presença.
        </li>
        <li>
          Você pode contestar pelo app em até {p.policy.contest_window_hours} h após o fim da aula (prazo: {fmt(p.contest_deadline)}). Depois disso, fale com o
          suporte: esse prazo operacional não limita seus direitos como consumidor.
        </li>
        <li>Ausências e contestações são analisadas por uma pessoa da equipe EduSearch, nunca decididas automaticamente.</li>
      </ul>
    </Card>
  );
}

function useProtectionMutation<T = void>(lessonId: string, fn: (arg: T) => Promise<LessonProtection>, success: string) {
  const qc = useQueryClient();
  const uid = useAccountUid();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      qc.setQueryData(queryKeys.lessonProtection(uid, lessonId), data);
      void qc.invalidateQueries({ queryKey: queryKeys.lessons(uid) });
      void qc.invalidateQueries({ queryKey: queryKeys.lessonEarnings(uid) });
      toast({ tone: "success", title: success });
    },
    onError: (e) => toast({ tone: "error", title: "Não foi possível concluir", description: describeError(e) }),
  });
}

function EntryCard({ p, meetUrl }: { p: LessonProtection; meetUrl: string | null }) {
  const checkIn = useProtectionMutation(p.lesson_id, () => lessonProtectionApi.checkIn(p.lesson_id), "Check-in registrado");
  const mine = p.role === "teacher" ? p.teacher_checked_in_at : p.student_checked_in_at;
  const trusted = isTrustedMeetUrl(meetUrl);
  if (!["scheduled", "in_progress"].includes(p.delivery_status)) return null;
  return (
    <Card data-testid="entry-card">
      <h2 className="font-semibold text-fg-strong">Entrada na aula</h2>
      {mine ? (
        <p className="mt-2 text-sm text-fg">Seu check-in foi registrado às {fmt(mine)}.</p>
      ) : p.actions.check_in ? (
        <p className="mt-2 text-sm text-fg">Registre sua presença para proteger a aula. O horário é marcado pelo servidor.</p>
      ) : (
        <p className="mt-2 text-sm text-fg-muted">O check-in abre em {fmt(p.checkin_opens_at)}.</p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {p.actions.check_in && (
          <Button loading={checkIn.isPending} onClick={() => checkIn.mutate()} data-testid="check-in">
            Fazer check-in
          </Button>
        )}
        {trusted && (mine || !p.actions.check_in) && (
          <a href={meetUrl!} target="_blank" rel="noopener noreferrer" className={buttonClasses({ variant: mine ? "primary" : "secondary" })}>
            <VideoIcon className="h-4 w-4" /> Entrar no Meet <ExternalIcon className="h-3.5 w-3.5" />
            <span className="sr-only"> (abre em nova aba)</span>
          </a>
        )}
      </div>
    </Card>
  );
}

function CompletionCard({ p }: { p: LessonProtection }) {
  const [topics, setTopics] = useState("");
  const [notes, setNotes] = useState("");
  const report = useProtectionMutation(
    p.lesson_id,
    () => lessonProtectionApi.reportCompletion(p.lesson_id, { topics: parseTopics(topics), notes: notes.trim() || null }),
    "Conclusão informada. Aguardando a confirmação do aluno.",
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    report.mutate();
  };
  return (
    <Card>
      <form onSubmit={submit} data-testid="completion-form">
        <h2 className="font-semibold text-fg-strong">Informar conclusão da aula</h2>
        <p className="mt-1 text-sm text-fg-muted">Isso não libera o valor: o aluno confirma, ou a aula é concluída quando houver comprovação completa.</p>
        <Textarea className="mt-3" label="Tópicos abordados (um por linha)" rows={3} maxLength={2600} value={topics} onChange={(e) => setTopics(e.target.value)} />
        <Textarea className="mt-3" label="Anotações para o aluno (opcional)" rows={3} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Button className="mt-3" type="submit" loading={report.isPending}>
          Informar conclusão
        </Button>
      </form>
    </Card>
  );
}

function ConfirmCard({ p }: { p: LessonProtection }) {
  const [consent, setConsent] = useState(false);
  const confirm = useProtectionMutation(p.lesson_id, () => lessonProtectionApi.confirm(p.lesson_id, consent), "Aula confirmada. Obrigado!");
  return (
    <Card data-testid="confirm-card">
      <h2 className="font-semibold text-fg-strong">A aula aconteceu?</h2>
      <p className="mt-1 text-sm text-fg">Confirme só se a aula foi realizada. Se houve problema, use a contestação abaixo.</p>
      <Checkbox
        className="mt-3"
        checked={consent}
        onChange={(e) => setConsent(e.target.checked)}
        label="Autorizo usar os tópicos desta aula para gerar materiais de estudo personalizados no futuro (opcional)."
      />
      <Button className="mt-3" leftIcon={<CheckCircleIcon className="h-4 w-4" />} loading={confirm.isPending} onClick={() => confirm.mutate()} data-testid="confirm-lesson">
        Confirmar que a aula aconteceu
      </Button>
    </Card>
  );
}

function OpenDisputeCard({ p }: { p: LessonProtection }) {
  const absenceReasons = p.actions.report_absence ? disputeReasons(p.role, true) : [];
  const otherReasons = p.actions.dispute ? disputeReasons(p.role, false) : [];
  const reasons = [...absenceReasons, ...otherReasons];
  const [reason, setReason] = useState<DisputeReason>(reasons[0]);
  const [description, setDescription] = useState("");
  const open = useProtectionMutation(p.lesson_id, () => lessonProtectionApi.dispute(p.lesson_id, { reason, description: description.trim() }), "Contestação registrada");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    open.mutate();
  };
  return (
    <Card>
      <form onSubmit={submit} data-testid="dispute-form">
        <h2 className="font-semibold text-fg-strong">Algo deu errado?</h2>
        <p className="mt-1 text-sm text-fg-muted">
          A contestação bloqueia o valor do professor até a análise. Prazo pelo app: {hoursLeft(p.contest_deadline)} h restantes.
        </p>
        <Select
          className="mt-3"
          label="Motivo"
          options={reasons.map((r) => ({ value: r, label: reasonLabel(r) }))}
          value={reason}
          onChange={(e) => setReason(e.target.value as DisputeReason)}
        />
        <Textarea className="mt-3" label="Descreva o ocorrido" required minLength={10} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
        <Button className="mt-3" type="submit" variant="secondary" loading={open.isPending} disabled={description.trim().length < 10}>
          Enviar contestação
        </Button>
      </form>
    </Card>
  );
}

function DisputeCard({ p }: { p: LessonProtection }) {
  const d = p.dispute!;
  const [statement, setStatement] = useState("");
  const respond = useProtectionMutation(p.lesson_id, () => lessonProtectionApi.respond(p.lesson_id, statement.trim()), "Resposta registrada");
  return (
    <Card data-testid="dispute-card">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-fg-strong">Contestação</h2>
        <Badge tone={d.status === "open" ? "warning" : "success"}>{d.status === "open" ? "Em análise" : "Resolvida"}</Badge>
      </div>
      <p className="mt-2 text-sm text-fg-strong">{reasonLabel(d.reason)}</p>
      <p className="mt-1 text-sm text-fg">
        {d.opened_by_role === "student" ? "Aluno" : "Professor"}: {d.description}
      </p>
      {d.counter_statement && (
        <p className="mt-2 text-sm text-fg">
          {d.opened_by_role === "student" ? "Professor" : "Aluno"}: {d.counter_statement}
        </p>
      )}
      {d.resolution_justification && <p className="mt-2 text-sm text-fg-muted">Resolução: {d.resolution_justification}</p>}
      {p.actions.respond_dispute && (
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            respond.mutate();
          }}
        >
          <Textarea label="Sua versão do ocorrido" required minLength={10} maxLength={1000} value={statement} onChange={(e) => setStatement(e.target.value)} />
          <Button className="mt-3" type="submit" variant="secondary" loading={respond.isPending} disabled={statement.trim().length < 10}>
            Enviar resposta
          </Button>
        </form>
      )}
    </Card>
  );
}

function RescheduleCard({ p }: { p: LessonProtection }) {
  const [when, setWhen] = useState("");
  // Horário de Brasília (sem horário de verão desde 2019).
  const propose = useProtectionMutation(p.lesson_id, () => lessonProtectionApi.proposeReschedule(p.lesson_id, `${when}:00-03:00`), "Novo horário proposto");
  const answer = useProtectionMutation(p.lesson_id, (accept: boolean) => lessonProtectionApi.answerReschedule(p.lesson_id, p.reschedule!.id, accept), "Resposta registrada");
  return (
    <Card data-testid="reschedule-card">
      <h2 className="font-semibold text-fg-strong">Reagendamento</h2>
      {p.reschedule ? (
        <>
          <p className="mt-2 text-sm text-fg">
            {p.reschedule.proposed_by_role === p.role ? "Você propôs" : `${p.reschedule.proposed_by_role === "student" ? "O aluno" : "O professor"} propôs`}{" "}
            {lessonWhen(p.reschedule.new_starts_at, p.reschedule.new_ends_at)}.
          </p>
          {p.reschedule.can_answer && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button loading={answer.isPending} onClick={() => answer.mutate(true)}>
                Aceitar novo horário
              </Button>
              <Button variant="ghost" onClick={() => answer.mutate(false)}>
                Recusar
              </Button>
            </div>
          )}
        </>
      ) : (
        <p className="mt-2 text-sm text-fg-muted">Combine um novo horário: a outra parte precisa aceitar. Mesma duração, dentro da disponibilidade do professor.</p>
      )}
      {p.actions.propose_reschedule && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            propose.mutate();
          }}
        >
          <Input label="Novo horário (Brasília)" type="datetime-local" required value={when} onChange={(e) => setWhen(e.target.value)} />
          <Button type="submit" variant="secondary" loading={propose.isPending} disabled={!when}>
            Propor horário
          </Button>
        </form>
      )}
    </Card>
  );
}
