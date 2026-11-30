import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CheckIcon, CloseIcon, SearchIcon, Spinner, cn } from "@edusearch/ui";
import type { Option } from "../app/onboarding-data";
import { catalogKey } from "../lib/academic";
import type { AcademicSubject } from "../lib/api/academic";
import { describeError } from "../lib/api/client";
import { useSubjectSearchQuery } from "../lib/query/hooks";

type Props = {
  label: string;
  /** Rótulo só para leitores de tela (ex.: dentro de um grupo já rotulado). */
  hideLabel?: boolean;
  hint?: string;
  placeholder?: string;
  /** false = prévia: filtra o catálogo provisório local, sem API. */
  server: boolean;
  fallback?: Option[];
  isSelected?: (slug: string) => boolean;
  onPick: (subject: AcademicSubject) => void;
  /** Impede novas escolhas (ex.: limite atingido), com a explicação exibida na lista. */
  blockedReason?: string | null;
  /** Conteúdo extra quando não há resultado (ex.: "Sugerir esta disciplina"). */
  empty?: (term: string) => ReactNode;
  /** Filtro (escolha única): mostra a disciplina atual e permite limpar. */
  selectedName?: string | null;
  onClear?: () => void;
  testId?: string;
};

/**
 * Autocomplete de disciplinas (padrão ARIA 1.2 combobox + listbox): busca no servidor por nome,
 * sinônimo, especialidade ou categoria, sem acentos. Teclado: ↓/↑ percorrem, Enter escolhe,
 * Esc fecha. Usado no onboarding (aluno e professor) e no filtro do Marketplace.
 */
export function SubjectCombobox({
  label,
  hideLabel,
  hint,
  placeholder = "Ex.: cálculo, inglês, violão, direito penal",
  server,
  fallback = [],
  isSelected = () => false,
  onPick,
  blockedReason,
  empty,
  selectedName,
  onClear,
  testId = "subject-combobox",
}: Props) {
  const id = useId();
  const listId = `${id}-list`;
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(term), 200);
    return () => window.clearTimeout(t);
  }, [term]);

  const query = useSubjectSearchQuery(debounced, "", server);
  const local = useMemo<AcademicSubject[]>(() => {
    const k = catalogKey(debounced);
    return k.length < 2 ? [] : fallback.filter((o) => catalogKey(o.label).includes(k)).map((o) => ({ slug: o.value, name: o.label }));
  }, [debounced, fallback]);
  const results = server ? (query.data?.items ?? []) : local;
  const searching = debounced.trim().length >= 2;
  const pending = server && searching && (query.isPending || debounced !== term);
  const expanded = open && term.trim().length >= 2;

  const pick = (s: AcademicSubject) => {
    if (blockedReason && !isSelected(s.slug)) return;
    onPick(s);
    setTerm("");
    setDebounced("");
    setActive(0);
    setOpen(false);
    input.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, Math.max(results.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      if (expanded && results[active]) {
        e.preventDefault();
        pick(results[active]);
      }
    } else if (e.key === "Escape") {
      if (expanded) e.preventDefault();
      setOpen(false);
    }
  };
  const optionId = (i: number) => `${id}-opt-${i}`;

  return (
    <div className="relative min-w-0" data-testid={testId}>
      <label htmlFor={`${id}-input`} className={cn("mb-1.5 block text-sm font-medium text-fg-strong", hideLabel && "sr-only")}>
        {label}
      </label>
      {selectedName && onClear && (
        <div className="mb-2 flex items-center gap-2">
          <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-primary bg-primary-soft py-1 pr-1 pl-3 text-sm font-medium text-fg-strong" data-testid={`${testId}-selected`}>
            {selectedName}
            <button
              type="button"
              onClick={onClear}
              aria-label={`Limpar ${label.toLowerCase()}: ${selectedName}`}
              className="inline-flex size-7 items-center justify-center rounded-full text-fg-muted hover:bg-soft hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-link"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          </span>
        </div>
      )}
      <div className="relative">
        <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-muted" />
        <input
          ref={input}
          id={`${id}-input`}
          type="text"
          role="combobox"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={expanded && results[active] ? optionId(active) : undefined}
          aria-describedby={hint ? `${id}-hint` : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={80}
          placeholder={placeholder}
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={onKeyDown}
          className="min-h-11 w-full rounded-control border border-line-strong bg-surface pr-3 pl-9 text-base text-fg-strong placeholder:text-fg-muted hover:border-fg-muted focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-link sm:text-sm"
          data-testid={`${testId}-input`}
        />
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-fg-muted">
          {hint}
        </p>
      )}
      <div
        className={cn(
          "absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-card border border-line bg-surface shadow-lg",
          !expanded && "hidden",
        )}
      >
        {pending && !results.length ? (
          <p role="status" className="flex items-center gap-2 px-3 py-3 text-sm text-fg-muted">
            <Spinner className="h-4 w-4" /> Buscando…
          </p>
        ) : server && query.isError ? (
          <p role="alert" className="px-3 py-3 text-sm text-danger-text">
            Não foi possível buscar. {describeError(query.error)}{" "}
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => void query.refetch()} className="font-semibold underline underline-offset-4">
              Tentar de novo
            </button>
          </p>
        ) : !results.length && searching ? (
          <div className="px-3 py-3 text-sm" data-testid={`${testId}-empty`} onMouseDown={(e) => e.preventDefault()}>
            <p className="text-fg-strong">Nenhuma disciplina encontrada para “{debounced.trim()}”.</p>
            {empty?.(debounced.trim())}
          </div>
        ) : null}
        {blockedReason && results.length > 0 && <p className="border-b border-line px-3 py-2 text-xs text-warning-text">{blockedReason}</p>}
        <ul id={listId} role="listbox" aria-label={`Resultados: ${label}`} className="max-h-72 overflow-y-auto py-1" data-testid={`${testId}-results`}>
          {results.map((s, i) => {
            const selected = isSelected(s.slug);
            const hintText = s.matched_alias ? `sinônimo: ${s.matched_alias}` : s.matched_specialty ? `especialidade: ${s.matched_specialty}` : s.category_name;
            return (
              <li
                key={s.slug}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                aria-disabled={Boolean(blockedReason) && !selected}
                data-slug={s.slug}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(s)}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-sm",
                  i === active ? "bg-primary-soft" : "hover:bg-soft",
                  blockedReason && !selected && "cursor-not-allowed opacity-60",
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-fg-strong">{s.name}</span>
                  {hintText && <span className="block truncate text-xs text-fg-muted">{hintText}</span>}
                </span>
                {selected && <CheckIcon aria-label="já escolhida" className="h-4 w-4 shrink-0 text-link" />}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
