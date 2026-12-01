"""Aceite jurídico versionado com banco real: RLS, imutabilidade, reaceite e versão candidata."""

import hashlib
import random
import uuid
from collections.abc import Iterator

import psycopg
import pytest

from tests.db.conftest import REPO_ROOT
from tests.db.test_lesson_protection_db import tk
from tests.db.test_payments_db import (  # noqa: F401 — fixtures reutilizadas
    abacate,
    checkout,
    client,
    make_client,
    people,
    slot,
)
from tests.db.test_scheduling_db import book, cipher, google  # noqa: F401

DOCS = (
    "termos-de-uso",
    "politica-de-privacidade",
    "politica-de-cookies",
    "termos-do-professor",
    "cancelamento-reembolso",
    "protecao-de-aula",
    "diretrizes-da-comunidade",
)


class Versions:
    """FIXTURE DE TESTE: publica versões fictícias no banco descartável e remove no final.

    Em produção, só uma migration promove uma versão, após a validação jurídica.
    """

    def __init__(self, admin: psycopg.Connection) -> None:
        self._admin = admin
        self.created: list[uuid.UUID] = []

    def publish(
        self,
        document: str,
        *,
        audience: str = "all",
        kind: str = "accept",
        reaccept: bool = False,
    ) -> uuid.UUID:
        version = f"{random.randint(100, 999)}.{random.randint(0, 999)}"  # noqa: S311
        vid = self._admin.execute(
            "insert into public.legal_document_versions "
            "(document, version, audience, acceptance_kind, requires_reacceptance, summary) "
            "values (%s, %s, %s, %s, %s, 'Versão fictícia de teste') returning id",
            (document, version, audience, kind, reaccept),
        ).fetchone()["id"]
        self.created.append(vid)
        self._admin.execute(
            "update public.legal_document_versions set status = 'superseded' "
            "where document = %s and status = 'current'",
            (document,),
        )
        self._admin.execute(
            "update public.legal_document_versions set status = 'current', "
            "content_sha256 = %s, effective_at = now() where id = %s",
            (hashlib.sha256(version.encode()).hexdigest(), vid),
        )
        return vid

    def cleanup(self) -> None:
        if not self.created:
            return
        # Só no banco descartável: o dono do schema desliga os gatilhos de imutabilidade para
        # remover os dados fictícios. Os testes abaixo provam que, ligados, eles bloqueiam tudo.
        self._admin.execute("alter table public.legal_acceptances disable trigger user")
        self._admin.execute("alter table public.legal_document_versions disable trigger user")
        try:
            self._admin.execute(
                "delete from public.legal_acceptances where document_version_id = any(%s)",
                (self.created,),
            )
            self._admin.execute(
                "delete from public.legal_document_versions where id = any(%s)", (self.created,)
            )
        finally:
            self._admin.execute("alter table public.legal_acceptances enable trigger user")
            self._admin.execute("alter table public.legal_document_versions enable trigger user")


@pytest.fixture
def versions(admin) -> Iterator[Versions]:
    v = Versions(admin)
    yield v
    v.cleanup()


def mine(client, people, who="s1"):
    r = client.get("/v1/me/legal", headers=tk(people, who))
    assert r.status_code == 200, r.text
    return r.json()


def accept(client, people, docs, who="s1", context="signup"):
    return client.post(
        "/v1/me/legal/acceptances",
        json={"documents": list(docs), "context": context},
        headers=tk(people, who),
    )


def test_v1_is_only_a_candidate_and_nothing_can_be_accepted(client, people) -> None:
    catalog = client.get("/v1/legal/documents")
    assert catalog.status_code == 200, catalog.text
    body = catalog.json()
    v1 = {x["document"]: x for x in body["versions"] if x["version"] == "1.0"}
    assert set(v1) == set(DOCS)
    assert all(x["status"] == "candidate" and x["effective_at"] is None for x in v1.values())
    assert body["acceptance_open"] is False
    inst = body["institution"]
    assert inst["cnpj"] == "68.154.130/0001-12" and inst["brand"] == "VyteTech Solutions"
    assert inst["registered_name"] is None and inst["address"] is None
    assert inst["legal_form"] == "MEI" and inst["location"] == "São Paulo – SP, Brasil"
    # Nada vigente: nenhuma pendência e nenhum aceite possível.
    assert mine(client, people)["pending"] == []
    refused = accept(client, people, ["termos-de-uso"])
    assert refused.status_code == 409 and refused.json()["code"] == "legal_document_not_current"


def test_acceptance_records_server_time_and_the_exact_version(
    client, people, versions, admin
) -> None:
    terms = versions.publish("termos-de-uso")
    versions.publish("politica-de-privacidade", kind="acknowledge")
    versions.publish("politica-de-cookies", kind="informative")
    versions.publish("termos-do-professor", audience="teacher")
    versions.publish("cancelamento-reembolso", audience="student")

    pending = {p["document"] for p in mine(client, people)["pending"]}
    assert pending == {"termos-de-uso", "politica-de-privacidade", "cancelamento-reembolso"}
    teacher_pending = {p["document"] for p in mine(client, people, "teacher")["pending"]}
    assert teacher_pending == {"termos-de-uso", "politica-de-privacidade", "termos-do-professor"}

    done = accept(client, people, ["termos-de-uso", "politica-de-privacidade"])
    assert done.status_code == 201, done.text
    body = done.json()
    assert {p["document"] for p in body["pending"]} == {"cancelamento-reembolso"}
    rows = admin.execute(
        "select document, version, acceptance_kind, context, accepted_at, document_version_id "
        "from public.legal_acceptances where user_id = %s order by document",
        (people["s1"],),
    ).fetchall()
    assert [r["document"] for r in rows] == ["politica-de-privacidade", "termos-de-uso"]
    assert rows[0]["acceptance_kind"] == "acknowledge" and rows[1]["acceptance_kind"] == "accept"
    assert rows[1]["document_version_id"] == terms and rows[1]["context"] == "signup"
    # Repetir é idempotente: um único registro por versão.
    assert accept(client, people, ["termos-de-uso"]).status_code == 201
    count = admin.execute(
        "select count(*) as n from public.legal_acceptances where user_id = %s and document = %s",
        (people["s1"], "termos-de-uso"),
    ).fetchone()["n"]
    assert count == 1
    # Documento informativo não aceita registro.
    informative = accept(client, people, ["politica-de-cookies"])
    assert informative.status_code == 422
    # Outra pessoa não vê os aceites de s1.
    assert mine(client, people, "s2")["acceptances"] == []


def test_reacceptance_preserves_previous_acceptances(client, people, versions, admin) -> None:
    first = versions.publish("termos-de-uso")
    assert accept(client, people, ["termos-de-uso"]).status_code == 201
    assert mine(client, people)["pending"] == []
    # Nova versão SEM exigência de reaceite: nada pendente.
    versions.publish("termos-de-uso", reaccept=False)
    assert mine(client, people)["pending"] == []
    # Nova versão que EXIGE reaceite: volta a ficar pendente.
    third = versions.publish("termos-de-uso", reaccept=True)
    assert [p["id"] for p in mine(client, people)["pending"]] == [str(third)]
    assert accept(client, people, ["termos-de-uso"], context="reacceptance").status_code == 201
    history = mine(client, people)["acceptances"]
    assert [h["context"] for h in history] == ["reacceptance", "signup"]
    kept = admin.execute(
        "select document_version_id from public.legal_acceptances where user_id = %s "
        "order by accepted_at",
        (people["s1"],),
    ).fetchall()
    assert [r["document_version_id"] for r in kept] == [first, third]
    statuses = admin.execute(
        "select status from public.legal_document_versions where id = %s", (first,)
    ).fetchone()
    assert statuses["status"] == "superseded"


def test_acceptances_cannot_be_changed_or_deleted_by_anyone(
    client, people, versions, admin, as_user
) -> None:
    versions.publish("termos-de-uso")
    assert accept(client, people, ["termos-de-uso"]).status_code == 201
    me = as_user(people["s1"])
    for sql in (
        "update public.legal_acceptances set accepted_at = now() - interval '1 year'",
        "update public.legal_acceptances set version = '0.1'",
        "delete from public.legal_acceptances",
    ):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            me.execute(sql)
    # Nem o dono do schema altera: o gatilho bloqueia UPDATE, DELETE e TRUNCATE.
    for sql in (
        "update public.legal_acceptances set accepted_at = now() - interval '1 year' "
        "where user_id = %s",
        "delete from public.legal_acceptances where user_id = %s",
    ):
        with pytest.raises(psycopg.errors.RaiseException, match="legal_acceptance_immutable"):
            admin.execute(sql, (people["s1"],))
    with pytest.raises(psycopg.errors.RaiseException, match="legal_acceptance_immutable"):
        admin.execute("truncate public.legal_acceptances")


def test_rls_blocks_forged_or_premature_acceptances(people, versions, admin, as_user) -> None:
    current = versions.publish("termos-de-uso")
    candidate = admin.execute(
        "select id from public.legal_document_versions "
        "where document = 'termos-do-professor' and version = '1.0'"
    ).fetchone()["id"]
    me = as_user(people["s1"])
    # Em nome de outra pessoa.
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        me.execute(
            "insert into public.legal_acceptances (user_id, document_version_id, context) "
            "values (%s, %s, 'signup')",
            (people["s2"], current),
        )
    # Versão candidata (não vigente): barrada pelo gatilho (antes do RLS) ou pela política.
    with pytest.raises(
        (psycopg.errors.InsufficientPrivilege, psycopg.errors.RaiseException),
        match="legal_document_not_current|row-level security",
    ):
        me.execute(
            "insert into public.legal_acceptances (user_id, document_version_id, context) "
            "values (%s, %s, 'signup')",
            (people["s1"], candidate),
        )
    # Data retroativa ou versão forjada: colunas fora do grant.
    for column, value in (("accepted_at", "2020-01-01"), ("version", "0.1")):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            me.execute(
                f"insert into public.legal_acceptances (user_id, document_version_id, context, "  # noqa: S608
                f"{column}) values (%s, %s, 'signup', %s)",
                (people["s1"], current, value),
            )
    # Pelo caminho permitido, o servidor define documento, versão e horário.
    assert (
        me.execute(
            "insert into public.legal_acceptances (user_id, document_version_id, context) "
            "values (%s, %s, 'account')",
            (people["s1"], current),
        )
        == 1
    )


def test_published_versions_are_immutable(versions, admin) -> None:
    vid = versions.publish("diretrizes-da-comunidade")
    with pytest.raises(psycopg.errors.RaiseException, match="legal_version_immutable"):
        admin.execute(
            "update public.legal_document_versions set summary = 'reescrito' where id = %s", (vid,)
        )
    with pytest.raises(psycopg.errors.RaiseException, match="legal_version_immutable"):
        admin.execute("delete from public.legal_document_versions where id = %s", (vid,))
    with pytest.raises(psycopg.errors.RaiseException, match="legal_version_invalid_transition"):
        admin.execute(
            "update public.legal_document_versions set status = 'candidate' where id = %s", (vid,)
        )
    # Duas versões vigentes do mesmo documento são impossíveis.
    other = admin.execute(
        "select id from public.legal_document_versions "
        "where document = 'diretrizes-da-comunidade' and version = '1.0'"
    ).fetchone()["id"]
    with pytest.raises(psycopg.errors.UniqueViolation):
        admin.execute(
            "update public.legal_document_versions set status = 'current', content_sha256 = %s, "
            "effective_at = now() where id = %s",
            ("0" * 64, other),
        )
    # Vigente sem hash ou data é recusada.
    with pytest.raises(psycopg.errors.CheckViolation):
        admin.execute(
            "insert into public.legal_document_versions (document, version, status, audience, "
            "acceptance_kind, summary) values ('termos-de-uso', '99.99', 'current', 'all', "
            "'accept', 'sem hash')"
        )


def test_anonymous_reads_versions_but_never_acceptances(anon) -> None:
    assert len(anon.rows("select id from public.legal_document_versions")) >= 7
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        anon.rows("select id from public.legal_acceptances")


# ------------------------------------------------- contratação exige os aceites vigentes


def missing(admin, uid) -> list[str]:
    return admin.execute("select private.legal_missing_documents(%s) as m", (uid,)).fetchone()["m"]


def test_without_current_versions_booking_needs_no_acceptance(client, people, admin) -> None:
    # Situação atual (1.0 candidata): nada é exigido e a contratação segue normalmente.
    assert missing(admin, people["s1"]) == [] and missing(admin, people["teacher"]) == []
    r = checkout(client, people, slot(client, people))
    assert r.status_code == 201, r.text


def test_checkout_requires_student_then_teacher_current_acceptances(
    client, people, versions, admin
) -> None:
    versions.publish("termos-de-uso")
    versions.publish("politica-de-privacidade", kind="acknowledge")
    versions.publish("politica-de-cookies", kind="informative")  # nunca exigido
    versions.publish("termos-do-professor", audience="teacher")
    versions.publish("cancelamento-reembolso", audience="student")
    starts = slot(client, people)
    before = admin.execute(
        "select count(*) as n from public.lessons where student_id = %s", (people["s1"],)
    ).fetchone()["n"]

    r = checkout(client, people, starts)
    assert r.status_code == 409 and r.json()["code"] == "legal_acceptance_required", r.text
    assert "Termos de Uso" in r.json()["detail"]
    # Nada foi criado: nem aula, nem cobrança, nem Pix.
    after = admin.execute(
        "select count(*) as n from public.lessons where student_id = %s", (people["s1"],)
    ).fetchone()["n"]
    assert after == before

    docs = ["termos-de-uso", "politica-de-privacidade", "cancelamento-reembolso"]
    assert accept(client, people, docs, context="booking").status_code == 201
    r = checkout(client, people, starts)
    # O professor também precisa estar em dia; a resposta não expõe os documentos dele.
    assert r.status_code == 409 and r.json()["code"] == "teacher_legal_acceptance_required"
    assert "Termos do Professor" not in r.json()["detail"]

    teacher_docs = ["termos-de-uso", "politica-de-privacidade", "termos-do-professor"]
    assert accept(client, people, teacher_docs, who="teacher", context="account").status_code == 201
    r = checkout(client, people, starts)
    assert r.status_code == 201, r.text


def test_free_booking_path_is_guarded_too(client, people, versions) -> None:
    versions.publish("termos-de-uso")
    starts = slot(client, people, skip=1)
    r = book(client, people["teacher"], people["tokens"][people["s1"]], starts)
    # Agenda de testes: mesma regra (o caminho sem Pix não contorna o aceite).
    assert r.status_code == 409 and r.json()["code"] == "legal_acceptance_required", r.text
    assert accept(client, people, ["termos-de-uso"]).status_code == 201
    assert accept(client, people, ["termos-de-uso"], who="teacher").status_code == 201
    r = book(client, people["teacher"], people["tokens"][people["s1"]], starts)
    assert r.status_code == 201, r.text


def test_database_trigger_is_the_final_guarantee(people, versions, admin) -> None:
    """Mesmo fora da API (operador, função nova), a aula não nasce sem os aceites."""
    versions.publish("termos-de-uso")
    subject = admin.execute("select id from public.subjects where slug = 'matematica'").fetchone()
    with pytest.raises(psycopg.errors.RaiseException) as exc:
        admin.execute(
            "insert into public.lessons (teacher_id, student_id, subject_id, starts_at, ends_at,"
            " idempotency_key) values (%s, %s, %s, (date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '3 days 12 hours') at time zone 'America/Sao_Paulo',"
            " (date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '3 days 13 hours') at time zone 'America/Sao_Paulo', gen_random_uuid())",
            (people["teacher"], people["s1"], subject["id"]),
        )
    assert exc.value.diag.message_primary == "legal_acceptance_required"
    assert exc.value.diag.message_detail == "termos-de-uso"


def test_sql_rule_matches_the_api_pending_rule(client, people, versions, admin) -> None:
    """private.legal_missing_documents == app.legal.pending_versions (o que o app pede)."""
    first = versions.publish("termos-de-uso")
    versions.publish("diretrizes-da-comunidade")
    versions.publish("politica-de-privacidade", kind="acknowledge")
    versions.publish("termos-do-professor", audience="teacher")
    versions.publish("cancelamento-reembolso", audience="student")
    assert accept(client, people, ["termos-de-uso", "diretrizes-da-comunidade"]).status_code == 201
    # Nova versão SEM reaceite (diretrizes) e COM reaceite (termos).
    versions.publish("diretrizes-da-comunidade", reaccept=False)
    second = versions.publish("termos-de-uso", reaccept=True)
    assert first != second
    for who in ("s1", "s2", "teacher"):
        api = sorted(p["document"] for p in mine(client, people, who)["pending"])
        assert missing(admin, people[who]) == api, who


# ------------------------------------------------- promoção preparada (nunca aplicada aqui)


def _promotion_module():
    import importlib.util

    path = REPO_ROOT / "apps" / "api" / "scripts" / "legal_promotion.py"
    spec = importlib.util.spec_from_file_location("legal_promotion", path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    __import__("sys").modules["legal_promotion"] = mod  # @dataclass resolve o módulo por nome
    spec.loader.exec_module(mod)
    return mod


def test_prepared_promotion_is_atomic_and_rolled_back_here(admin) -> None:
    """Aplica a migration preparada numa transação DESFEITA: valida sem promover nada."""
    lp = _promotion_module()
    docs = lp.load_docs()
    sql = lp.render(docs, "2030-01-15")
    with admin.transaction(force_rollback=True):
        admin.execute(sql)
        rows = admin.execute(
            "select document, status, content_sha256, effective_at"
            " from public.legal_document_versions where version = '1.0'"
        ).fetchall()
        assert {r["document"] for r in rows} == set(DOCS)
        assert all(r["status"] == "current" for r in rows)
        assert {r["document"]: r["content_sha256"] for r in rows} == {
            d: docs[d].sha256 for d in DOCS
        }
        eff = admin.execute(
            "select distinct (effective_at at time zone 'America/Sao_Paulo')::text as t"
            " from public.legal_document_versions where version = '1.0'"
        ).fetchall()
        assert [e["t"] for e in eff] == ["2030-01-15 00:00:00"]
        # Tudo ou nada: aplicar de novo não encontra candidatas e falha sem mudar nada.
        with pytest.raises(psycopg.errors.RaiseException):
            with admin.transaction():
                admin.execute(sql)
    after = admin.execute(
        "select status, content_sha256 from public.legal_document_versions where version = '1.0'"
    ).fetchall()
    assert all(r["status"] == "candidate" and r["content_sha256"] is None for r in after)
