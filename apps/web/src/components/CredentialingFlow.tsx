/**
 * Peças da jornada de credenciamento (Trust Engine V2), compartilhadas pela página
 * /conta/credenciamento e pela etapa "Verificação de formação" do cadastro de professor.
 * Um único fluxo: mesmas rotas, mesmo bucket privado, mesmas regras do servidor.
 */
import { useId, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  Button,
  Card,
  CheckCircleIcon,
  Checkbox,
  Input,
  Select,
  ShieldIcon,
  Textarea,
  buttonClasses,
  useToast,
} from "@edusearch/ui";
import { ApiError, describeError } from "../lib/api/client";
import {
  credentialingApi,
  type DocumentKind,
  type Progress,
  type Verification,
  type VerificationPayload,
} from "../lib/api/credentialing";
import {
  RESULT_META,
  STATUS_META,
  TEACHER_TERMS_VERSION,
  documentBadge,
  hasRequiredDocuments,
  journeySteps,
  latestDocument,
  reasonText,
  requirementLabel,
  validateFile,
  type CredentialStatus,
} from "../lib/credentialing";
import { LegalLinks } from "./LegalLinks";
import { queryKeys } from "../lib/query/keys";

const QUALIFICATIONS = [
  { value: "graduated", label: "Graduado(a)" },
  { value: "specialist", label: "Especialista / pós-graduado(a)" },
  { value: "university_student", label: "Estudante universitário(a)" },
  { value: "tutor", label: "Tutor(a) / monitor(a)" },
] as const;

const DOCUMENTS: { kind: DocumentKind; label: string; hint: string; required: boolean }[] = [
  { kind: "identity", label: "Documento de identidade", hint: "RG, CNH ou passaporte. PDF, PNG ou JPEG, até 10 MiB.", required: true },
  { kind: "academic_proof", label: "Diploma, certificado ou comprovante de matrícula", hint: "PDF sem senha, PNG ou JPEG, até 10 MiB.", required: true },
  { kind: "curriculum", label: "Currículo (opcional)", hint: "PDF, até 10 MiB.", required: false },
];

function notFound(error: unknown) {
  return error instanceof ApiError && error.status === 404;
}

/** Dossiê e progresso do próprio professor. 404 = ainda não iniciado (não é erro). */
export function useCredentialing(uid: string, enabled: boolean) {
  const verification = useQuery({
    queryKey: queryKeys.credential(uid),
    queryFn: ({ signal }) => credentialingApi.get(signal).catch((e) => (notFound(e) ? null : Promise.reject(e))),
    enabled: !!uid && enabled,
  });
  const progress = useQuery({
    queryKey: queryKeys.credentialProgress(uid),
    queryFn: ({ signal }) => credentialingApi.progress(signal).catch((e) => (notFound(e) ? null : Promise.reject(e))),
    enabled: !!uid && enabled,
    // Atualiza enquanto a validação automática está na fila; sem percentuais estimados.
    refetchInterval: (q) => ((q.state.data as Progress | null | undefined)?.processing ? 15_000 : false),
  });
  const status: CredentialStatus | null = verification.data?.status ?? null;
  const documents = progress.data?.documents ?? [];
  return { verification, progress, status, documents };
}

/** Situação atual com as etapas derivadas só do estado real. */
export function CredentialStatusCard({ status, progress }: { status: CredentialStatus | null; progress: Progress | null | undefined }) {
  const documents = progress?.documents ?? [];
  const steps = journeySteps(status, hasRequiredDocuments(documents));
  const meta = status ? STATUS_META[status] : STATUS_META.draft;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <ShieldIcon className="h-6 w-6 text-primary" />
        <h2 className="font-semibold text-fg-strong">Situação</h2>
        <Badge tone={meta.tone} data-testid="credential-status">{status ? meta.label : "Não iniciado"}</Badge>
        {progress?.processing && <Badge tone="primary">Validação na fila</Badge>}
      </div>
      <p className="mt-2 text-sm text-fg">{meta.description}</p>
      {progress?.review_reason && status !== "approved" && (
        <p className="mt-1 text-sm text-fg-muted">{reasonText(progress.review_reason)}</p>
      )}
      <ol className="mt-4 grid gap-2 sm:grid-cols-4" aria-label="Etapas do credenciamento">
        {steps.map((s, i) => (
          <li key={s.key} className="flex items-center gap-2 text-sm" data-done={s.done}>
            {s.done ? (
              <CheckCircleIcon className="h-5 w-5 text-success" />
            ) : (
              <span className="grid h-5 w-5 place-items-center rounded-full border border-line text-xs text-fg-muted">{i + 1}</span>
            )}
            <span className={s.done ? "text-fg-strong" : "text-fg-muted"}>{s.label}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/**
 * Finalidade e tratamento dos documentos. O texto repete compromissos já publicados na Política de
 * Privacidade e nos Termos do Professor (armazenamento privado, acesso restrito, nada enviado a IA);
 * não cria prazos nem promessas novas.
 */
export function DocumentPrivacyNotice() {
  return (
    <div className="flex items-start gap-3 rounded-card border border-line bg-surface p-5 text-sm" data-testid="documents-privacy">
      <ShieldIcon className="mt-0.5 h-5 w-5 shrink-0 text-link" />
      <div className="space-y-2 leading-relaxed text-fg">
        <p className="font-semibold text-fg-strong">Como seus documentos são tratados</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Servem somente para confirmar sua identidade e sua formação no credenciamento.</li>
          <li>Ficam em armazenamento privado, com acesso restrito, e nunca aparecem no perfil público.</li>
          <li>A confirmação é feita por pessoas da equipe de credenciamento, com base em fontes verificáveis. Nenhum documento é enviado a serviços de inteligência artificial.</li>
          <li>Enviar arquivos não aprova nem publica seu perfil: ele só aparece nas buscas depois do credenciamento aprovado.</li>
        </ul>
        <LegalLinks flow="credentialing" lead="Detalhes em" className="text-xs leading-relaxed text-fg-muted" />
      </div>
    </div>
  );
}

function useRefresh(uid: string) {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.credential(uid) }),
      client.invalidateQueries({ queryKey: queryKeys.credentialProgress(uid) }),
      client.invalidateQueries({ queryKey: queryKeys.me(uid) }),
    ]);
}

export function DossierForm({ initial, uid }: { initial: Verification | null; uid: string }) {
  const titleId = useId();
  const toast = useToast();
  const refresh = useRefresh(uid);
  const [form, setForm] = useState({
    qualification_kind: initial?.qualification_kind ?? "graduated",
    birth_date: "",
    institution: initial?.institution ?? "",
    qualification: initial?.qualification ?? "",
    professional_experience: "",
    curriculum_summary: "",
    financial_tax_id_kind: "cpf" as "cpf" | "cnpj",
    financial_tax_id_last4: "",
    terms: false,
  });
  const save = useMutation({
    mutationFn: (body: VerificationPayload) => credentialingApi.save(body),
    onSuccess: async () => {
      toast({ tone: "success", title: "Dados salvos", description: "Agora envie seus documentos." });
      await refresh();
    },
    onError: (e) => toast({ tone: "error", title: "Não foi possível salvar", description: describeError(e) }),
  });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({
      qualification_kind: form.qualification_kind,
      birth_date: form.birth_date,
      institution: form.institution,
      qualification: form.qualification,
      professional_experience: form.professional_experience,
      curriculum_summary: form.curriculum_summary,
      financial_tax_id_kind: form.financial_tax_id_kind,
      financial_tax_id_last4: form.financial_tax_id_last4,
      terms_version: TEACHER_TERMS_VERSION,
    });
  };
  return (
    <Card aria-labelledby={`${titleId}-dados`}>
      <form onSubmit={onSubmit} data-testid="dossier-form">
      <h2 id={`${titleId}-dados`} className="font-semibold text-fg-strong">Dados profissionais e formação</h2>
      <p className="mt-1 text-sm text-fg-muted">
        {initial ? "Por segurança, dados sensíveis não são exibidos de volta: preencha-os novamente para atualizar." : "Usados somente para validar seu credenciamento."}
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Select label="Formação" required options={QUALIFICATIONS} value={form.qualification_kind} onChange={set("qualification_kind")} />
        <Input label="Data de nascimento" type="date" required value={form.birth_date} onChange={set("birth_date")} />
        <Input label="Instituição de ensino" required minLength={2} maxLength={160} value={form.institution} onChange={set("institution")} />
        <Input label="Curso / titulação" required minLength={2} maxLength={200} value={form.qualification} onChange={set("qualification")} />
        <Textarea
          className="sm:col-span-2"
          label="Experiência profissional"
          required
          minLength={10}
          maxLength={2000}
          value={form.professional_experience}
          onChange={set("professional_experience")}
        />
        <Textarea
          className="sm:col-span-2"
          label="Resumo do currículo"
          required
          minLength={10}
          maxLength={4000}
          value={form.curriculum_summary}
          onChange={set("curriculum_summary")}
        />
        <Select
          label="Documento fiscal"
          options={[{ value: "cpf", label: "CPF" }, { value: "cnpj", label: "CNPJ" }]}
          value={form.financial_tax_id_kind}
          onChange={set("financial_tax_id_kind")}
        />
        <Input
          label="Últimos 4 dígitos"
          hint="Não comprova identidade; serve apenas para conferência."
          required
          inputMode="numeric"
          pattern="[0-9]{4}"
          maxLength={4}
          value={form.financial_tax_id_last4}
          onChange={set("financial_tax_id_last4")}
        />
      </div>
      <Checkbox
        className="mt-4"
        required
        checked={form.terms}
        onChange={(e) => setForm((f) => ({ ...f, terms: e.target.checked }))}
        label={`Declaro que as informações são verdadeiras e aceito os termos profissionais (versão ${TEACHER_TERMS_VERSION}).`}
      />
      <LegalLinks flow="teacher" lead="Leia antes de aceitar:" className="mt-2 pl-8 text-xs leading-relaxed text-fg-muted" />
      <div className="mt-4">
        <Button type="submit" loading={save.isPending} disabled={!form.terms}>Salvar dados</Button>
      </div>
      </form>
    </Card>
  );
}

export function DocumentsCard({ uid, documents }: { uid: string; documents: Progress["documents"] }) {
  const toast = useToast();
  const refresh = useRefresh(uid);
  const ids = useId();
  const [busy, setBusy] = useState<DocumentKind | null>(null);
  // Erro visível ao lado do documento (role=alert), além do aviso flutuante.
  const [errors, setErrors] = useState<Partial<Record<DocumentKind, string>>>({});
  const fail = (kind: DocumentKind, title: string, description: string) => {
    setErrors((e) => ({ ...e, [kind]: description }));
    toast({ tone: "error", title, description });
  };
  const upload = async (kind: DocumentKind, file: File | undefined) => {
    if (!file) return;
    setErrors((e) => ({ ...e, [kind]: undefined }));
    const invalid = validateFile(file);
    if (invalid) return fail(kind, "Arquivo não aceito", invalid);
    setBusy(kind);
    try {
      await credentialingApi.upload(uid, kind, file);
      toast({ tone: "success", title: "Documento recebido para análise" });
      await refresh();
    } catch (e) {
      fail(kind, "Documento não registrado", e instanceof ApiError ? describeError(e) : (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card aria-labelledby={`${ids}-titulo`} data-testid="documents-card">
      <h2 id={`${ids}-titulo`} className="font-semibold text-fg-strong">Documentos</h2>
      <p className="mt-1 text-sm text-fg-muted">
        Conferimos o conteúdo real de cada arquivo (tipo, integridade e duplicidade). Ao reenviar, a nova versão substitui a anterior, que deixa de valer como comprovação.
      </p>
      <ul className="mt-4 divide-y divide-line">
        {DOCUMENTS.map((d) => {
          const latest = latestDocument(documents, d.kind);
          const badge = documentBadge(latest);
          const hint = `${ids}-${d.kind}-dica`;
          const error = errors[d.kind];
          return (
            <li key={d.kind} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between" data-kind={d.kind} data-state={latest ? latest.status : "missing"}>
              <div className="min-w-0">
                <p className="font-medium text-fg-strong">{d.label}</p>
                <p id={hint} className="text-sm text-fg-muted">{d.hint}</p>
                {latest?.status === "rejected" && (
                  <p className="text-sm text-danger-text">Recusado: {reasonText(latest.review_reason) || "envie um novo arquivo."}</p>
                )}
                {error && (
                  <p role="alert" className="text-sm text-danger-text" data-testid={`upload-error-${d.kind}`}>{error}</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {/* Inspeção técnica do arquivo não é verificação de identidade/formação: só a
                    decisão de credenciamento marca o documento como aceito. */}
                <Badge tone={badge.tone}>{badge.label}</Badge>
                <label className={buttonClasses({ variant: "secondary", size: "sm", className: "cursor-pointer focus-within:ring-2 focus-within:ring-primary" })}>
                  {busy === d.kind ? "Enviando…" : latest ? "Reenviar" : "Enviar arquivo"}
                  <span className="sr-only">: {d.label}</span>
                  <input
                    type="file"
                    className="sr-only"
                    accept="application/pdf,image/png,image/jpeg"
                    disabled={busy !== null}
                    aria-describedby={hint}
                    data-testid={`upload-${d.kind}`}
                    onChange={(e) => {
                      void upload(d.kind, e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function SubmitCard({ uid, ready }: { uid: string; ready: boolean }) {
  const toast = useToast();
  const refresh = useRefresh(uid);
  const submit = useMutation({
    mutationFn: () => credentialingApi.submit(),
    onSuccess: async () => {
      toast({ tone: "success", title: "Enviado para validação", description: "Você receberá um e-mail com o resultado." });
      await refresh();
    },
    onError: (e) => toast({ tone: "error", title: "Não foi possível enviar", description: describeError(e) }),
  });
  return (
    <Card>
      <h2 className="font-semibold text-fg-strong">Enviar para validação</h2>
      <p className="mt-1 text-sm text-fg-muted">
        {ready
          ? "Tudo pronto. Os arquivos passam por verificação técnica automática e a identidade e a formação são confirmadas pela equipe de credenciamento. A aprovação só ocorre quando todos os requisitos forem comprovados."
          : "Envie a identidade e o comprovante acadêmico para continuar."}
      </p>
      <Button className="mt-4" onClick={() => submit.mutate()} loading={submit.isPending} disabled={!ready} data-testid="submit-credential">
        Enviar para validação
      </Button>
    </Card>
  );
}

export function EvidenceCard({ progress }: { progress: Progress }) {
  const titleId = useId();
  const mandatory = progress.evidence.filter((e) => e.mandatory);
  const other = progress.evidence.filter((e) => !e.mandatory);
  const row = (e: Progress["evidence"][number]) => (
    <li key={e.requirement} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between" data-requirement={e.requirement} data-result={e.result}>
      <div className="min-w-0">
        <p className="font-medium text-fg-strong">{requirementLabel(e.requirement)}</p>
        {e.result !== "passed" && <p className="text-sm text-fg-muted">{reasonText(e.reason_code)}</p>}
      </div>
      <Badge tone={RESULT_META[e.result].tone}>{RESULT_META[e.result].label}</Badge>
    </li>
  );
  return (
    <Card aria-labelledby={`${titleId}-evid`} data-testid="evidence-card">
      <h2 id={`${titleId}-evid`} className="font-semibold text-fg-strong">Resultado das verificações</h2>
      {progress.decision && (
        <p className="mt-1 text-sm text-fg-muted">
          Decisão {progress.decision.actor_kind === "service" ? "automática" : "de revisão humana"} em{" "}
          {new Date(progress.decision.decided_at).toLocaleString("pt-BR")}.
        </p>
      )}
      <h3 className="mt-4 text-sm font-semibold text-fg-strong">Obrigatórios</h3>
      <ul className="divide-y divide-line">{mandatory.map(row)}</ul>
      {other.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-semibold text-fg-strong">Informativos</h3>
          <ul className="divide-y divide-line">{other.map(row)}</ul>
        </>
      )}
    </Card>
  );
}

export function ContestCard({ uid, progress }: { uid: string; progress: Progress }) {
  const toast = useToast();
  const refresh = useRefresh(uid);
  const [reason, setReason] = useState("");
  const contest = useMutation({
    mutationFn: () => credentialingApi.contest(reason),
    onSuccess: async () => {
      toast({ tone: "success", title: "Contestação enviada", description: "A equipe vai revisar e você será avisado." });
      setReason("");
      await refresh();
    },
    onError: (e) => toast({ tone: "error", title: "Não foi possível contestar", description: describeError(e) }),
  });
  if (progress.contestation?.status === "open") {
    return (
      <Card data-testid="contest-open">
        <h2 className="font-semibold text-fg-strong">Contestação em análise</h2>
        <p className="mt-1 text-sm text-fg-muted">Enviada em {new Date(progress.contestation.created_at).toLocaleString("pt-BR")}.</p>
      </Card>
    );
  }
  if (!progress.decision?.contestable) return null;
  return (
    <Card>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); contest.mutate(); }} data-testid="contest-form">
      <h2 className="font-semibold text-fg-strong">Discorda da decisão?</h2>
      <p className="mt-1 text-sm text-fg-muted">Explique o motivo. Uma pessoa da equipe revisará; a revisão não dispensa a comprovação dos requisitos.</p>
      <Textarea className="mt-3" label="Motivo da contestação" required minLength={20} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button className="mt-3" type="submit" variant="secondary" loading={contest.isPending} disabled={reason.trim().length < 20}>
        Enviar contestação
      </Button>
      </form>
    </Card>
  );
}
