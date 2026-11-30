"""Learning Space V1 com banco real: histórico só de aulas concluídas, isolamento e checklist."""

import uuid

import psycopg
import pytest

from tests.db.test_lesson_protection_db import paid_lesson, post, shift, tk
from tests.db.test_payments_db import (  # noqa: F401 — fixtures reutilizadas
    abacate,
    client,
    make_client,
    people,
)
from tests.db.test_scheduling_db import cipher, google  # noqa: F401


def learning(client, people, who="s1"):
    return client.get("/v1/me/learning", headers=tk(people, who))


def test_only_completed_lessons_with_real_topics_appear(client, people, abacate, admin) -> None:
    lesson, _ = paid_lesson(client, people, abacate)
    empty = learning(client, people).json()
    assert empty["completed"] == [] and empty["progress"]["lessons_completed"] == 0
    shift(admin, lesson, 2)
    for who in ("teacher", "s1"):
        assert post(client, people, lesson, "check-in", who).status_code == 200
    shift(admin, lesson, 61)
    body = {"topics": ["Frações", "Porcentagem"], "notes": "Refazer a lista 2."}
    assert post(client, people, lesson, "completion-report", "teacher", body).status_code == 200
    # Relatado, mas ainda não concluído: não entra no histórico.
    assert learning(client, people).json()["completed"] == []
    assert (
        post(client, people, lesson, "confirm", "s1", {"learning_consent": True}).status_code == 200
    )
    data = learning(client, people).json()
    assert len(data["completed"]) == 1
    done = data["completed"][0]
    assert (
        done["topics"] == ["Frações", "Porcentagem"]
        and done["teacher_notes"] == "Refazer a lista 2."
    )
    assert done["learning_consent"] is True
    assert data["progress"]["lessons_completed"] == 1 and data["progress"]["minutes_studied"] == 60
    assert data["progress"]["distinct_topics"] == 2
    assert data["progress"]["by_subject"][0]["topics"] == ["Frações", "Porcentagem"]
    # Outro aluno não vê nada disso.
    other = learning(client, people, "s2").json()
    assert other["completed"] == [] and other["progress"]["distinct_topics"] == 0


def test_checklist_is_private_and_validated(client, people, abacate, as_user) -> None:
    created = client.post(
        "/v1/me/study-items",
        json={"title": "Revisar frações", "subject": "matematica"},
        headers=tk(people, "s1"),
    )
    assert created.status_code == 201, created.text
    item = created.json()
    done = client.put(
        f"/v1/me/study-items/{item['id']}", json={"done": True}, headers=tk(people, "s1")
    )
    assert done.status_code == 200 and done.json()["done"] is True and done.json()["done_at"]
    # Outro aluno não altera nem apaga o item.
    assert (
        client.put(
            f"/v1/me/study-items/{item['id']}", json={"done": False}, headers=tk(people, "s2")
        ).status_code
        == 404
    )
    assert (
        client.delete(f"/v1/me/study-items/{item['id']}", headers=tk(people, "s2")).status_code
        == 404
    )
    assert as_user(people["s2"]).rows("select id from public.student_study_items") == []
    # Aula de outra pessoa não pode ser vinculada.
    lesson, _ = paid_lesson(client, people, abacate)
    foreign = client.post(
        "/v1/me/study-items", json={"title": "Item", "lesson_id": lesson}, headers=tk(people, "s2")
    )
    assert foreign.status_code == 404
    assert (
        client.post("/v1/me/study-items", json={"title": "x"}, headers=tk(people, "s1")).status_code
        == 422
    )
    assert (
        client.post(
            "/v1/me/study-items",
            json={"title": "Válido", "subject": "astrologia"},
            headers=tk(people, "s1"),
        ).status_code
        == 422
    )
    data = learning(client, people).json()
    assert data["progress"]["items_done"] == 1 and data["progress"]["items_total"] == 1
    assert (
        client.delete(f"/v1/me/study-items/{item['id']}", headers=tk(people, "s1")).status_code
        == 204
    )


def test_rls_blocks_direct_writes_for_others(people, as_user) -> None:
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        as_user(people["s2"]).execute(
            "insert into public.student_study_items (student_id, title) values (%s, 'invasão')",
            (people["s1"],),
        )
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        as_user(people["s1"]).execute(
            "update public.student_study_items set student_id = %s", (uuid.uuid4(),)
        )


def test_teachers_do_not_have_a_student_learning_space(client, people) -> None:
    assert learning(client, people, "teacher").status_code == 403
