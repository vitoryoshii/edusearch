import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookIcon, Button, Card, Checkbox, Input, TrashIcon, buttonClasses, useToast } from "@edusearch/ui";
import { hasRole, useServerMe } from "../../app/account";
import { PageHeader } from "../../components/PageHeader";
import { describeError } from "../../lib/api/client";
import { learningApi, type Learning } from "../../lib/api/learning";
import { FEATURES } from "../../lib/features";
import { useAccountUid } from "../../lib/query/hooks";

const PERIOD = { manha: "Manhã", tarde: "Tarde", noite: "Noite" } as const;
const WEEKDAY: Record<string, string> = { seg: "Segunda", ter: "Terça", qua: "Quarta", qui: "Quinta", sex: "Sexta", sab: "Sábado", dom: "Domingo" };
const dateFmt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" });
const dateTimeFmt = new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const hours = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}` : `${min} min`);

/** Área de estudos (Learning Space V1): só aulas concluídas e dados cadastrados pelo próprio aluno. */
export default function LearningSpace() {
  const me = useServerMe();
  const uid = useAccountUid();
  const key = ["edusearch", "user", uid, "learning"];
  const learning = useQuery({ queryKey: key, queryFn: ({ signal }) => learningApi.get(signal), enabled: !!uid });
  if (!me) return null;
  if (FEATURES.scheduling === "off" || !hasRole(me, "student")) return <Navigate to="/conta" replace />;

  const data = learning.data;
  return (
    <>
      <PageHeader
        title="Meus estudos"
        description="Tópicos das aulas concluídas, anotações do professor, seu checklist e um cronograma com base nos dias que você escolheu."
      />
      {learning.error ? (
        <p className="text-sm text-danger-text">{describeError(learning.error)}</p>
      ) : !data ? (
        <p className="text-sm text-fg-muted" role="status">Carregando estudos…</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]" data-testid="learning-space">
          <div className="space-y-6">
            <Progress data={data} />
            <Checklist data={data} queryKey={key} />
            <History data={data} />
          </div>
          <aside className="space-y-6">
            <Card>
              <h2 className="font-semibold text-fg-strong">Seu objetivo</h2>
              <p className="mt-2 text-sm text-fg">{data.goal ?? "Você ainda não informou um objetivo."}</p>
              <Link to="/conta/perfil" className={buttonClasses({ variant: "ghost", size: "sm", className: "mt-2" })}>
                Editar no perfil
              </Link>
            </Card>
            <Plan data={data} />
          </aside>
        </div>
      )}
    </>
  );
}

function Progress({ data }: { data: Learning }) {
  const p = data.progress;
  const stats = [
    ["Aulas concluídas", String(p.lessons_completed)],
    ["Tempo de aula", hours(p.minutes_studied)],
    ["Tópicos estudados", String(p.distinct_topics)],
    ["Checklist", `${p.items_done} de ${p.items_total}`],
  ];
  return (
    <Card data-testid="learning-progress">
      <h2 className="font-semibold text-fg-strong">Progresso</h2>
      <p className="mt-1 text-xs text-fg-muted">Contagens reais: só aulas confirmadas como concluídas e itens que você marcou.</p>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-line p-3">
            <dt className="text-xs text-fg-muted">{label}</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-fg-strong">{value}</dd>
          </div>
        ))}
      </dl>
      {p.by_subject.length > 0 && (
        <ul className="mt-4 space-y-2 text-sm">
          {p.by_subject.map((s) => (
            <li key={s.subject}>
              <span className="font-medium text-fg-strong">{s.subject_name}</span>
              <span className="text-fg-muted"> · {s.lessons_completed} aula(s) · {hours(s.minutes_studied)}</span>
              {s.topics.length > 0 && <span className="block text-fg">{s.topics.join(" · ")}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Checklist({ data, queryKey }: { data: Learning; queryKey: unknown[] }) {
  const [title, setTitle] = useState("");
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => void qc.invalidateQueries({ queryKey });
  const fail = (e: unknown) => toast({ tone: "error", title: "Não foi possível concluir", description: describeError(e) });
  const add = useMutation({ mutationFn: () => learningApi.addItem({ title: title.trim() }), onSuccess: () => (setTitle(""), refresh()), onError: fail });
  const toggle = useMutation({ mutationFn: ({ id, done }: { id: string; done: boolean }) => learningApi.setDone(id, done), onSuccess: refresh, onError: fail });
  const remove = useMutation({ mutationFn: (id: string) => learningApi.remove(id), onSuccess: refresh, onError: fail });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim().length >= 2) add.mutate();
  };
  const topics = [...new Set(data.completed.flatMap((c) => c.topics))].filter((t) => !data.items.some((i) => i.title === `Revisar: ${t}`));
  return (
    <Card data-testid="learning-checklist">
      <h2 className="font-semibold text-fg-strong">Checklist de estudos</h2>
      <form onSubmit={submit} className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
        <Input label="Novo item" className="min-w-0 flex-1" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
        <Button type="submit" variant="secondary" loading={add.isPending} disabled={title.trim().length < 2}>
          Adicionar
        </Button>
      </form>
      {topics.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2" aria-label="Adicionar tópicos das aulas ao checklist">
          {topics.slice(0, 6).map((t) => (
            <Button key={t} size="sm" variant="ghost" onClick={() => learningApi.addItem({ title: `Revisar: ${t}` }).then(refresh, fail)}>
              + Revisar {t}
            </Button>
          ))}
        </div>
      )}
      {data.items.length === 0 ? (
        <p className="mt-3 text-sm text-fg-muted">Nenhum item ainda. Adicione o que você quer estudar.</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {data.items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 py-2" data-testid="study-item" data-done={item.done}>
              <Checkbox label={item.title} checked={item.done} onChange={(e) => toggle.mutate({ id: item.id, done: e.target.checked })} />
              <Button size="sm" variant="ghost" aria-label={`Remover ${item.title}`} onClick={() => remove.mutate(item.id)}>
                <TrashIcon className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function History({ data }: { data: Learning }) {
  return (
    <Card data-testid="learning-history">
      <h2 className="font-semibold text-fg-strong">Aulas concluídas</h2>
      {data.completed.length === 0 ? (
        <p className="mt-2 text-sm text-fg-muted">
          Quando uma aula for confirmada como concluída, os tópicos e as anotações do professor aparecem aqui. Nada é gerado automaticamente.
        </p>
      ) : (
        <ol className="mt-3 space-y-4">
          {data.completed.map((c) => (
            <li key={c.lesson_id} className="rounded-lg border border-line p-3">
              <p className="font-medium text-fg-strong">
                {c.subject_name} <span className="font-normal text-fg-muted">· {dateFmt.format(new Date(c.starts_at))}{c.teacher_name ? ` · ${c.teacher_name}` : ""}</span>
              </p>
              {c.topics.length > 0 ? (
                <ul className="mt-2 flex flex-wrap gap-2" aria-label="Tópicos abordados">
                  {c.topics.map((t) => (
                    <li key={t} className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs text-fg">{t}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-xs text-fg-muted">O professor não registrou tópicos.</p>
              )}
              {c.teacher_notes && <p className="mt-2 whitespace-pre-line text-sm text-fg">Anotações do professor: {c.teacher_notes}</p>}
              <Link to={`/conta/aulas/${c.lesson_id}`} className={buttonClasses({ variant: "ghost", size: "sm", className: "mt-2" })}>
                Ver aula
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function Plan({ data }: { data: Learning }) {
  return (
    <Card data-testid="learning-plan">
      <div className="flex items-center gap-2">
        <BookIcon className="h-5 w-5 text-primary" aria-hidden />
        <h2 className="font-semibold text-fg-strong">Próximos 7 dias</h2>
      </div>
      {data.upcoming.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {data.upcoming.slice(0, 3).map((u) => (
            <li key={u.lesson_id}>
              <span className="font-medium text-fg-strong">Aula de {u.subject_name}</span>
              <span className="text-fg-muted"> · {dateTimeFmt.format(new Date(u.starts_at))}</span>
            </li>
          ))}
        </ul>
      )}
      {data.plan.length === 0 ? (
        <p className="mt-3 text-sm text-fg-muted">
          Informe no perfil os dias e períodos em que você pode estudar para montarmos um cronograma.
        </p>
      ) : (
        <ul className="mt-3 space-y-2 text-sm" aria-label="Cronograma de estudos">
          {data.plan.map((b) => (
            <li key={`${b.day}-${b.period}`}>
              <span className="font-medium text-fg-strong">
                {WEEKDAY[b.weekday]} ({dateFmt.format(new Date(`${b.day}T12:00:00-03:00`))}) · {PERIOD[b.period]}
              </span>
              <span className="block text-fg">{b.focus}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
