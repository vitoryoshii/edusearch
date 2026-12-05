"""Agenda V1 para produção, com banco real, Google e AbacatePay FALSOS (sem rede, sem dinheiro).

Cobre o estágio ``production`` (beta fechado: admissão, documentos vigentes, só checkout,
isolamento de quem está fora), o interruptor de emergência, horários extras e bloqueios (API,
RLS, gatilhos, reagendamento) e a reserva paga que só vira aula confirmada após o webhook.
"""

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import psycopg
import pytest

from tests.db.test_legal_db import Versions, accept
from tests.db.test_payments_db import (  # noqa: F401 — fixtures reutilizadas
    abacate,
    charge_of,
    checkout,
    client,
    make_client,
    people,
    post_webhook,
    slot,
    webhook_body,
)
from tests.db.test_scheduling_db import auth, cipher, google, local_at  # noqa: F401

BOOKING_DOCS = (
    ("termos-de-uso", "all"),
    ("politica-de-privacidade", "all"),
    ("termos-do-professor", "teacher"),
    ("cancelamento-reembolso", "student"),
    ("protecao-de-aula", "all"),
)


def tk(people, who: str) -> dict[str, str]:
    return auth(people["tokens"][people[who]])


@pytest.fixture
def admit(admin) -> Iterator:
    """Coloca contas na allowlist de admissão (operação manual em produção) e remove no fim."""
    added: list[str] = []

    def _admit(*uids) -> None:
        for uid in uids:
            email = admin.execute("select email from auth.users where id = %s", (uid,)).fetchone()[
                "email"
            ]
            admin.execute(
                "insert into private.signup_allowlist (email, note) values (%s, 'teste') "
                "on conflict do nothing",
                (email.lower(),),
            )
            added.append(email.lower())

    yield _admit
    for email in added:
        admin.execute("delete from private.signup_allowlist where email = %s", (email,))


@pytest.fixture
def versions(admin) -> Iterator[Versions]:
    v = Versions(admin)
    yield v
    v.cleanup()


def publish_booking_docs(versions: Versions) -> None:
    for doc, audience in BOOKING_DOCS:
        versions.publish(doc, audience=audience)


def accept_all(client, people) -> None:
    student = ["termos-de-uso", "politica-de-privacidade", "cancelamento-reembolso"]
    teacher = ["termos-de-uso", "politica-de-privacidade", "termos-do-professor"]
    assert (
        accept(client, people, [*student, "protecao-de-aula"], context="booking").status_code == 201
    )
    assert accept(client, people, [*teacher, "protecao-de-aula"], who="teacher").status_code == 201


def book(client, people, starts_at, who="s1"):
    return client.post(
        "/v1/lessons",
        json={
            "teacher_id": str(people["teacher"]),
            "subject": "matematica",
            "starts_at": starts_at,
            "duration_minutes": 60,
            "idempotency_key": str(uuid.uuid4()),
        },
        headers=tk(people, who),
    )


def status(client, people, who="s1") -> dict:
    r = client.get("/v1/scheduling/status", headers=tk(people, who))
    assert r.status_code == 200, r.text
    return r.json()


def lessons_of(admin, student) -> int:
    return admin.execute(
        "select count(*) as n from public.lessons where student_id = %s", (student,)
    ).fetchone()["n"]


# ------------------------------------------------------------------ estágio production


def test_production_requires_admission_and_hides_teachers_outside_the_beta(
    make_client, people, admit, admin
) -> None:
    prod = make_client(scheduling="production")
    st = status(prod, people)
    assert st["stage"] == "production" and st["admitted"] is False
    assert st["bookings_open"] is False and st["blocked_reason"] == "not_admitted"
    for path in (
        "/v1/teachers",
        f"/v1/teachers/{people['teacher']}",
        f"/v1/teachers/{people['teacher']}/slots?duration=60",
    ):
        r = prod.get(path, headers=tk(people, "s1"))
        assert (r.status_code, r.json()["code"]) == (403, "scheduling_not_admitted"), path

    # Aluno admitido, professor ainda fora do beta: o professor simplesmente não aparece.
    admit(people["s1"])
    assert prod.get("/v1/teachers", headers=tk(people, "s1")).json() == []
    for path in (
        f"/v1/teachers/{people['teacher']}",
        f"/v1/teachers/{people['teacher']}/slots?duration=60",
    ):
        assert prod.get(path, headers=tk(people, "s1")).json()["code"] == "teacher_not_found"

    admit(people["teacher"])
    ids = [t["id"] for t in prod.get("/v1/teachers", headers=tk(people, "s1")).json()]
    assert ids == [str(people["teacher"])]
    # Conta fora do beta também não marca aula pelo checkout (nada é criado).
    before = lessons_of(admin, people["s2"])
    r = checkout(prod, people, slot(make_client(), people), who="s2")
    assert (r.status_code, r.json()["code"]) == (403, "scheduling_not_admitted")
    assert lessons_of(admin, people["s2"]) == before


def test_production_refuses_free_test_lessons(make_client, people, admit, versions) -> None:
    admit(people["s1"], people["teacher"])
    publish_booking_docs(versions)
    prod = make_client(scheduling="production")
    st = status(prod, people)
    assert st["bookings_open"] is True and st["test_lessons_enabled"] is False
    r = book(prod, people, slot(prod, people))
    assert (r.status_code, r.json()["code"]) == (403, "test_lessons_disabled")


def test_production_requires_current_booking_documents(make_client, people, admit, admin) -> None:
    admit(people["s1"], people["teacher"])
    prod = make_client(scheduling="production")
    st = status(prod, people)
    assert st["bookings_open"] is False
    assert st["blocked_reason"] == "legal_documents_not_current"
    before = lessons_of(admin, people["s1"])
    r = checkout(prod, people, slot(prod, people))
    assert (r.status_code, r.json()["code"]) == (503, "legal_documents_not_current")
    assert lessons_of(admin, people["s1"]) == before


def test_production_booking_is_only_a_hold_until_payment_is_confirmed(
    make_client, people, admit, versions, abacate, admin
) -> None:
    admit(people["s1"], people["teacher"])
    publish_booking_docs(versions)
    prod = make_client(scheduling="production")
    accept_all(prod, people)

    starts = slot(prod, people)
    r = checkout(prod, people, starts)
    assert r.status_code == 201, r.text
    payment = r.json()
    # Preço do servidor (cadastro do professor), nunca do cliente.
    assert payment["amount_cents"] == 8000
    lesson = admin.execute(
        "select status::text, is_test, meet_url from public.lessons where id = %s",
        (payment["lesson"]["id"],),
    ).fetchone()
    # Sem pagamento confirmado: só uma reserva temporária, sem Meet e sem aula "paga".
    assert lesson == {"status": "awaiting_payment", "is_test": False, "meet_url": None}
    mine = prod.get("/v1/me/lessons", headers=tk(people, "s1")).json()
    held = next(x for x in mine if x["id"] == payment["lesson"]["id"])
    assert held["status"] == "awaiting_payment" and held["meet_url"] is None
    assert held["payment"]["status"] != "paid"

    # O horário fica ocupado para os outros enquanto o Pix vale.
    assert (
        starts
        not in prod.get(
            f"/v1/teachers/{people['teacher']}/slots?duration=60&days=3", headers=tk(people, "s1")
        ).json()["slots"]
    )

    charge = charge_of(abacate, payment)
    abacate.pay(charge["id"])
    assert post_webhook(prod, webhook_body(charge)).json()["outcome"] == "confirmed"
    after = admin.execute(
        "select status::text from public.lessons where id = %s", (payment["lesson"]["id"],)
    ).fetchone()
    assert after["status"] == "scheduled"


def test_tampered_price_is_refused(make_client, people) -> None:
    r = checkout(make_client(), people, slot(make_client(), people), price_cents=1)
    assert r.status_code == 422  # campo desconhecido: o preço nunca vem do cliente


# ------------------------------------------------------------------ interruptor de emergência


def test_kill_switch_pauses_new_bookings_but_keeps_existing_lessons(
    make_client, people, admin
) -> None:
    normal = make_client()
    lesson = book(normal, people, slot(normal, people))
    assert lesson.status_code == 201, lesson.text

    paused = make_client(paused=True)
    st = status(paused, people)
    assert st["bookings_paused"] is True and st["blocked_reason"] == "bookings_paused"
    assert st["bookings_open"] is False and st["test_lessons_enabled"] is False
    before = lessons_of(admin, people["s1"])
    r = book(paused, people, slot(paused, people, skip=2))
    assert (r.status_code, r.json()["code"]) == (503, "scheduling_bookings_paused")
    r = checkout(paused, people, slot(paused, people, skip=3))
    assert (r.status_code, r.json()["code"]) == (503, "scheduling_bookings_paused")
    assert lessons_of(admin, people["s1"]) == before
    # Consultar e cancelar continuam funcionando.
    assert paused.get("/v1/me/lessons", headers=tk(people, "s1")).status_code == 200
    lesson_id = lesson.json()["id"]
    cancelled = paused.post(f"/v1/lessons/{lesson_id}/cancel", headers=tk(people, "s1"))
    assert cancelled.status_code == 200, cancelled.text


def test_stage_off_blocks_checkout_too(make_client, people, admin) -> None:
    starts = slot(make_client(), people)
    off = make_client(scheduling="off")
    before = lessons_of(admin, people["s1"])
    r = checkout(off, people, starts)
    assert (r.status_code, r.json()["code"]) == (403, "scheduling_disabled")
    assert lessons_of(admin, people["s1"]) == before
    assert status(off, people)["blocked_reason"] == "scheduling_disabled"


# ------------------------------------------------------------------ horários extras e bloqueios


def exception(client, people, kind, start, end, who="teacher", note=None):
    body = {"kind": kind, "starts_at": start.isoformat(), "ends_at": end.isoformat()}
    if note:
        body["note"] = note
    return client.post("/v1/me/availability/exceptions", json=body, headers=tk(people, who))


def only_monday_morning(client, people) -> None:
    r = client.put(
        "/v1/me/availability",
        json={"windows": [{"weekday": "seg", "start": "08:00", "end": "09:00"}]},
        headers=tk(people, "teacher"),
    )
    assert r.status_code == 200, r.text


def next_non_monday(days: int = 3) -> int:
    while (datetime.now(UTC) + timedelta(days=days) - timedelta(hours=3)).isoweekday() == 1:
        days += 1
    return days


def slots(client, people, days=10) -> list[str]:
    r = client.get(
        f"/v1/teachers/{people['teacher']}/slots?duration=60&days={days}",
        headers=tk(people, "s1"),
    )
    assert r.status_code == 200, r.text
    return r.json()["slots"]


def as_utc(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def test_extra_hours_open_bookable_slots_on_a_specific_date(client, people) -> None:
    only_monday_morning(client, people)
    day = next_non_monday()
    start = local_at(day, 18)
    before = {as_utc(s) for s in slots(client, people)}
    assert start not in before

    r = exception(client, people, "extra", start, start + timedelta(hours=2), note="Plantão")
    assert r.status_code == 201, r.text
    after = {as_utc(s) for s in slots(client, people)}
    assert {start, start + timedelta(minutes=30), start + timedelta(hours=1)} <= after
    assert start + timedelta(minutes=90) not in after  # aula de 60 min não cabe

    # O aluno nunca vê a observação nem a lista de exceções do professor.
    assert "Plantão" not in str(
        client.get(f"/v1/teachers/{people['teacher']}", headers=tk(people, "s1")).json()
    )
    denied = client.get("/v1/me/availability/exceptions", headers=tk(people, "s1"))
    assert (denied.status_code, denied.json()["code"]) == (403, "role_required")

    booked = book(client, people, start.isoformat())
    assert booked.status_code == 201, booked.text
    # Horário extra com aula dentro não pode ser removido.
    extra_id = r.json()["id"]
    removed = client.delete(
        f"/v1/me/availability/exceptions/{extra_id}", headers=tk(people, "teacher")
    )
    assert (removed.status_code, removed.json()["code"]) == (409, "availability_extra_has_lessons")


def test_block_removes_slots_and_is_enforced_by_the_database(client, people, admin) -> None:
    day = 4
    start = local_at(day, 9)
    end = local_at(day, 13)
    r = exception(client, people, "blocked", start, end, note="Consulta médica")
    assert r.status_code == 201, r.text
    free = {as_utc(s) for s in slots(client, people)}
    assert not any(start <= s < end for s in free)
    assert local_at(day, 14) in free  # fora do bloqueio continua livre

    refused = book(client, people, local_at(day, 10).isoformat())
    assert refused.status_code == 409, refused.text

    # Mesmo pulando a API, o banco recusa aula dentro do bloqueio.
    subject = admin.execute("select id from public.subjects where slug = 'matematica'").fetchone()[
        "id"
    ]
    with pytest.raises(psycopg.errors.CheckViolation):
        with admin.transaction():
            admin.execute(
                "insert into public.lessons (teacher_id, student_id, subject_id, starts_at, ends_at,"
                " idempotency_key) values (%s, %s, %s, %s, %s, gen_random_uuid())",
                (people["teacher"], people["s1"], subject, local_at(day, 10), local_at(day, 11)),
            )

    listed = client.get("/v1/me/availability/exceptions", headers=tk(people, "teacher")).json()
    assert [(x["kind"], x["note"]) for x in listed["exceptions"]] == [
        ("blocked", "Consulta médica")
    ]
    removed = client.delete(
        f"/v1/me/availability/exceptions/{r.json()['id']}", headers=tk(people, "teacher")
    )
    assert removed.status_code == 204
    assert local_at(day, 10) in {as_utc(s) for s in slots(client, people)}


def test_block_over_an_existing_lesson_is_refused(client, people) -> None:
    starts = local_at(5, 15)
    assert book(client, people, starts.isoformat()).status_code == 201
    r = exception(client, people, "blocked", local_at(5, 14), local_at(5, 18))
    assert (r.status_code, r.json()["code"]) == (409, "availability_block_has_lessons")


@pytest.mark.parametrize(
    ("kind", "start_offset", "length", "code"),
    [
        ("blocked", timedelta(days=-2), timedelta(hours=1), "availability_exception_out_of_range"),
        ("blocked", timedelta(days=200), timedelta(hours=1), "availability_exception_out_of_range"),
        ("blocked", timedelta(days=2), timedelta(days=40), "invalid_availability_exception"),
        ("extra", timedelta(days=2), timedelta(hours=13), "invalid_availability_exception"),
    ],
)
def test_invalid_exceptions_are_refused(client, people, kind, start_offset, length, code) -> None:
    start = local_at(0, 10) + start_offset
    r = exception(client, people, kind, start, start + length)
    assert (r.status_code, r.json()["code"]) == (422, code), r.text


def test_exception_validation_and_isolation(client, people, users, make_token) -> None:
    start = local_at(3, 10)
    bad = client.post(
        "/v1/me/availability/exceptions",
        json={
            "kind": "blocked",
            "starts_at": "2026-12-20T10:00:00",
            "ends_at": "2026-12-20T11:00:00",
        },
        headers=tk(people, "teacher"),
    )
    assert bad.status_code == 422  # sem fuso
    odd = exception(
        client, people, "blocked", start + timedelta(minutes=7), start + timedelta(hours=1)
    )
    assert odd.status_code == 422
    first = exception(client, people, "blocked", start, start + timedelta(hours=2))
    assert first.status_code == 201
    overlap = exception(
        client, people, "blocked", start + timedelta(hours=1), start + timedelta(hours=3)
    )
    assert (overlap.status_code, overlap.json()["code"]) == (409, "availability_exception_overlap")

    # Outro professor não lê nem remove (RLS): 404, sem revelar existência.
    other = users.create("Outro Prof")
    other_tk = make_token(other)
    client.post("/v1/me/roles", json={"role": "teacher"}, headers=auth(other_tk))
    from tests.test_onboarding_api import TEACHER

    client.put("/v1/me/teacher-profile", json=TEACHER, headers=auth(other_tk))
    assert (
        client.get("/v1/me/availability/exceptions", headers=auth(other_tk)).json()["exceptions"]
        == []
    )
    gone = client.delete(
        f"/v1/me/availability/exceptions/{first.json()['id']}", headers=auth(other_tk)
    )
    assert (gone.status_code, gone.json()["code"]) == (404, "availability_exception_not_found")


def test_suspended_teacher_cannot_change_exceptions(client, people, admin) -> None:
    admin.execute(
        "update public.profiles set status = 'suspended' where id = %s", (people["teacher"],)
    )
    try:
        r = exception(client, people, "blocked", local_at(3, 10), local_at(3, 11))
        assert (r.status_code, r.json()["code"]) == (403, "account_suspended")
    finally:
        admin.execute(
            "update public.profiles set status = 'active' where id = %s", (people["teacher"],)
        )


def test_exceptions_table_is_private_to_the_teacher(people, admin) -> None:
    """Alunos (authenticated) não leem a tabela: nem motivo, nem horários do professor."""
    admin.execute(
        "insert into public.teacher_availability_exceptions (teacher_id, kind, starts_at, ends_at, note)"
        " values (%s, 'blocked', %s, %s, 'Particular')",
        (people["teacher"], local_at(6, 10), local_at(6, 11)),
    )
    with admin.transaction():
        admin.execute("set local role authenticated")
        admin.execute(
            "select set_config('request.jwt.claims', %s, true)",
            (f'{{"sub": "{people["s1"]}", "role": "authenticated"}}',),
        )
        rows = admin.execute("select * from public.teacher_availability_exceptions").fetchall()
        assert rows == []
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with admin.transaction():
                admin.execute(
                    "select private.teacher_extra_ranges(%s, now(), now() + interval '1 day')",
                    (people["teacher"],),
                )
        admin.execute("reset role")


# ------------------------------------------------------------------ reagendamento


def test_reschedule_respects_blocks_and_extra_hours(client, people, abacate, admin) -> None:
    """Proposta e aceite usam a MESMA regra da reserva: bloqueio barra, horário extra vale."""
    from tests.db.test_lesson_protection_db import paid_lesson, post

    lesson, _ = paid_lesson(client, people, abacate)
    blocked_at = local_at(6, 10)
    assert exception(client, people, "blocked", blocked_at, local_at(6, 12)).status_code == 201
    r = post(client, people, lesson, "reschedule", "s1", {"starts_at": blocked_at.isoformat()})
    assert (r.status_code, r.json()["code"]) == (422, "reschedule_slot_invalid"), r.text

    # Proposta válida, mas o professor bloqueia o período antes do aceite: o banco barra.
    target = local_at(7, 10)
    proposed = post(client, people, lesson, "reschedule", "s1", {"starts_at": target.isoformat()})
    assert proposed.status_code == 200, proposed.text
    request_id = proposed.json()["reschedule"]["id"]
    assert exception(client, people, "blocked", local_at(7, 9), local_at(7, 12)).status_code == 201
    accepted = post(client, people, lesson, f"reschedule/{request_id}", "teacher", {"accept": True})
    assert accepted.status_code in (409, 422), accepted.text
    row = admin.execute("select starts_at from public.lessons where id = %s", (lesson,)).fetchone()
    assert row["starts_at"] != target
