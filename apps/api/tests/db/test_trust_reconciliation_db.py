"""HOTFIX P0: reconciliação do schema do Trust Engine (banco legado, instalação limpa, reexecução).

Cria dois bancos DESCARTÁVEIS no mesmo servidor de testes (nunca o hospedado):

* ``legacy``: shim + migrations da main, mas com a 20261126000029 na versão antiga (abf697a, sem
  pending_external) e uma 20261126002512 divergente (fixture com os rótulos observados em produção);
  dados "de produção" são inseridos antes da reconciliação;
* ``fresh``: shim + todas as migrations da main (instalação limpa).

Depois compara o catálogo dos dois (tabelas, colunas, constraints, índices, gatilhos, políticas,
funções, grants e enums), reexecuta a reconciliação (idempotência) e roda o Trust Engine real no
banco reconciliado: fila, processamento, pending_external, pedido de correção, contestação,
outbox, auditoria e bloqueio de publicação sem credenciamento.
"""

import hashlib
import json
import uuid
from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.db import Database
from app.trust.dispatcher import VerificationDispatcher
from app.trust.providers import NotConfiguredAcademicRegistry, NotConfiguredIdentityProvider
from tests.db.conftest import API_ROLE_TEST_PASSWORD, MIGRATIONS_DIR, SHIM

LEGACY_DIR = Path(__file__).with_name("legacy")
RECONCILE = "20261128093000_reconcile_trust_engine_schema.sql"
LEGACY_REPLACEMENTS = {
    "20261126000029_teacher_verification_credentialing.sql": "20261126000029_at_abf697a.sql",
    "20261126002512_trust_engine_queue_and_decisions.sql": "20261126002512_unversioned_legacy.sql",
}
FIRST_RECONCILIATION = "20261128090000"


def _url_for(base: str, dbname: str, **extra: str) -> str:
    params = conninfo_to_dict(base)
    params.update(dbname=dbname, **extra)
    return make_conninfo(**params)


def _apply(conn: psycopg.Connection, path: Path) -> None:
    """Um arquivo = uma transação (como o Supabase CLI aplica cada migration)."""
    try:
        conn.execute(path.read_text(encoding="utf-8"))
    except psycopg.Error as exc:
        raise AssertionError(f"falha ao aplicar {path.name}: {exc}") from exc


def _statements(sql: str) -> list[str]:
    """Divide SQL em instruções respeitando aspas, dollar-quoting e comentários de linha."""
    out, buf, i = [], [], 0
    while i < len(sql):
        c = sql[i]
        if sql.startswith("--", i):
            j = sql.find("\n", i)
            i = len(sql) if j == -1 else j
            continue
        if c == "'":
            j = sql.find("'", i + 1)
            buf.append(sql[i : j + 1])
            i = j + 1
            continue
        if c == "$":
            tag_end = sql.find("$", i + 1)
            tag = sql[i : tag_end + 1]
            if tag_end != -1 and tag[1:-1].replace("_", "").isalnum() or tag == "$$":
                j = sql.find(tag, tag_end + 1)
                buf.append(sql[i : j + len(tag)])
                i = j + len(tag)
                continue
        if c == ";":
            if "".join(buf).strip():
                out.append("".join(buf).strip())
            buf = []
        else:
            buf.append(c)
        i += 1
    if "".join(buf).strip():
        out.append("".join(buf).strip())
    return out


def _bootstrap(url: str) -> None:
    """Auth/Storage mínimos num banco novo do MESMO servidor de testes.

    Os papéis (anon, authenticated, service_role, edusearch_api...) são do cluster e já existem;
    o trecho de papéis do shim é pulado (a imagem do Supabase intercepta comandos de papéis
    reservados). Cada instrução roda isolada para que uma falha aponte o comando exato.
    """
    shim = SHIM.read_text(encoding="utf-8")
    with psycopg.connect(url, autocommit=True) as conn:
        for stmt in _statements(shim):
            low = stmt.lower()
            if "create role" in low or low.startswith("grant anon, authenticated, service_role to"):
                continue
            try:
                conn.execute(stmt)
            except psycopg.Error as exc:
                raise AssertionError(f"bootstrap falhou em: {stmt[:160]!r}: {exc}") from exc


def _migrations(*, legacy: bool, until: str | None = None, after: str | None = None) -> list[Path]:
    out = []
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        version = path.name.split("_", 1)[0]
        if until is not None and version >= until:
            continue
        if after is not None and version < after:
            continue
        if legacy and path.name in LEGACY_REPLACEMENTS:
            path = LEGACY_DIR / LEGACY_REPLACEMENTS[path.name]
        out.append(path)
    return out


@pytest.fixture(scope="module")
def cluster(database_url: str) -> Iterator[dict[str, str]]:
    suffix = uuid.uuid4().hex[:8]
    names = {
        "legacy": f"edusearch_recon_legacy_{suffix}",
        "fresh": f"edusearch_recon_fresh_{suffix}",
    }
    with psycopg.connect(database_url, autocommit=True) as conn:
        for name in names.values():
            conn.execute(f'create database "{name}" template template0')  # nome gerado aqui
    try:
        yield {k: _url_for(database_url, v) for k, v in names.items()}
    finally:
        with psycopg.connect(database_url, autocommit=True) as conn:
            for name in names.values():
                conn.execute(f'drop database if exists "{name}" with (force)')


# ------------------------------------------------------------------------- dados legados


def _user(conn, name: str, *, teacher: bool = True) -> uuid.UUID:
    uid = uuid.uuid4()
    conn.execute(
        "insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) "
        "values (%s, %s, now(), %s)",
        (uid, f"teste+{uid.hex[:10]}@example.com", Jsonb({"full_name": name})),
    )
    conn.execute(
        "insert into public.profiles (id, display_name, status) values (%s, %s, 'active') "
        "on conflict (id) do nothing",
        (uid, name),
    )
    if teacher:
        conn.execute(
            "insert into public.account_roles (user_id, role) values (%s, 'teacher')", (uid,)
        )
        conn.execute("insert into public.teacher_profiles (user_id) values (%s)", (uid,))
    return uid


def _verification(conn, teacher: uuid.UUID, status: str) -> None:
    submitted = status != "draft"
    conn.execute(
        "insert into private.teacher_verifications (teacher_id, status, qualification_kind, birth_date, "
        "institution, qualification, professional_experience, curriculum_summary, terms_version, "
        "terms_accepted_at, submitted_at, reviewed_at) values (%s, %s, 'graduated', '1990-01-02', "
        "'Universidade Fictícia', 'Licenciatura em Matemática', 'Experiência comprovável em aulas.', "
        "'Planejamento didático e acompanhamento.', 'teacher-terms-2026-11', now(), "
        "case when %s then now() - interval '2 days' end, case when %s = 'approved' then now() end)",
        (teacher, status, submitted, status),
    )


def _seed_legacy(conn) -> dict[str, uuid.UUID]:
    """Estado "de produção" anterior à reconciliação (fixture do banco descartável)."""
    submitted, approved, draft = (
        _user(conn, "Prof Enviada"),
        _user(conn, "Prof Aprovada"),
        _user(conn, "Prof Rascunho"),
    )
    _verification(conn, submitted, "submitted")
    _verification(conn, approved, "approved")
    _verification(conn, draft, "draft")
    conn.execute(
        "insert into private.teacher_verification_documents (teacher_id, document_kind, storage_path, "
        "content_type, size_bytes, version, sha256) values (%s, 'identity', %s, 'application/pdf', 120, 1, %s)",
        (submitted, f"{submitted}/{uuid.uuid4()}.pdf", hashlib.sha256(b"legado").hexdigest()),
    )
    # Aprovação legada (sem evidência confiável) e professor publicado.
    conn.execute(
        "update public.teacher_profiles set verification_status = 'approved', verified_at = now(), "
        "is_published = true, published_at = now() where user_id = %s",
        (approved,),
    )
    job = conn.execute(
        "insert into private.teacher_verification_jobs (teacher_id, status) values (%s, 'queued') returning id",
        (submitted,),
    ).fetchone()[0]
    conn.execute(
        "insert into private.teacher_verification_evidence (job_id, requirement, status) values "
        "(%s, 'identity.verified', 'unavailable')",
        (job,),
    )
    conn.execute(
        "insert into private.teacher_verification_decisions (teacher_id, decision) values "
        "(%s, 'pending_evidence'), (%s, 'approved')",
        (submitted, approved),
    )
    return {"submitted": submitted, "approved": approved, "draft": draft}


# ---------------------------------------------------------------------------- catálogo

FINGERPRINT_SQL = {
    "tables": """
        select n.nspname || '.' || c.relname as k, c.relrowsecurity::text || ' ' || coalesce(c.relacl::text, '') as v
          from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname in ('public', 'private') and c.relkind = 'r'""",
    "columns": """
        select c.relname || '.' || a.attname as k,
               format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull::text || ' ' ||
               coalesce(pg_get_expr(d.adbin, d.adrelid), '') || ' ' || a.attidentity::text as v
          from pg_attribute a join pg_class c on c.oid = a.attrelid
          join pg_namespace n on n.oid = c.relnamespace
          left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
         where n.nspname in ('public', 'private') and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped""",
    "constraints": """
        select c.conrelid::regclass::text || '.' || c.conname as k, pg_get_constraintdef(c.oid) as v
          from pg_constraint c join pg_namespace n on n.oid = c.connamespace
         where n.nspname in ('public', 'private') and c.conrelid <> 0""",
    "indexes": """
        select schemaname || '.' || indexname as k, indexdef as v from pg_indexes
         where schemaname in ('public', 'private')""",
    "triggers": """
        select t.tgrelid::regclass::text || '.' || t.tgname as k, pg_get_triggerdef(t.oid) as v
          from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
         where not t.tgisinternal and n.nspname in ('public', 'private')""",
    "policies": """
        select schemaname || '.' || tablename || '.' || policyname as k,
               cmd || ' ' || roles::text || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') as v
          from pg_policies where schemaname in ('public', 'private')
            or (schemaname = 'storage' and policyname like 'teacher_verification%')""",
    "functions": """
        select p.oid::regprocedure::text as k,
               md5(p.prosrc) || ' ' || p.prosecdef::text || ' ' || coalesce(p.proconfig::text, '') || ' ' ||
               coalesce(p.proacl::text, '') || ' ' || pg_get_function_result(p.oid) as v
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname in ('public', 'private')""",
    "enums": """
        select t.typnamespace::regnamespace::text || '.' || t.typname as k,
               string_agg(e.enumlabel, ',' order by e.enumsortorder) as v
          from pg_type t join pg_enum e on e.enumtypid = t.oid
         where t.typnamespace::regnamespace::text in ('public', 'private')
         group by 1""",
}
# Objetos que existem SÓ no banco legado, por definição: arquivo morto e o log da reconciliação.
LEGACY_ONLY = (
    "_legacy_20261126",
    "trust_schema_reconciliation_log",
    "trust_evidence_status",
    "trust_legacy_summary",
)


def fingerprint(url: str) -> dict[str, dict[str, str]]:
    with psycopg.connect(url) as conn:
        out = {}
        for kind, sql in FINGERPRINT_SQL.items():
            rows = conn.execute(sql).fetchall()
            out[kind] = {k: v for k, v in rows if not any(x in k for x in LEGACY_ONLY)}
        return out


def diff(a: dict, b: dict) -> list[str]:
    problems = []
    for kind in a:
        for k in sorted(set(a[kind]) | set(b[kind])):
            if a[kind].get(k) != b[kind].get(k):
                problems.append(f"{kind} {k}: {a[kind].get(k)!r} != {b[kind].get(k)!r}")
    return problems


# --------------------------------------------------------------------------------- testes


@pytest.fixture(scope="module")
def databases(cluster, api_database_url) -> dict[str, object]:
    _bootstrap(cluster["fresh"])
    with psycopg.connect(cluster["fresh"], autocommit=True) as conn:
        for path in _migrations(legacy=False):
            _apply(conn, path)
    _bootstrap(cluster["legacy"])
    with psycopg.connect(cluster["legacy"], autocommit=True) as conn:
        for path in _migrations(legacy=True, until="20261126003000"):
            _apply(conn, path)
        people = _seed_legacy(conn)
        before = {
            t: conn.execute(f"select count(*) from private.{t}").fetchone()[0]  # nomes fixos
            for t in (
                "teacher_verification_jobs",
                "teacher_verification_evidence",
                "teacher_verification_decisions",
            )
        }
        for path in _migrations(legacy=True, until=FIRST_RECONCILIATION, after="20261126003000"):
            _apply(conn, path)
        # Estado reportado em produção antes do hotfix.
        labels = conn.execute(
            "select string_agg(enumlabel, ',' order by enumsortorder) from pg_enum "
            "where enumtypid = 'private.teacher_credential_status'::regtype"
        ).fetchone()[0]
        assert "pending_external" not in labels
        for path in _migrations(legacy=True, after=FIRST_RECONCILIATION):
            _apply(conn, path)
    return {"people": people, "before": before}


def test_legacy_and_clean_install_converge_to_the_same_schema(cluster, databases) -> None:
    problems = diff(fingerprint(cluster["legacy"]), fingerprint(cluster["fresh"]))
    assert problems == [], "\n".join(problems[:40])


def test_reconciliation_is_idempotent_on_both_databases(cluster, databases) -> None:
    for name in ("legacy", "fresh"):
        before = fingerprint(cluster[name])
        with psycopg.connect(cluster[name], autocommit=True) as conn:
            _apply(conn, MIGRATIONS_DIR / "20261128090000_reconcile_trust_enum_values.sql")
            _apply(conn, MIGRATIONS_DIR / RECONCILE)
        assert diff(before, fingerprint(cluster[name])) == []
    with psycopg.connect(cluster["fresh"], row_factory=dict_row) as conn:
        steps = {
            r["step"]
            for r in conn.execute("select step from private.trust_schema_reconciliation_log")
        }
    # Instalação limpa: nada arquivado nem mapeado, só recriação e verificação.
    assert not steps & {
        "archive_type",
        "archive_table",
        "map_legacy_approval",
        "drop_legacy_trigger",
    }
    assert "verified" in steps


def test_legacy_data_is_preserved_and_states_are_mapped(cluster, databases) -> None:
    people, before = databases["people"], databases["before"]
    with psycopg.connect(cluster["legacy"], row_factory=dict_row) as conn:
        for table, count in before.items():
            archived = conn.execute(
                f"select count(*) as n from private.{table}_legacy_20261126"
            ).fetchone()
            assert archived["n"] == count, table
        assert (
            conn.execute(
                "select count(*) as n from private.teacher_verification_decisions_legacy_20261126 "
                "where decision::text = 'pending_evidence'"
            ).fetchone()["n"]
            == 1
        )
        types = {
            r["typname"]
            for r in conn.execute(
                "select typname from pg_type where typname like 'trust_decision%%'"
            )
        }
        assert types == {"trust_decision", "trust_decision_legacy_20261126"}
        # Dossiês reais intactos.
        status = {
            r["teacher_id"]: r["status"]
            for r in conn.execute(
                "select teacher_id, status::text from private.teacher_verifications"
            )
        }
        assert status[people["draft"]] == "draft"
        assert status[people["approved"]] == "under_review"  # aprovação legada sem evidência final
        docs = conn.execute(
            "select sha256 from private.teacher_verification_documents where teacher_id = %s",
            (people["submitted"],),
        ).fetchone()
        assert docs["sha256"] == hashlib.sha256(b"legado").hexdigest()
        profile = conn.execute(
            "select verification_status::text, is_published from public.teacher_profiles where user_id = %s",
            (people["approved"],),
        ).fetchone()
        assert profile == {"verification_status": "pending", "is_published": False}
        legacy_review = conn.execute(
            "select previous_verification_status::text as s, previous_is_published, policy "
            "from private.teacher_credential_legacy_review where teacher_id = %s",
            (people["approved"],),
        ).fetchone()
        assert legacy_review == {
            "s": "approved",
            "previous_is_published": True,
            "policy": "trust-schema-reconciliation.legacy-approval",
        }
        audit = conn.execute(
            "select action, service_name, actor_id from private.teacher_verification_audit_log "
            "where teacher_id = %s and action = 'trust.schema_reconciled'",
            (people["approved"],),
        ).fetchone()
        assert audit == {
            "action": "trust.schema_reconciled",
            "service_name": "trust-schema-reconciliation",
            "actor_id": None,
        }
        # Função legada exposta foi fechada.
        assert not conn.execute(
            "select has_function_privilege('authenticated', 'private.trust_legacy_summary()', 'execute') as ok"
        ).fetchone()["ok"]
        log = {
            r["step"]
            for r in conn.execute("select step from private.trust_schema_reconciliation_log")
        }
        assert {
            "archive_type",
            "archive_table",
            "map_legacy_approval",
            "enqueue_submitted",
            "verified",
        } <= log


def _claims(conn, uid: uuid.UUID) -> None:
    conn.execute(
        "select set_config('request.jwt.claims', %s, false)",
        (json.dumps({"sub": str(uid), "role": "authenticated"}),),
    )


def _submit_with_documents(conn, teacher: uuid.UUID) -> None:
    _claims(conn, teacher)
    conn.execute(
        "select * from private.teacher_verification_upsert('graduated', '1990-01-02', "
        "'Universidade Fictícia', 'Licenciatura em Matemática', "
        "'Experiência comprovável em reforço escolar e preparação para vestibulares.', "
        "'Atuação em aulas individuais e planejamento didático.', 'cpf', '1234', 'teacher-terms-2026-11')"
    )
    for kind in ("identity", "academic_proof"):
        data = f"%PDF-1.7 {kind} {teacher}".encode()
        path = f"{teacher}/{uuid.uuid4()}.pdf"
        conn.execute(
            "insert into storage.objects (bucket_id, name, owner_id, metadata) "
            "values ('teacher-verification', %s, %s, %s)",
            (path, str(teacher), Jsonb({"mimetype": "application/pdf", "size": len(data)})),
        )
        conn.execute(
            "select * from private.teacher_verification_register_document(%s, %s, %s, 'application/pdf', %s, false)",
            (kind, path, hashlib.sha256(data).hexdigest(), len(data)),
        )
    conn.execute("select * from private.teacher_verification_submit()")


def test_trust_engine_runs_end_to_end_on_the_reconciled_database(cluster, databases) -> None:
    people = databases["people"]
    with psycopg.connect(cluster["legacy"], autocommit=True, row_factory=dict_row) as conn:
        fresh_teacher = _user(conn, "Prof Pós-Reconciliação")
        _submit_with_documents(conn, fresh_teacher)
        jobs = conn.execute(
            "select teacher_id from private.teacher_verification_jobs where status = 'pending'"
        ).fetchall()
        assert {people["submitted"], fresh_teacher} <= {r["teacher_id"] for r in jobs}

    api_url = _url_for(
        cluster["legacy"],
        conninfo_to_dict(cluster["legacy"])["dbname"],
        user="edusearch_api",
        password=API_ROLE_TEST_PASSWORD,
    )
    database = Database(api_url, min_size=0, max_size=2, connect_timeout=5)
    database.open()
    try:
        summary = VerificationDispatcher(
            database,
            identity_provider=NotConfiguredIdentityProvider(),
            academic_registry=NotConfiguredAcademicRegistry(),
            terms_version="teacher-terms-2026-11",
        ).dispatch(10)
    finally:
        database.close()
    assert summary["approved"] == 0  # sem fontes confiáveis, nunca aprova
    assert summary["pending_external"] >= 1 and summary["changes_requested"] >= 1

    with psycopg.connect(cluster["legacy"], autocommit=True, row_factory=dict_row) as conn:
        status = {
            r["teacher_id"]: r["status"]
            for r in conn.execute(
                "select teacher_id, status::text from private.teacher_verifications"
            )
        }
        assert status[fresh_teacher] == "pending_external"
        # Documento legado sem inspeção de conteúdo: correção solicitada (reenvio com inspeção).
        assert status[people["submitted"]] == "changes_requested"
        decisions = conn.execute(
            "select decision::text, actor_kind::text from private.teacher_verification_decisions "
            "where teacher_id = %s",
            (fresh_teacher,),
        ).fetchall()
        assert decisions == [{"decision": "pending_external", "actor_kind": "service"}]
        outbox = {
            r["template_alias"]
            for r in conn.execute(
                "select template_alias from private.notification_outbox where recipient_user_id = any(%s)",
                ([fresh_teacher, people["submitted"]],),
            )
        }
        assert {
            "edusearch-credenciamento-recebido-v1",
            "edusearch-credenciamento-correcao-v1",
        } <= outbox

        # Contestação da decisão pending_external.
        _claims(conn, fresh_teacher)
        conn.execute(
            "select private.teacher_verification_contest(%s)",
            ("Meu diploma é digital e pode ser validado no portal do emissor.",),
        )
        open_contest = conn.execute(
            "select status::text from private.teacher_verification_contestations where teacher_id = %s",
            (fresh_teacher,),
        ).fetchone()
        assert open_contest == {"status": "open"}
        assert (
            conn.execute(
                "select count(*) as n from private.teacher_verification_audit_log where teacher_id = %s",
                (fresh_teacher,),
            ).fetchone()["n"]
            >= 2
        )

        # Publicação sem credenciamento aprovado continua bloqueada.
        with pytest.raises(psycopg.errors.RaiseException, match="teacher_credential_required"):
            conn.execute(
                "update public.teacher_profiles set verification_status = 'approved', verified_at = now(), "
                "is_published = true, published_at = now() where user_id = %s",
                (fresh_teacher,),
            )
