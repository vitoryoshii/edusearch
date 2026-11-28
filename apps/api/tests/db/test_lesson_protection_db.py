"""Lesson Protection Engine com banco real (edusearch_api + RLS) e AbacatePay FALSO.

Nenhum dinheiro real, nenhum e-mail real: o gateway é o FakeAbacate dos testes de pagamento e as
notificações ficam só na outbox do banco descartável. O "relógio" da aula é deslocado por SQL de
operador (superusuário do banco de teste), nunca pela API.
"""

import threading
import uuid
from datetime import UTC, datetime, timedelta

import psycopg
import pytest

from tests.db.test_admin_db import grant_admin
from tests.db.test_payments_db import (  # noqa: F401 — fixtures reutilizadas
    abacate,
    charge_of,
    checkout,
    client,
    configure_production_payout,
    make_client,
    people,
    post_webhook,
    slot,
    webhook_body,
)
from tests.db.test_scheduling_db import auth, cipher, google  # noqa: F401


def paid_lesson(client, people, abacate, *, skip=0, dev=True) -> tuple[str, str]:
    p = checkout(client, people, slot(client, people, skip=skip)).json()
    charge = charge_of(abacate, p)
    abacate.pay(charge["id"])
    assert post_webhook(client, webhook_body(charge, dev=dev)).json()["outcome"] == "confirmed"
    return p["lesson"]["id"], p["id"]


def shift(admin, lesson_id: str, minutes_after_start: int) -> None:
    """Desloca a aula para que agora = início + ``minutes_after_start`` (negativo = antes)."""
    admin.execute(
        "update public.lessons set starts_at = now() - make_interval(mins => %s), "
        "ends_at = now() - make_interval(mins => %s) + (ends_at - starts_at) where id = %s",
        (minutes_after_start, minutes_after_start, lesson_id),
    )
    admin.execute(
        "update public.lesson_protection lp set contest_deadline = l.ends_at + interval '48 hours' "
        "from public.lessons l where l.id = lp.lesson_id and lp.lesson_id = %s",
        (lesson_id,),
    )


def close_window(admin, lesson_id: str) -> None:
    admin.execute(
        "update public.lesson_protection set contest_deadline = now() - interval '1 minute' "
        "where lesson_id = %s",
        (lesson_id,),
    )


def tk(people, who: str) -> dict[str, str]:
    return auth(people["tokens"][people[who]])


def view(client, people, lesson_id, who="s1"):
    return client.get(f"/v1/lessons/{lesson_id}/protection", headers=tk(people, who))


def post(client, people, lesson_id, path, who, body=None):
    return client.post(f"/v1/lessons/{lesson_id}/{path}", json=body or {}, headers=tk(people, who))


def earning_state(admin, intent_id) -> str:
    return admin.execute(
        "select state::text from public.lesson_earnings where intent_id = %s", (intent_id,)
    ).fetchone()["state"]


def ledger(admin, intent_id) -> list[tuple]:
    rows = admin.execute(
        "select from_state::text, to_state::text from private.lesson_earnings_ledger "
        "where intent_id = %s order by id",
        (intent_id,),
    ).fetchall()
    return [(r["from_state"], r["to_state"]) for r in rows]


# --------------------------------------------------------------------------- ciclo da aula


def test_paid_lesson_starts_protected_and_never_eligible_without_completion(
    client, people, abacate, admin
) -> None:
    lesson, intent = paid_lesson(client, people, abacate)
    student = view(client, people, lesson).json()
    assert student["delivery_status"] == "scheduled" and student["role"] == "student"
    assert student["earning"] is None  # valores do professor não são exibidos ao aluno
    assert student["policy"]["checkin_tolerance_minutes"] == 15
    assert student["policy"]["contest_window_hours"] == 48
    teacher = view(client, people, lesson, "teacher").json()
    assert teacher["earning"] == {**teacher["earning"], "state": "pending_completion"}
    assert ledger(admin, intent) == [(None, "pending_completion")]
    listed = client.get("/v1/me/lessons", headers=tk(people, "s1")).json()
    assert next(x for x in listed if x["id"] == lesson)["protection_status"] == "scheduled"

    # Pagamento confirmado sem aula realizada: o tempo passa, ninguém age.
    shift(admin, lesson, 120)
    assert view(client, people, lesson).json()["delivery_status"] == "awaiting_confirmation"
    close_window(admin, lesson)
    after = view(client, people, lesson).json()
    assert after["delivery_status"] == "awaiting_confirmation"  # sem evidência, nada concluído
    assert earning_state(admin, intent) == "pending_completion"


def test_checkin_uses_server_time_window_and_ownership(client, people, abacate, admin) -> None:
    lesson, _ = paid_lesson(client, people, abacate)
    early = post(client, people, lesson, "check-in", "teacher")
    assert early.status_code == 409 and early.json()["code"] == "checkin_window_closed"
    shift(admin, lesson, -5)
    before = datetime.now(UTC) - timedelta(seconds=5)
    first = post(client, people, lesson, "check-in", "teacher")
    assert first.status_code == 200, first.text
    stamp = datetime.fromisoformat(first.json()["teacher_checked_in_at"])
    assert before <= stamp <= datetime.now(UTC) + timedelta(seconds=5)
    again = post(client, people, lesson, "check-in", "teacher").json()
    assert again["teacher_checked_in_at"] == first.json()["teacher_checked_in_at"]
    # Outro aluno não enxerga nem age sobre a aula.
    assert view(client, people, lesson, "s2").status_code == 404
    assert post(client, people, lesson, "check-in", "s2").status_code == 404
    # O corpo não aceita horário do cliente.
    forged = client.post(
        f"/v1/lessons/{lesson}/check-in",
        json={"checked_in_at": "2020-01-01T00:00:00Z"},
        headers=tk(people, "s1"),
    )
    assert forged.status_code == 200
    assert datetime.fromisoformat(forged.json()["student_checked_in_at"]).year >= 2026
    events = [e["event"] for e in forged.json()["events"]]
    assert events.count("attendance.checked_in") == 2


def test_teacher_absent_marks_not_held_and_blocks_value(client, people, abacate, admin) -> None:
    lesson, intent = paid_lesson(client, people, abacate)
    shift(admin, lesson, 5)
    assert post(client, people, lesson, "check-in", "s1").status_code == 200
    body = {"reason": "teacher_absent", "description": "O professor não entrou na chamada."}
    early = post(client, people, lesson, "disputes", "s1", body)
    assert early.status_code == 409 and early.json()["code"] == "absence_tolerance_pending"
    shift(admin, lesson, 20)
    r = post(client, people, lesson, "disputes", "s1", body)
    assert r.status_code == 200, r.text
    assert r.json()["delivery_status"] == "not_held"
    assert r.json()["outcome_reason"] == "teacher_no_show"
    assert earning_state(admin, intent) == "blocked"
    # O professor registra a sua versão uma única vez; não abre outra contestação.
    statement = {"statement": "Tive um problema de conexão e avisei pelo chat."}
    assert (
        post(client, people, lesson, "disputes/response", "teacher", statement).status_code == 200
    )
    again = post(client, people, lesson, "disputes/response", "teacher", statement)
    assert again.status_code == 409
    other = {"reason": "other", "description": "Quero contestar também esta aula."}
    assert post(client, people, lesson, "disputes", "teacher", other).status_code == 409
    queued = admin.execute(
        "select count(*) as n from private.notification_outbox where event_type = "
        "'lesson.dispute_opened' and recipient_user_id = %s",
        (people["teacher"],),
    ).fetchone()["n"]
    assert queued <= 1  # só na outbox; nenhum e-mail real é enviado nos testes


def test_student_absent_requires_teacher_checkin_and_role(client, people, abacate, admin) -> None:
    lesson, intent = paid_lesson(client, people, abacate)
    shift(admin, lesson, 1)
    assert post(client, people, lesson, "check-in", "teacher").status_code == 200
    shift(admin, lesson, 25)
    wrong = post(
        client,
        people,
        lesson,
        "disputes",
        "s1",
        {"reason": "student_absent", "description": "Motivo que não cabe ao aluno."},
    )
    assert wrong.status_code == 422 and wrong.json()["code"] == "dispute_reason_invalid"
    r = post(
        client,
        people,
        lesson,
        "disputes",
        "teacher",
        {"reason": "student_absent", "description": "Esperei 25 minutos na sala."},
    )
    assert r.json()["delivery_status"] == "not_held"
    assert r.json()["outcome_reason"] == "student_no_show"
    assert earning_state(admin, intent) == "blocked"  # ausência do aluno também exige revisão


def test_completion_confirmation_releases_eligibility_and_learning_event(
    client, people, abacate, admin
) -> None:
    lesson, intent = paid_lesson(client, people, abacate)
    shift(admin, lesson, 2)
    for who in ("teacher", "s1"):
        assert post(client, people, lesson, "check-in", who).status_code == 200
    early = post(client, people, lesson, "completion-report", "teacher", {"topics": ["Frações"]})
    assert early.status_code == 409 and early.json()["code"] == "lesson_not_finished"
    shift(admin, lesson, 61)
    report = post(
        client,
        people,
        lesson,
        "completion-report",
        "teacher",
        {"topics": ["Frações", "Equações do 1º grau"], "notes": "Revisar exercícios 3 a 5."},
    )
    assert report.status_code == 200, report.text
    assert report.json()["delivery_status"] == "awaiting_confirmation"
    assert earning_state(admin, intent) == "pending_completion"  # relato do professor não libera
    assert post(client, people, lesson, "confirm", "teacher").status_code == 409
    done = post(client, people, lesson, "confirm", "s1", {"learning_consent": True})
    assert done.status_code == 200 and done.json()["delivery_status"] == "completed"
    assert done.json()["notes"]["topics"] == ["Frações", "Equações do 1º grau"]
    assert earning_state(admin, intent) == "eligible"
    assert ledger(admin, intent) == [
        (None, "pending_completion"),
        ("pending_completion", "eligible"),
    ]
    event = admin.execute(
        "select event_type, content_available, status from private.learning_event_outbox "
        "where lesson_id = %s",
        (lesson,),
    ).fetchone()
    assert event == {
        "event_type": "lesson.completed",
        "content_available": True,
        "status": "pending",
    }


def test_auto_completion_only_with_full_evidence(client, people, abacate, admin) -> None:
    full, full_intent = paid_lesson(client, people, abacate)
    partial, partial_intent = paid_lesson(client, people, abacate, skip=3)
    shift(admin, full, 3000)  # bem no passado; sem sobreposição com a outra aula
    shift(admin, partial, 2)
    for who in ("teacher", "s1"):
        admin.execute(
            f"update public.lesson_protection set {who.replace('s1', 'student')}_checked_in_at = "  # noqa: S608
            "now() where lesson_id = %s",
            (full,),
        )
    admin.execute(
        "update public.lesson_protection set delivery_status = 'awaiting_confirmation', "
        "teacher_reported_at = now() where lesson_id = %s",
        (full,),
    )
    assert post(client, people, partial, "check-in", "teacher").status_code == 200
    shift(admin, partial, 70)
    assert post(client, people, partial, "completion-report", "teacher").status_code == 200
    for lesson in (full, partial):
        close_window(admin, lesson)
    assert view(client, people, full).json()["delivery_status"] == "completed"
    assert view(client, people, full).json()["outcome_reason"] == "evidence_window_elapsed"
    assert earning_state(admin, full_intent) == "eligible"
    # Sem check-in do aluno: nunca é concluída automaticamente.
    assert view(client, people, partial).json()["delivery_status"] == "awaiting_confirmation"
    assert earning_state(admin, partial_intent) == "pending_completion"


def test_contestation_blocks_and_admin_resolution_is_audited(
    client, people, abacate, admin, users, make_token
) -> None:
    lesson, intent = paid_lesson(client, people, abacate)
    shift(admin, lesson, 61)
    assert post(client, people, lesson, "confirm", "s1").status_code == 200
    assert earning_state(admin, intent) == "eligible"
    body = {"reason": "quality", "description": "O conteúdo combinado não foi abordado."}
    disputed = post(client, people, lesson, "disputes", "s1", body)
    assert disputed.json()["delivery_status"] == "disputed"
    assert earning_state(admin, intent) == "blocked"

    ops, support = users.create("Operações"), users.create("Suporte")
    grant_admin(admin, ops, "operations_admin")
    grant_admin(admin, support, "support_admin")
    ops_h, support_h = auth(make_token(ops)), auth(make_token(support))
    overview = client.get("/v1/admin/lessons/protection", headers=support_h).json()
    case_ids = [c["lesson_id"] for c in overview["cases"]]
    assert lesson in case_ids and overview["open_disputes"] >= 1
    case = client.get(f"/v1/admin/lessons/{lesson}/case", headers=support_h).json()
    assert case["disputes"][0]["reason"] == "quality" and case["ledger"]
    resolution = {"resolution": "refund_due", "justification": "Conteúdo não entregue."}
    denied = client.post(f"/v1/admin/lessons/{lesson}/resolve", json=resolution, headers=support_h)
    assert denied.status_code == 403
    no_approve = client.post(
        f"/v1/admin/lessons/{lesson}/resolve",
        json={"resolution": "refund_executed", "justification": "x" * 5},
        headers=ops_h,
    )
    assert no_approve.status_code == 422
    ok = client.post(f"/v1/admin/lessons/{lesson}/resolve", json=resolution, headers=ops_h)
    assert ok.status_code == 200, ok.text
    final = view(client, people, lesson).json()
    assert final["delivery_status"] == "not_held" and final["dispute"]["status"] == "resolved"
    assert earning_state(admin, intent) == "blocked"
    refund = admin.execute(
        "select reason, requested_by, status::text from public.refund_requests where intent_id = %s",
        (intent,),
    ).fetchone()
    # Reembolso devido fica SOLICITADO; nada é estornado automaticamente.
    assert refund == {"reason": "manual", "requested_by": "operator", "status": "requested"}
    audit = admin.execute(
        "select action, justification from private.admin_audit_log where resource_id = %s "
        "and action = 'lessons.resolved'",
        (lesson,),
    ).fetchone()
    assert audit == {"action": "lessons.resolved", "justification": "Conteúdo não entregue."}
    again = post(client, people, lesson, "disputes", "teacher", {**body, "reason": "other"})
    assert again.status_code == 409


def test_admin_release_after_window_without_evidence(
    client, people, abacate, admin, users, make_token
) -> None:
    lesson, intent = paid_lesson(client, people, abacate)
    shift(admin, lesson, 120)
    ops = users.create("Operações 2")
    grant_admin(admin, ops, "operations_admin")
    h = auth(make_token(ops))
    payload = {"resolution": "release_to_teacher", "justification": "Aluno confirmou por e-mail."}
    # A janela do aluno ainda está aberta: o admin não antecipa a decisão.
    early = client.post(f"/v1/admin/lessons/{lesson}/resolve", json=payload, headers=h)
    assert early.status_code == 422
    close_window(admin, lesson)
    assert (
        client.post(f"/v1/admin/lessons/{lesson}/resolve", json=payload, headers=h).status_code
        == 200
    )
    assert earning_state(admin, intent) == "eligible"


def test_reschedule_after_no_show_restores_pending(client, people, abacate, admin) -> None:
    lesson, intent = paid_lesson(client, people, abacate)
    shift(admin, lesson, 20)
    post(client, people, lesson, "check-in", "s1")
    post(
        client,
        people,
        lesson,
        "disputes",
        "s1",
        {"reason": "teacher_absent", "description": "Professor não compareceu à aula."},
    )
    new_start = slot(client, people, skip=6)
    bad = post(client, people, lesson, "reschedule", "s1", {"starts_at": "2020-01-01T10:00:00Z"})
    assert bad.status_code == 422
    proposed = post(client, people, lesson, "reschedule", "s1", {"starts_at": new_start})
    assert proposed.status_code == 200, proposed.text
    request_id = proposed.json()["reschedule"]["id"]
    own = post(client, people, lesson, f"reschedule/{request_id}", "s1", {"accept": True})
    assert own.status_code == 409  # quem propõe não aceita a própria proposta
    accepted = post(client, people, lesson, f"reschedule/{request_id}", "teacher", {"accept": True})
    assert accepted.status_code == 200, accepted.text
    data = accepted.json()
    assert data["delivery_status"] == "scheduled" and data["student_checked_in_at"] is None
    assert data["dispute"]["resolution"] == "rescheduled"
    assert datetime.fromisoformat(data["starts_at"]) == datetime.fromisoformat(new_start)
    assert earning_state(admin, intent) == "pending_completion"


def test_cancelled_paid_lesson_blocks_value(client, people, abacate, admin) -> None:
    lesson, intent = paid_lesson(client, people, abacate)
    assert client.post(f"/v1/lessons/{lesson}/cancel", headers=tk(people, "s1")).status_code == 200
    assert view(client, people, lesson).json()["delivery_status"] == "cancelled"
    assert earning_state(admin, intent) == "blocked"


# --------------------------------------------------------------------------- concorrência


def test_concurrent_confirmations_and_checkins_are_serialized(
    client, people, abacate, admin
) -> None:
    lesson, intent = paid_lesson(client, people, abacate)
    shift(admin, lesson, 3)
    results: list[int] = []

    def run(path: str, who: str) -> None:
        results.append(post(client, people, lesson, path, who).status_code)

    threads = [threading.Thread(target=run, args=("check-in", "teacher")) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert results == [200] * 4
    events = admin.execute(
        "select count(*) as n from public.lesson_protection_events where lesson_id = %s "
        "and event = 'attendance.checked_in'",
        (lesson,),
    ).fetchone()["n"]
    assert events == 1
    results.clear()
    threads = [threading.Thread(target=run, args=("confirm", "s1")) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == [200, 409, 409, 409]
    assert ledger(admin, intent) == [
        (None, "pending_completion"),
        ("pending_completion", "eligible"),
    ]


# --------------------------------------------------------------------------- saque


def test_premature_withdrawal_is_refused_until_lessons_complete(
    make_client, people, abacate, admin
) -> None:
    prod = make_client("production", split=True, withdrawals=True)
    token = configure_production_payout(prod, people, abacate)
    for account in abacate.sub_accounts.values():
        account["balance"] = {"available": 50_000, "blocked": 0}
    lesson, intent = paid_lesson(prod, people, abacate, dev=False)
    # Saldo da subconta creditado pelo split NÃO é saldo sacável.
    summary = prod.get("/v1/me/lesson-earnings", headers=token).json()
    assert summary["pending_completion_cents"] > 0 and summary["available_to_withdraw_cents"] == 0
    early = prod.post(
        "/v1/me/withdrawals",
        json={"amount_cents": 1_000, "idempotency_key": str(uuid.uuid4())},
        headers=token,
    )
    assert early.status_code == 409 and early.json()["code"] == "withdrawal_exceeds_eligible"
    assert abacate.withdraw_calls == 0
    custody = admin.execute(
        "select custody from public.lesson_earnings where intent_id = %s", (intent,)
    ).fetchone()["custody"]
    assert custody == "teacher_subaccount"  # exposição da plataforma até a conclusão

    shift(admin, lesson, 61)
    assert post(prod, people, lesson, "confirm", "s1").status_code == 200
    summary = prod.get("/v1/me/lesson-earnings", headers=token).json()
    share = summary["eligible_cents"]
    assert share > 1_000 and summary["available_to_withdraw_cents"] == share
    ok = prod.post(
        "/v1/me/withdrawals",
        json={"amount_cents": 1_000, "idempotency_key": str(uuid.uuid4())},
        headers=token,
    )
    assert ok.status_code == 200, ok.text
    rest = prod.post(
        "/v1/me/withdrawals",
        json={"amount_cents": share, "idempotency_key": str(uuid.uuid4())},
        headers=token,
    )
    assert rest.status_code == 409 and rest.json()["code"] == "withdrawal_exceeds_eligible"
    assert (
        prod.get("/v1/me/lesson-earnings", headers=token).json()["available_to_withdraw_cents"]
        == share - 1_000
    )


# --------------------------------------------------------------------------- RLS e privilégios


def test_protection_tables_are_read_only_and_private(
    client, people, abacate, admin, as_user
) -> None:
    lesson, intent = paid_lesson(client, people, abacate)
    s1, s2, teacher = as_user(people["s1"]), as_user(people["s2"]), as_user(people["teacher"])
    for stmt, params in (
        ("update public.lesson_protection set delivery_status = 'completed'", None),
        ("update public.lesson_earnings set state = 'eligible'", None),
        (
            "insert into public.lesson_disputes (lesson_id, opened_by_role, opened_by, reason, "
            "description) values (%s, 'student', %s, 'other', 'descrição de teste')",
            (lesson, people["s1"]),
        ),
        ("select private.lesson_check_in(%s)", (lesson,)),
        ("select private.lesson_confirm_completion(%s, true)", (lesson,)),
        ("select * from private.lesson_earnings_ledger", None),
        ("select * from private.learning_event_outbox", None),
        ("select * from private.lesson_protection_policies", None),
    ):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            s1.execute(stmt, params)
    assert len(s1.rows("select lesson_id from public.lesson_protection")) == 1
    assert s2.rows("select lesson_id from public.lesson_protection") == []
    assert s2.rows("select * from public.lesson_protection_events") == []
    assert s1.rows("select intent_id from public.lesson_earnings") == []  # valor é do professor
    assert len(teacher.rows("select intent_id from public.lesson_earnings")) == 1
    assert earning_state(admin, intent) == "pending_completion"


def test_public_roles_cannot_execute_protection_functions(admin) -> None:
    rows = admin.execute(
        "select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace "
        "where n.nspname = 'private' and (p.proname like 'lesson\\_%%' "
        "or p.proname like 'admin_lesson_%%') "
        "and (has_function_privilege('authenticated', p.oid, 'execute') "
        "or has_function_privilege('anon', p.oid, 'execute'))"
    ).fetchall()
    assert rows == []


# --------------------------------------------------------------------------- varredura agendada


def _full_evidence(admin, lesson_id: str) -> None:
    admin.execute(
        "update public.lesson_protection set teacher_checked_in_at = now() - interval '2 days', "
        "student_checked_in_at = now() - interval '2 days', teacher_reported_at = now() - interval '2 days', "
        "delivery_status = 'awaiting_confirmation' where lesson_id = %s",
        (lesson_id,),
    )


def test_scheduled_sweep_is_idempotent_and_requires_full_evidence(
    client, people, abacate, admin
) -> None:
    full, full_intent = paid_lesson(client, people, abacate)
    partial, partial_intent = paid_lesson(client, people, abacate, skip=3)
    shift(admin, full, 4000)
    shift(admin, partial, 3000)
    _full_evidence(admin, full)
    admin.execute(
        "update public.lesson_protection set teacher_checked_in_at = now() - interval '2 days', "
        "teacher_reported_at = now() - interval '2 days' where lesson_id = %s",
        (partial,),
    )
    for lesson in (full, partial):
        close_window(admin, lesson)
    first = admin.execute("select private.lesson_protection_sweep(500) as data").fetchone()["data"]
    assert first["completed"] >= 1
    status = {
        r["lesson_id"]: r["delivery_status"]
        for r in admin.execute(
            "select lesson_id::text, delivery_status::text from public.lesson_protection "
            "where lesson_id = any(%s::uuid[])",
            ([full, partial],),
        )
    }
    assert status == {full: "completed", partial: "awaiting_confirmation"}
    assert earning_state(admin, full_intent) == "eligible"
    assert earning_state(admin, partial_intent) == "pending_completion"
    admin.execute("select private.lesson_protection_sweep(500)")
    # Reexecução não gera nova transição nem duplica o ledger.
    assert ledger(admin, full_intent) == [
        (None, "pending_completion"),
        ("pending_completion", "eligible"),
    ]
    assert ledger(admin, partial_intent) == [(None, "pending_completion")]


# ------------------------------------------------------------- notificações (contrato do Resend)


def test_lesson_notifications_match_template_contracts(
    client, people, abacate, admin, users, make_token
) -> None:
    from app.notifications import TEMPLATE_VARIABLES

    admin.execute(
        "update auth.users set email_confirmed_at = now() where id = any(%s)",
        ([people["teacher"], people["s1"]],),
    )
    lesson, _ = paid_lesson(client, people, abacate)
    shift(admin, lesson, 2)
    assert post(client, people, lesson, "check-in", "teacher").status_code == 200
    shift(admin, lesson, 61)
    assert (
        post(
            client, people, lesson, "completion-report", "teacher", {"topics": ["Frações"]}
        ).status_code
        == 200
    )
    body = {"reason": "lesson_incomplete", "description": "A aula terminou antes do combinado."}
    assert post(client, people, lesson, "disputes", "s1", body).status_code == 200
    close_window(admin, lesson)
    ops = users.create("Operações Notificações")
    grant_admin(admin, ops, "operations_admin")
    resolved = client.post(
        f"/v1/admin/lessons/{lesson}/resolve",
        json={"resolution": "refund_due", "justification": "Aula interrompida."},
        headers=auth(make_token(ops)),
    )
    assert resolved.status_code == 200, resolved.text
    rows = admin.execute(
        "select event_type, template_alias, template_variables from private.notification_outbox "
        "where source_id = %s order by created_at",
        (lesson,),
    ).fetchall()
    events = {r["event_type"] for r in rows}
    assert {"lesson.confirmation_requested", "lesson.dispute_opened", "lesson.resolved"} <= events
    for r in rows:
        assert set(r["template_variables"]) == TEMPLATE_VARIABLES[r["template_alias"]], r
    results = {
        r["template_variables"]["RESULTADO"] for r in rows if r["event_type"] == "lesson.resolved"
    }
    assert len(results) == 1
    text = results.pop()
    # Texto compreensível, nunca o código interno da resolução.
    assert "refund_due" not in text and "reembolso" in text.lower()
    assert sum(1 for r in rows if r["event_type"] == "lesson.resolved") == 2  # aluno e professor


# --------------------------------------------------------------- Google Agenda no reagendamento


def test_accepted_reschedule_moves_the_google_event(client, people, abacate, admin, google) -> None:
    from tests.db.test_scheduling_db import connect

    connect(client, google, people["tokens"][people["teacher"]])
    lesson, _ = paid_lesson(client, people, abacate)
    event_id = admin.execute(
        "select google_event_id from public.lessons where id = %s", (lesson,)
    ).fetchone()["google_event_id"]
    assert event_id in google.events
    new_start = slot(client, people, skip=5)
    proposed = post(client, people, lesson, "reschedule", "s1", {"starts_at": new_start})
    assert proposed.status_code == 200, proposed.text
    request_id = proposed.json()["reschedule"]["id"]
    accepted = post(client, people, lesson, f"reschedule/{request_id}", "teacher", {"accept": True})
    assert accepted.status_code == 200, accepted.text
    row = admin.execute(
        "select starts_at, ends_at, calendar_sync_status::text, google_event_id, meet_url "
        "from public.lessons where id = %s",
        (lesson,),
    ).fetchone()
    assert row["calendar_sync_status"] == "synced" and row["google_event_id"] == event_id
    assert row["meet_url"] is not None  # mesmo Meet, sem novo evento
    event = google.events[event_id]
    assert datetime.fromisoformat(event["start"]["dateTime"]) == row["starts_at"]
    assert datetime.fromisoformat(event["end"]["dateTime"]) == row["ends_at"]
    assert len(google.events) == 1
