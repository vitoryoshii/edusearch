"""Gera a migration de reconciliação do Trust Engine a partir das migrations FINAIS da PR #37.

    python scripts/db/generate_trust_reconciliation.py > supabase/migrations/20261128093000_reconcile_trust_engine_schema.sql

O resultado converge QUALQUER um destes estados para o schema final, sem apagar dados:

1. banco hospedado com versões antigas/divergentes de 000029, 002512 e 003000 registradas;
2. banco novo criado a partir da main (já final: a reconciliação é um no-op estrutural);
3. banco já reconciliado (idempotente).

Transformações (cada instrução das migrations finais vira uma forma idempotente):
* create type ............ criado só se ausente (tipos legados incompatíveis são renomeados antes);
* create table ........... if not exists + add column if not exists + constraints nomeadas recriadas;
* alter table add column . if not exists; add/drop constraint → drop if exists + add;
* create index ........... if not exists;
* create function ........ create or replace (as funções do Trust Engine são removidas antes);
* create trigger/policy .. drop if exists + create;
* seeds/backfills ........ on conflict do nothing e condições que não desfazem estados posteriores.

O arquivo gerado é revisado e versionado; este script documenta como ele foi produzido.
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIG = ROOT / "supabase" / "migrations"
SOURCES = [
    "20261126000029_teacher_verification_credentialing.sql",
    "20261126002512_trust_engine_queue_and_decisions.sql",
    "20261126003000_trust_verified_teacher_eligibility.sql",
]
LEGACY_SUFFIX = "_legacy_20261126"

# Tipos do Trust Engine e seus rótulos finais (ordem incluída).
FINAL_TYPES = {
    "private.teacher_credential_status": [
        "draft",
        "submitted",
        "pending_external",
        "under_review",
        "changes_requested",
        "approved",
        "rejected",
        "suspended",
    ],
    "private.teacher_qualification_kind": None,  # preenchido a partir do SQL
    "private.teacher_document_kind": None,
    "private.teacher_document_status": None,
    "private.trust_job_status": None,
    "private.trust_evidence_result": None,
    "private.trust_evidence_source": None,
    "private.trust_decision": None,
    "private.trust_actor_kind": None,
    "private.trust_contestation_status": None,
}
# Tabelas criadas pela 002512/003000: se existirem com outro formato, são arquivadas (renomeadas).
ARCHIVABLE_TABLES = [
    "private.trust_rule_requirements",
    "private.teacher_verification_jobs",
    "private.teacher_verification_evidence",
    "private.teacher_verification_decisions",
    "private.teacher_verification_contestations",
    "private.teacher_credential_legacy_review",
]
# Tabelas da 000029 guardam os dossiês reais: nunca são renomeadas, só completadas.
CORE_TABLES = [
    "private.teacher_verifications",
    "private.teacher_verification_documents",
    "private.teacher_verification_audit_log",
]
FINAL_TRIGGERS = {
    "private.teacher_verifications": {
        "teacher_verifications_set_updated_at",
        "teacher_verification_enqueue_trust_job",
        "teacher_verification_notify_received",
    },
    "private.teacher_verification_documents": set(),
    "private.teacher_verification_audit_log": set(),
}


# ------------------------------------------------------------------------------- parsing


def split_statements(sql: str) -> list[str]:
    """Divide em instruções respeitando aspas, dollar-quoting e comentários."""
    out, buf, i, n = [], [], 0, len(sql)
    while i < n:
        c = sql[i]
        if c == "-" and sql.startswith("--", i):
            j = sql.find("\n", i)
            j = n if j == -1 else j
            buf.append(sql[i:j])
            i = j
            continue
        if c == "/" and sql.startswith("/*", i):
            j = sql.find("*/", i) + 2
            buf.append(sql[i:j])
            i = j
            continue
        if c == "'":
            j = i + 1
            while True:
                j = sql.find("'", j)
                if j + 1 < n and sql[j + 1] == "'":
                    j += 2
                    continue
                break
            buf.append(sql[i : j + 1])
            i = j + 1
            continue
        if c == "$":
            m = re.match(r"\$[A-Za-z_]*\$", sql[i:])
            if m:
                tag = m.group(0)
                j = sql.find(tag, i + len(tag))
                buf.append(sql[i : j + len(tag)])
                i = j + len(tag)
                continue
        if c == ";":
            out.append("".join(buf).strip())
            buf = []
            i += 1
            continue
        buf.append(c)
        i += 1
    rest = "".join(buf).strip()
    if rest:
        out.append(rest)
    return [s for s in out if strip_comments(s)]


def strip_comments(stmt: str) -> str:
    lines = [ln for ln in stmt.splitlines() if not ln.strip().startswith("--")]
    return "\n".join(lines).strip()


def top_level_split(body: str) -> list[str]:
    parts, depth, buf, i = [], 0, [], 0
    while i < len(body):
        c = body[i]
        if c == "'":
            j = body.find("'", i + 1)
            buf.append(body[i : j + 1])
            i = j + 1
            continue
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
        if c == "," and depth == 0:
            parts.append("".join(buf).strip())
            buf = []
        else:
            buf.append(c)
        i += 1
    if "".join(buf).strip():
        parts.append("".join(buf).strip())
    return parts


def paren_body(stmt: str, start: int) -> tuple[str, int]:
    depth, i = 0, start
    while True:
        if stmt[i] == "(":
            depth += 1
        elif stmt[i] == ")":
            depth -= 1
            if depth == 0:
                return stmt[start + 1 : i], i
        elif stmt[i] == "'":
            i = stmt.find("'", i + 1)
        i += 1


TYPE_ALIASES = {
    "timestamptz": "timestamp with time zone",
    "int": "integer",
    "bool": "boolean",
}


def column_type(coldef: str) -> str:
    tokens = coldef.split()
    t = tokens[1]
    if t == "double":
        t = "double precision"
    if tokens[1:3] == ["timestamp", "with"]:
        t = "timestamp with time zone"
    return TYPE_ALIASES.get(t, t)


# ----------------------------------------------------------------------------- transform

tables: dict[str, dict] = {}  # nome → {"columns": [(nome, tipo)], "constraints": [nome]}
functions: set[str] = set()
triggers: list[tuple[str, str]] = []
emitted: list[str] = []


def dq(name: str) -> str:
    return "'" + name.replace("'", "''") + "'"


def emit(s: str, key: tuple | None = None) -> None:
    emitted.append((key, s.rstrip().rstrip(";") + ";"))


def handle(stmt: str) -> None:
    s = strip_comments(stmt)
    low = s.lower()

    m = re.match(r"create type (\S+) as enum\s*\((.*)\)\s*$", s, re.S | re.I)
    if m:
        name, labels = m.group(1), re.findall(r"'([^']*)'", m.group(2))
        if FINAL_TYPES.get(name) is None:
            FINAL_TYPES[name] = labels
        emit(
            f"do $t$ begin\n  if to_regtype({dq(name)}) is null then\n    {s};\n  end if;\nend $t$"
        )
        return

    m = re.match(r"create table (\S+) \(", s, re.I)
    if m:
        name = m.group(1)
        body, _ = paren_body(s, s.index("("))
        cols, cons = [], []
        adds = []
        for part in top_level_split(body):
            p = " ".join(part.split())
            pl = p.lower()
            if pl.startswith("constraint "):
                cname = p.split()[1]
                cons.append(cname)
                adds.append(
                    (
                        ("con", name, cname),
                        f"alter table {name} drop constraint if exists {cname};\n"
                        f"alter table {name} add {part.strip()}",
                    )
                )
            elif re.match(r"(unique|primary key|check|foreign key|exclude)\b", pl):
                continue
            else:
                cname = p.split()[0]
                cols.append((cname, column_type(p)))
                if "primary key" in pl or "generated always" in pl:
                    continue
                adds.append((None, f"alter table {name} add column if not exists {part.strip()}"))
        tables[name] = {"columns": cols, "constraints": cons}
        emit(re.sub(r"^create table ", "create table if not exists ", s, flags=re.I))
        for key, a in adds:
            emit(a, key)
        return

    m = re.match(r"alter table (\S+)\s+(add column|add constraint|drop constraint)", s, re.I | re.S)
    if m:
        name = m.group(1)
        clauses = top_level_split(s[s.lower().index(name.lower()) + len(name) :])
        for clause in clauses:
            c = clause.strip()
            cl = c.lower()
            if cl.startswith("add column"):
                coldef = c[len("add column") :].strip()
                tables.setdefault(name, {"columns": [], "constraints": []})["columns"].append(
                    (coldef.split()[0], column_type(" ".join(coldef.split())))
                )
                emit(f"alter table {name} add column if not exists {coldef}")
            elif cl.startswith("add constraint"):
                cname = c.split()[2]
                tables.setdefault(name, {"columns": [], "constraints": []})["constraints"].append(
                    cname
                )
                emit(
                    f"alter table {name} drop constraint if exists {cname};\nalter table {name} {c}",
                    ("con", name, cname),
                )
            elif cl.startswith("drop constraint"):
                cname = c.split()[2]
                emit(f"alter table {name} drop constraint if exists {cname}")
            else:
                raise SystemExit(f"cláusula não suportada: {c[:80]}")
        return

    if re.match(r"create (unique )?index ", low):
        emit(
            re.sub(
                r"^create (unique )?index ", lambda x: x.group(0) + "if not exists ", s, flags=re.I
            )
        )
        return

    m = re.match(r"create (or replace )?function (\S+?)\(", s, re.I)
    if m:
        functions.add(m.group(2))
        emit(
            re.sub(r"^create (or replace )?function ", "create or replace function ", s, flags=re.I)
        )
        return

    if low.startswith("drop function "):
        emit(re.sub(r"^drop function ", "drop function if exists ", s, flags=re.I))
        return

    m = re.match(r"create trigger (\S+).*?\son (\S+)", s, re.I | re.S)
    if m:
        triggers.append((m.group(2), m.group(1)))
        emit(f"drop trigger if exists {m.group(1)} on {m.group(2)}")
        emit(s)
        return

    m = re.match(r"create policy (\S+) on (\S+)", s, re.I)
    if m:
        emit(f"drop policy if exists {m.group(1)} on {m.group(2)}")
        emit(s)
        return

    if low.startswith("insert into private.trust_rule_requirements"):
        emit(s + "\non conflict (rules_version, requirement) do nothing")
        return
    if low.startswith("insert into private.teacher_credential_legacy_review"):
        emit(s + "\non conflict (teacher_id) do nothing")
        return
    if (
        low.startswith("update public.teacher_profiles")
        and "teacher_credential_legacy_review" in low
    ):
        # Reexecução segura: só despublica quem ainda não tem credenciamento aprovado.
        emit(
            s + "\n   and not exists (select 1 from private.teacher_verifications as v"
            "\n                    where v.teacher_id = tp.user_id and v.status = 'approved')"
        )
        return

    if re.match(
        r"(insert into storage\.buckets|comment on|grant |revoke |alter table \S+ enable row level security|do )",
        low,
    ):
        emit(s)
        return

    raise SystemExit(f"instrução não suportada:\n{s[:200]}")


def main() -> None:
    for src in SOURCES:
        emitted.append((None, f"\n-- {'=' * 90}\n-- Convergência de {src}\n-- {'=' * 90}"))
        for stmt in split_statements((MIG / src).read_text(encoding="utf-8")):
            handle(stmt)
    sys.stdout.buffer.write(render().encode("utf-8"))


def render() -> str:
    type_checks = ",\n    ".join(
        f"({dq(k)}, array[{', '.join(dq(v) for v in vals)}])" for k, vals in FINAL_TYPES.items()
    )
    archive_checks = []
    for t in ARCHIVABLE_TABLES:
        cols = tables[t]["columns"]
        archive_checks.append(f"({dq(t)}, array[{', '.join(dq(c + ' ' + ty) for c, ty in cols)}])")
    table_manifest = []
    for t, info in tables.items():
        table_manifest.append(
            f"({dq(t)}, array[{', '.join(dq(c + ' ' + ty) for c, ty in info['columns'])}], "
            f"array[{', '.join(dq(c) for c in info['constraints'])}]::text[])"
        )
    fn_names = sorted(f for f in functions if f != "private.admin_transition_teacher")
    trig_rows = ",\n    ".join(f"({dq(t)}, {dq(n)})" for t, n in triggers)
    final_trig = ",\n    ".join(
        f"({dq(t)}, array[{', '.join(dq(x) for x in sorted(v))}]::text[])"
        for t, v in FINAL_TRIGGERS.items()
    )
    # Uma constraint redefinida por uma migration posterior só é aplicada na versão FINAL: reaplicar
    # a versão anterior falharia em dados válidos do schema final (ex.: revisão por serviço).
    last = {k: i for i, (k, _) in enumerate(emitted) if k is not None}
    body = "\n\n".join(sql for i, (k, sql) in enumerate(emitted) if k is None or last[k] == i)
    return TEMPLATE.format(
        type_checks=type_checks,
        archive_checks=",\n    ".join(archive_checks),
        fn_names=", ".join(dq(f) for f in fn_names),
        final_triggers=final_trig,
        suffix=LEGACY_SUFFIX,
        body=body,
        table_manifest=",\n    ".join(table_manifest),
        trigger_rows=trig_rows,
    )


TEMPLATE = """-- EduSearch — HOTFIX P0: reconciliação do schema do Trust Engine (produção x main).
--
-- GERADO por scripts/db/generate_trust_reconciliation.py a partir das migrations FINAIS
-- 20261126000029, 20261126002512 e 20261126003000 (PR #37). Não edite à mão: regenere.
--
-- Diagnóstico (docs/trust-engine-schema-reconciliation.md): o banco hospedado registra as três
-- migrations, mas contém versões que não correspondem ao repositório — teacher_credential_status
-- sem 'pending_external' (versão anterior de 000029) e tipos do Trust Engine com outros rótulos
-- (trust_decision: approved/pending_evidence/rejected; trust_evidence_status: verified/
-- unavailable/rejected), de uma 002512 que nunca foi versionada.
--
-- Garantias:
-- * Nenhum dado é apagado. Tipos e tabelas legados incompatíveis são ARQUIVADOS (renomeados com o
--   sufixo {suffix}), sem acesso para papéis do app, e registrados em
--   private.trust_schema_reconciliation_log.
-- * Dossiês reais (teacher_verifications, documentos, auditoria) nunca são renomeados: são
--   completados com as colunas, constraints, gatilhos e funções finais.
-- * Estados legados mapeados explicitamente (seção "Mapeamento"): credenciamento 'approved' sem
--   decisão automática final comprovada volta para revisão humana e o perfil é despublicado
--   (política de legado da 003000); dossiês 'submitted' recebem job da fila final.
-- * Fail-closed: a verificação final compara o schema com o manifesto da main e ABORTA a transação
--   inteira se algo divergir. Nada fica pela metade.
-- * Idempotente: em banco novo ou já reconciliado, nada é arquivado nem mapeado.
--
-- Pré-requisito: 20261128090000_reconcile_trust_enum_values.sql (valor de enum em transação própria).

create table if not exists private.trust_schema_reconciliation_log (
  id bigint generated always as identity primary key,
  step text not null,
  object_name text not null,
  detail jsonb not null default '{{}}'::jsonb,
  created_at timestamptz not null default now()
);
alter table private.trust_schema_reconciliation_log enable row level security;
revoke all on table private.trust_schema_reconciliation_log from public, anon, authenticated;

-- ==========================================================================================
-- Preparação: arquivar objetos legados incompatíveis (sem apagar dados)
-- ==========================================================================================
do $prep$
declare
  r record;
  v_labels text[];
  v_missing text[];
  v_new text;
  v_obj text;
  v_count bigint;
begin
  -- 1) Tipos com o nome final e rótulos diferentes → arquivados.
  for r in select * from (values
    {type_checks}
  ) as t(type_name, labels)
  loop
    if to_regtype(r.type_name) is null then
      continue;
    end if;
    select array_agg(e.enumlabel::text order by e.enumsortorder) into v_labels
      from pg_enum e where e.enumtypid = to_regtype(r.type_name);
    if r.type_name = 'private.teacher_credential_status' then
      -- Só ganha valores (20261128090000); qualquer outro desvio aborta.
      if not (r.labels <@ v_labels and v_labels <@ r.labels) then
        raise exception 'trust_reconciliation: % com rótulos inesperados: %', r.type_name, v_labels;
      end if;
      continue;
    end if;
    if v_labels is distinct from r.labels then
      v_new := split_part(r.type_name, '.', 2) || '{suffix}';
      execute format('alter type %s rename to %I', r.type_name, v_new);
      insert into private.trust_schema_reconciliation_log (step, object_name, detail)
      values ('archive_type', r.type_name, jsonb_build_object('archived_as', 'private.' || v_new, 'labels', v_labels));
    end if;
  end loop;

  -- 2) Tabelas da fila/decisões com formato diferente do final → arquivadas com dados intactos.
  for r in select * from (values
    {archive_checks}
  ) as t(table_name, expected)
  loop
    if to_regclass(r.table_name) is null then
      continue;
    end if;
    select array_agg(e) into v_missing from unnest(r.expected) as e
     where not exists (select 1 from pg_attribute a
                        where a.attrelid = to_regclass(r.table_name) and a.attnum > 0 and not a.attisdropped
                          and a.attname = split_part(e, ' ', 1)
                          and a.atttypid = to_regtype(substr(e, strpos(e, ' ') + 1)));
    if v_missing is null then
      continue;
    end if;
    execute format('select count(*) from %s', r.table_name) into v_count;
    v_new := split_part(r.table_name, '.', 2) || '{suffix}';
    -- Índices e sequências mantêm o nome após renomear a tabela: renomeia para liberar os finais.
    for v_obj in select i.relname::text from pg_index x join pg_class i on i.oid = x.indexrelid
                  where x.indrelid = to_regclass(r.table_name)
    loop
      execute format('alter index private.%I rename to %I', v_obj, left(v_obj, 40) || '{suffix}');
    end loop;
    for v_obj in select s.relname::text from pg_depend d join pg_class s on s.oid = d.objid
                  where d.refobjid = to_regclass(r.table_name) and s.relkind = 'S'
    loop
      execute format('alter sequence private.%I rename to %I', v_obj, left(v_obj, 40) || '{suffix}');
    end loop;
    -- Constraints sem índice (FK/CHECK) também: senão as finais recebem nomes como "_fkey1".
    for v_obj in select c.conname::text from pg_constraint c
                  where c.conrelid = to_regclass(r.table_name) and c.contype in ('f', 'c')
    loop
      execute format('alter table %s rename constraint %I to %I', r.table_name, v_obj, left(v_obj, 40) || '{suffix}');
    end loop;
    execute format('alter table %s rename to %I', r.table_name, v_new);
    execute format('alter table private.%I enable row level security', v_new);
    execute format('revoke all on table private.%I from public, anon, authenticated, edusearch_api', v_new);
    insert into private.trust_schema_reconciliation_log (step, object_name, detail)
    values ('archive_table', r.table_name, jsonb_build_object('archived_as', 'private.' || v_new,
            'rows', v_count, 'missing_or_different_columns', to_jsonb(v_missing)));
  end loop;

  -- 3) Funções do Trust Engine: todas as sobrecargas são recriadas a partir da versão final.
  for r in select p.oid, p.oid::regprocedure::text as sig
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname || '.' || p.proname = any (array[{fn_names}])
  loop
    execute format('drop function %s cascade', r.sig);
    insert into private.trust_schema_reconciliation_log (step, object_name, detail)
    values ('drop_function_for_recreate', r.sig, '{{}}'::jsonb);
  end loop;

  -- 4) Gatilhos legados nos dossiês (fora do conjunto final) são removidos: poderiam gravar em
  --    tabelas com formato antigo. Os finais são recriados abaixo.
  for r in select * from (values
    {final_triggers}
  ) as t(table_name, keep)
  loop
    for v_new in select tg.tgname::text from pg_trigger tg
                  where tg.tgrelid = to_regclass(r.table_name) and not tg.tgisinternal
                    and not (tg.tgname::text = any (r.keep))
    loop
      execute format('drop trigger %I on %s', v_new, r.table_name);
      insert into private.trust_schema_reconciliation_log (step, object_name, detail)
      values ('drop_legacy_trigger', r.table_name || '.' || v_new, '{{}}'::jsonb);
    end loop;
  end loop;

  -- 5) Funções legadas restantes (nomes fora do conjunto final): sem execução para o app.
  for r in select p.oid::regprocedure::text as sig
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'private'
              and (p.proname like 'trust\\_%' or p.proname like 'teacher\\_verification\\_%'
                   or p.proname like 'teacher\\_credential\\_%' or p.proname like 'admin\\_trust\\_%')
              and not (n.nspname || '.' || p.proname = any (array[{fn_names}]))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    insert into private.trust_schema_reconciliation_log (step, object_name, detail)
    values ('legacy_function_locked', r.sig, '{{}}'::jsonb);
  end loop;
end
$prep$;

{body}

-- ==========================================================================================
-- Mapeamento explícito de estados legados
-- ==========================================================================================
do $map$
declare
  r record;
begin
  -- Credenciamento aprovado SEM decisão automática final com evidências: nenhuma aprovação legada
  -- é aceita como comprovada. Volta para revisão humana e o perfil sai da vitrine (mesma política
  -- de legado da 003000: estado anterior preservado em teacher_credential_legacy_review).
  for r in
    select v.teacher_id, v.submitted_at from private.teacher_verifications as v
     where v.status = 'approved'
       and not exists (
         select 1 from private.teacher_verification_decisions as d
          where d.teacher_id = v.teacher_id and d.decision = 'approved' and d.actor_kind = 'service'
            and d.decided_at >= v.submitted_at)
  loop
    update private.teacher_verifications as v set status = 'under_review' where v.teacher_id = r.teacher_id;
    insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, from_status, to_status, detail, service_name)
    values (r.teacher_id, null, 'trust.schema_reconciled', 'approved', 'under_review',
            'aprovação legada sem evidência final: revisão humana', 'trust-schema-reconciliation');
    insert into private.teacher_credential_legacy_review (
      teacher_id, previous_verification_status, previous_verified_at, previous_is_published, previous_published_at, policy)
    select tp.user_id, tp.verification_status, tp.verified_at, tp.is_published, tp.published_at,
           'trust-schema-reconciliation.legacy-approval'
      from public.teacher_profiles as tp where tp.user_id = r.teacher_id
    on conflict (teacher_id) do nothing;
    update public.teacher_profiles as tp
       set verification_status = 'pending', verified_at = null, is_published = false, published_at = null
     where tp.user_id = r.teacher_id and (tp.verification_status = 'approved' or tp.is_published);
    insert into private.trust_schema_reconciliation_log (step, object_name, detail)
    values ('map_legacy_approval', r.teacher_id::text, jsonb_build_object('from', 'approved', 'to', 'under_review'));
  end loop;

  -- Dossiês enviados sem job na fila final: entram na fila (o motor decide; sem provedor oficial,
  -- o resultado é pending_external — nunca aprovação).
  for r in
    insert into private.teacher_verification_jobs (teacher_id, submitted_at)
    select v.teacher_id, v.submitted_at from private.teacher_verifications as v
     where v.status = 'submitted' and v.submitted_at is not null
    on conflict (teacher_id, submitted_at) do nothing
    returning teacher_id
  loop
    insert into private.trust_schema_reconciliation_log (step, object_name, detail)
    values ('enqueue_submitted', r.teacher_id::text, '{{}}'::jsonb);
  end loop;
end
$map$;

-- ==========================================================================================
-- Verificação final (fail-closed): o schema precisa coincidir com o manifesto da main
-- ==========================================================================================
do $verify$
declare
  r record;
  v_labels text[];
  v_missing text[];
  v_cons text[];
  v_problems text[] := '{{}}';
begin
  for r in select * from (values
    {type_checks}
  ) as t(type_name, labels)
  loop
    select array_agg(e.enumlabel::text order by e.enumsortorder) into v_labels
      from pg_enum e where e.enumtypid = to_regtype(r.type_name);
    if r.type_name = 'private.teacher_credential_status' then
      if v_labels is null or not (r.labels <@ v_labels and v_labels <@ r.labels) then
        v_problems := v_problems || format('tipo %s: %s', r.type_name, v_labels);
      end if;
    elsif v_labels is distinct from r.labels then
      v_problems := v_problems || format('tipo %s: %s', r.type_name, v_labels);
    end if;
  end loop;

  for r in select * from (values
    {table_manifest}
  ) as t(table_name, expected, constraints)
  loop
    if to_regclass(r.table_name) is null then
      v_problems := v_problems || format('tabela ausente %s', r.table_name);
      continue;
    end if;
    select array_agg(e) into v_missing from unnest(r.expected) as e
     where not exists (select 1 from pg_attribute a
                        where a.attrelid = to_regclass(r.table_name) and a.attnum > 0 and not a.attisdropped
                          and a.attname = split_part(e, ' ', 1)
                          and a.atttypid = to_regtype(substr(e, strpos(e, ' ') + 1)));
    if v_missing is not null then
      v_problems := v_problems || format('%s colunas divergentes: %s', r.table_name, v_missing);
    end if;
    select array_agg(c.conname::text) into v_cons from pg_constraint c where c.conrelid = to_regclass(r.table_name);
    select array_agg(x) into v_missing from unnest(r.constraints) as x where not (x = any (coalesce(v_cons, '{{}}')));
    if v_missing is not null then
      v_problems := v_problems || format('%s constraints ausentes: %s', r.table_name, v_missing);
    end if;
    if not (select c.relrowsecurity from pg_class c where c.oid = to_regclass(r.table_name)) then
      v_problems := v_problems || format('%s sem RLS', r.table_name);
    end if;
  end loop;

  for r in select * from (values
    {trigger_rows}
  ) as t(table_name, trigger_name)
  loop
    if not exists (select 1 from pg_trigger tg where tg.tgrelid = to_regclass(r.table_name) and tg.tgname = r.trigger_name) then
      v_problems := v_problems || format('gatilho ausente %s.%s', r.table_name, r.trigger_name);
    end if;
  end loop;

  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'private'
                and (p.proname like 'trust\\_%' or p.proname like 'teacher\\_verification\\_%'
                     or p.proname like 'admin\\_trust\\_%' or p.proname = 'teacher_profile_requires_credential')
                and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) then
    v_problems := v_problems || 'função privada do Trust Engine executável por anon/authenticated'::text;
  end if;

  if to_regprocedure('private.teacher_verification_register_document(private.teacher_document_kind, text, text, text, bigint, boolean)') is null then
    v_problems := v_problems || 'register_document v2 ausente'::text;
  end if;
  if (select count(*) from private.trust_rule_requirements where rules_version = 'trust-rules-2026.11-v1') <> 8 then
    v_problems := v_problems || 'regras trust-rules-2026.11-v1 incompletas'::text;
  end if;

  if cardinality(v_problems) > 0 then
    raise exception 'trust_reconciliation: schema não convergiu: %', array_to_string(v_problems, ' | ');
  end if;
  insert into private.trust_schema_reconciliation_log (step, object_name, detail)
  values ('verified', 'trust_engine', jsonb_build_object('manifest', 'main@20261126003000'));
end
$verify$;
"""


if __name__ == "__main__":
    main()
