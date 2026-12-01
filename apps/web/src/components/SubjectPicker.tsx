import { useId, useMemo, useState, type FormEvent } from "react";
import { Badge, Button, Chip, ChevronDownIcon, CloseIcon, Input, PlusIcon, Select, Spinner, cn, useToast } from "@edusearch/ui";
import type { Option } from "../app/onboarding-data";
import { MAX_SUBJECTS, filterCategories, groupSpecialties, toggleLevel, toggleSpecialty, toggleSubject, type PickerState } from "../lib/academic";
import { academicApi, type AcademicCategory, type AcademicSpecialty, type AcademicSubject } from "../lib/api/academic";
import { ApiError, describeError } from "../lib/api/client";
import type { Level } from "../lib/api/types";
import { LEVEL_LABELS } from "../lib/format";
import { CATEGORY_PAGE, useAcademicTreeQuery, useCategorySubjectsQuery, useSpecialtiesQuery } from "../lib/query/hooks";
import { SubjectCombobox } from "./SubjectCombobox";

type Props = {
  /** Catálogo oficial da API (padrão). false só em demonstração/desenvolvimento sem API. */
  server: boolean;
  /** Sugestões de disciplina exigem sessão real (modo servidor). */
  canSuggest?: boolean;
  /** Catálogo provisório (prévia) e nomes já conhecidos (/v1/subjects). */
  fallback: Option[];
  value: PickerState;
  onChange: (next: PickerState) => void;
  /** Professor: níveis e especialidades por disciplina. Aluno: só disciplinas. */
  mode: "teacher" | "student";
  label: string;
  hint?: string;
};

/**
 * Seletor de disciplinas do Catálogo Acadêmico, compacto e mobile-first:
 * 1. escolhidas no topo (contador, remoção e, para professor, níveis e especialidades de cada uma);
 * 2. autocomplete (nome, sinônimo, especialidade ou categoria, sem acentos);
 * 3. categorias recolhidas, carregadas sob demanda e paginadas — suporta milhares de disciplinas;
 * 4. sugestão de disciplina nova.
 * Escolher NÃO credencia: a verificação continua sendo do servidor (Trust Engine).
 */
export function SubjectPicker({ server, canSuggest = server, fallback, value, onChange, mode, label, hint }: Props) {
  const id = useId();
  const [browse, setBrowse] = useState(false);
  const [suggest, setSuggest] = useState<string | null>(null);
  const [names, setNames] = useState<Map<string, string>>(() => new Map(fallback.map((o) => [o.value, o.label])));
  const tree = useAcademicTreeQuery(server);
  const specialties = useSpecialtiesQuery(value.subjects, server && mode === "teacher");
  const specialtyItems = specialties.data?.items ?? [];
  const specialtyIndex = useMemo(() => new Map(specialtyItems.map((s) => [s.slug, s.subject])), [specialtyItems]);
  const levels: { code: Level; name: string }[] =
    tree.data?.levels ?? (Object.keys(LEVEL_LABELS) as Level[]).map((code) => ({ code, name: LEVEL_LABELS[code] }));

  const full = value.subjects.length >= MAX_SUBJECTS;
  const nameOf = (slug: string) => names.get(slug) ?? fallback.find((o) => o.value === slug)?.label ?? slug;
  const remember = (s: AcademicSubject) => setNames((m) => (m.get(s.slug) === s.name ? m : new Map(m).set(s.slug, s.name)));
  const toggle = (s: AcademicSubject) => {
    remember(s);
    onChange(toggleSubject(value, s.slug, specialtyIndex));
  };
  const groups = groupSpecialties(specialtyItems, value.subjects);

  return (
    <div className="min-w-0 space-y-4" role="group" aria-labelledby={`${id}-l`} aria-describedby={hint ? `${id}-h` : undefined} data-testid={`subject-picker-${mode}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p id={`${id}-l`} className="text-sm font-medium text-fg-strong">
            {label}
          </p>
          {hint && (
            <p id={`${id}-h`} className="mt-0.5 text-sm text-fg-muted">
              {hint}
            </p>
          )}
        </div>
        <span className="shrink-0" data-testid="picker-count" aria-live="polite">
          <Badge tone={value.subjects.length ? "primary" : "neutral"}>
            {value.subjects.length} de {MAX_SUBJECTS}
            <span className="sr-only"> disciplinas escolhidas</span>
          </Badge>
        </span>
      </div>

      {/* 1. Escolhidas no topo */}
      {value.subjects.length === 0 ? (
        <p className="rounded-card border border-dashed border-line-strong px-4 py-3 text-sm text-fg-muted" data-testid="picker-empty-selection">
          Nenhuma disciplina escolhida. Busque abaixo ou navegue pelas categorias.
        </p>
      ) : (
        <ul className="space-y-2" data-testid="picker-selected" aria-label="Disciplinas escolhidas">
          {value.subjects.map((slug) => (
            <SelectedSubject
              key={slug}
              slug={slug}
              name={nameOf(slug)}
              mode={mode}
              server={server}
              levels={levels}
              value={value}
              specialtyItems={groups.bySubject.find((g) => g.subject === slug)?.items ?? []}
              specialtiesState={specialties}
              onChange={onChange}
              onRemove={() => onChange(toggleSubject(value, slug, specialtyIndex))}
            />
          ))}
        </ul>
      )}

      {/* 2. Autocomplete */}
      <SubjectCombobox
        label="Buscar disciplina"
        hint="Sem acentos, por sinônimo (“Cálculo I”, “Golang”), especialidade (“TOEFL”) ou categoria."
        server={server}
        fallback={fallback}
        isSelected={(slug) => value.subjects.includes(slug)}
        onPick={toggle}
        blockedReason={full ? `Limite de ${MAX_SUBJECTS} disciplinas atingido: remova uma para escolher outra.` : null}
        empty={(term) =>
          canSuggest ? (
            <Button className="mt-2" size="sm" variant="secondary" leftIcon={<PlusIcon className="h-4 w-4" />} onClick={() => setSuggest(term)}>
              Sugerir “{term}”
            </Button>
          ) : null
        }
        testId="picker-search"
      />

      {/* 3. Categorias, recolhidas e carregadas sob demanda */}
      <div>
        <button
          type="button"
          aria-expanded={browse}
          aria-controls={`${id}-browse`}
          onClick={() => setBrowse((v) => !v)}
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-link underline-offset-4 hover:underline"
          data-testid="picker-browse-toggle"
        >
          <ChevronDownIcon className={cn("h-4 w-4 transition-transform", browse && "rotate-180")} />
          {browse ? "Ocultar categorias" : "Navegar por categorias"}
        </button>
        {browse && (
          <div id={`${id}-browse`} className="mt-2">
            <CategoryBrowser server={server} tree={tree} fallback={fallback} selected={value.subjects} full={full} onToggle={toggle} />
          </div>
        )}
      </div>

      {/* Especialidades gerais (professor) */}
      {mode === "teacher" && server && value.subjects.length > 0 && groups.general.length > 0 && (
        <div role="group" aria-labelledby={`${id}-general`} data-testid="picker-general-specialties">
          <p id={`${id}-general`} className="text-xs font-medium text-fg-muted">
            Especialidades gerais (opcional)
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {groups.general.map((s) => (
              <Chip key={s.slug} className="min-h-9 px-3 text-xs" selected={value.specialties.includes(s.slug)} onClick={() => onChange(toggleSpecialty(value, s.slug))} data-specialty={s.slug}>
                {s.name}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {/* 4. Sugestão */}
      {canSuggest &&
        (suggest === null ? (
          <p className="text-sm text-fg-muted">
            Não encontrou?{" "}
            <button type="button" className="min-h-11 font-semibold text-link underline-offset-4 hover:underline" onClick={() => setSuggest("")} data-testid="picker-suggest-open">
              Sugerir uma disciplina
            </button>
          </p>
        ) : (
          <SuggestSubject initial={suggest} categories={tree.data?.categories ?? []} onClose={() => setSuggest(null)} />
        ))}
    </div>
  );
}

function SelectedSubject({
  slug,
  name,
  mode,
  server,
  levels,
  value,
  specialtyItems,
  specialtiesState,
  onChange,
  onRemove,
}: {
  slug: string;
  name: string;
  mode: "teacher" | "student";
  server: boolean;
  levels: { code: Level; name: string }[];
  value: PickerState;
  specialtyItems: AcademicSpecialty[];
  specialtiesState: ReturnType<typeof useSpecialtiesQuery>;
  onChange: (next: PickerState) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const chosenLevels = value.levels[slug] ?? [];
  const chosenSpecialties = specialtyItems.filter((s) => value.specialties.includes(s.slug));
  const summary = [chosenLevels.map((l) => levels.find((x) => x.code === l)?.name ?? l).join(", "), chosenSpecialties.map((s) => s.name).join(", ")]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="rounded-card border border-line bg-surface" data-subject={slug}>
      <div className="flex min-h-12 items-center gap-2 py-1.5 pr-1.5 pl-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-fg-strong">{name}</p>
          {mode === "teacher" && <p className="truncate text-xs text-fg-muted">{summary || "Níveis e especialidades: opcionais"}</p>}
        </div>
        {mode === "teacher" && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-link hover:bg-soft focus-visible:outline-2 focus-visible:outline-link"
            data-testid="picker-details"
          >
            <span className="sm:hidden">Detalhes</span>
            <span className="hidden sm:inline">Níveis e especialidades</span>
            <ChevronDownIcon className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
            <span className="sr-only"> de {name}</span>
          </button>
        )}
        <button
          type="button"
          onClick={onRemove}
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-fg-muted hover:bg-soft hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-link"
          aria-label={`Remover ${name}`}
          data-testid="picker-remove"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>
      {mode === "teacher" && open && (
        <div id={panel} className="space-y-3 border-t border-line px-3 pt-2.5 pb-3">
          <div role="group" aria-label={`Níveis atendidos em ${name}`}>
            <p className="text-xs font-medium text-fg-muted">Níveis atendidos</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {levels.map((l) => (
                <Chip key={l.code} className="min-h-9 px-3 text-xs" selected={chosenLevels.includes(l.code)} onClick={() => onChange(toggleLevel(value, slug, l.code))} data-level={l.code}>
                  {l.name}
                </Chip>
              ))}
            </div>
          </div>
          {server && (
            <div role="group" aria-label={`Especialidades de ${name}`}>
              <p className="text-xs font-medium text-fg-muted">Especialidades de {name}</p>
              {specialtiesState.isError ? (
                <p role="alert" className="mt-1 text-xs text-danger-text">
                  Não foi possível carregar.{" "}
                  <button type="button" className="font-semibold underline" onClick={() => void specialtiesState.refetch()}>
                    Tentar de novo
                  </button>
                </p>
              ) : specialtiesState.isPending ? (
                <p role="status" className="mt-1 flex items-center gap-2 text-xs text-fg-muted">
                  <Spinner className="h-3.5 w-3.5" /> Carregando…
                </p>
              ) : specialtyItems.length === 0 ? (
                <p className="mt-1 text-xs text-fg-muted">Sem especialidades cadastradas para esta disciplina.</p>
              ) : (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {specialtyItems.map((s) => (
                    <Chip key={s.slug} className="min-h-9 px-3 text-xs" selected={value.specialties.includes(s.slug)} onClick={() => onChange(toggleSpecialty(value, s.slug))} data-specialty={s.slug}>
                      {s.name}
                    </Chip>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function CategoryBrowser({
  server,
  tree,
  fallback,
  selected,
  full,
  onToggle,
}: {
  server: boolean;
  tree: ReturnType<typeof useAcademicTreeQuery>;
  fallback: Option[];
  selected: string[];
  full: boolean;
  onToggle: (s: AcademicSubject) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (!server) {
    // Prévia: catálogo provisório local, uma categoria só.
    const preview: AcademicCategory[] = filterCategories(
      [{ slug: "disciplinas", name: "Disciplinas", description: null, subject_count: fallback.length, subjects: fallback.map((o) => ({ slug: o.value, name: o.label })) }],
      "",
    );
    return (
      <div className="flex flex-wrap gap-2 rounded-card border border-line bg-surface p-3" data-testid="picker-categories">
        {preview[0]?.subjects.map((s) => (
          <Chip key={s.slug} selected={selected.includes(s.slug)} disabled={!selected.includes(s.slug) && full} onClick={() => onToggle(s)} data-slug={s.slug}>
            {s.name}
          </Chip>
        ))}
      </div>
    );
  }
  if (tree.isPending)
    return (
      <p className="flex items-center gap-2 text-sm text-fg-muted" role="status" data-testid="picker-loading">
        <Spinner className="h-4 w-4" /> Carregando categorias…
      </p>
    );
  if (tree.isError)
    return (
      <div role="alert" className="rounded-card bg-danger-soft p-3 text-sm text-danger-text" data-testid="picker-error">
        Não foi possível carregar o catálogo. {describeError(tree.error)}{" "}
        <button type="button" className="font-semibold underline underline-offset-4" onClick={() => void tree.refetch()}>
          Tentar de novo
        </button>
      </div>
    );
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface" data-testid="picker-categories">
      {(tree.data?.categories ?? []).map((c) => (
        <CategoryRow key={c.slug} category={c} open={open === c.slug} onOpen={(v) => setOpen(v ? c.slug : null)} selected={selected} full={full} onToggle={onToggle} />
      ))}
    </ul>
  );
}

function CategoryRow({
  category: c,
  open,
  onOpen,
  selected,
  full,
  onToggle,
}: {
  category: AcademicCategory;
  open: boolean;
  onOpen: (open: boolean) => void;
  selected: string[];
  full: boolean;
  onToggle: (s: AcademicSubject) => void;
}) {
  const panel = useId();
  const query = useCategorySubjectsQuery(c.slug, open);
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const total = query.data?.pages[0]?.total ?? c.subject_count;
  return (
    <li data-category={c.slug}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => onOpen(!open)}
        className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-sm font-medium text-fg-strong hover:bg-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-link"
      >
        <span className="min-w-0">
          {c.name}
          <span className="ml-2 text-xs font-normal text-fg-muted">{c.subject_count}</span>
        </span>
        <ChevronDownIcon className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div id={panel} className="px-4 pt-1 pb-4" role="group" aria-label={c.name}>
          {query.isError ? (
            <p role="alert" className="text-sm text-danger-text">
              Não foi possível carregar.{" "}
              <button type="button" className="font-semibold underline" onClick={() => void query.refetch()}>
                Tentar de novo
              </button>
            </p>
          ) : query.isPending ? (
            <p role="status" className="flex items-center gap-2 text-sm text-fg-muted">
              <Spinner className="h-4 w-4" /> Carregando disciplinas…
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {items.map((s) => {
                  const on = selected.includes(s.slug);
                  return (
                    <Chip key={s.slug} selected={on} disabled={!on && full} onClick={() => onToggle(s)} data-slug={s.slug}>
                      {s.name}
                    </Chip>
                  );
                })}
              </div>
              {query.hasNextPage && (
                <Button className="mt-3" size="sm" variant="ghost" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                  {query.isFetchingNextPage ? "Carregando…" : `Mostrar mais (${Math.min(CATEGORY_PAGE, total - items.length)} de ${total - items.length})`}
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

function SuggestSubject({ initial, categories, onClose }: { initial: string; categories: AcademicCategory[]; onClose: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(initial);
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || name.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      await academicApi.requestSubject({ name: name.trim(), category: category || null });
      toast({ tone: "success", title: "Sugestão enviada", description: "A equipe avalia antes de incluir no catálogo. Você pode seguir o cadastro normalmente." });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? "Entre na sua conta para sugerir uma disciplina." : describeError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-card border border-line bg-surface-muted p-4" aria-label="Sugerir disciplina" data-testid="picker-suggest">
      <Input label="Nome da disciplina" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={80} required error={error ?? undefined} autoFocus />
      <Select
        label="Categoria (opcional)"
        value={category}
        onChange={(e) => setCategory(e.target.value)}
        placeholder="Não sei"
        options={categories.filter((c) => c.slug !== "outras").map((c) => ({ value: c.slug, label: c.name }))}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy || name.trim().length < 2}>
          {busy ? "Enviando…" : "Enviar sugestão"}
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={onClose} disabled={busy}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
