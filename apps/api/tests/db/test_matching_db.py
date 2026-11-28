"""Smart Match Engine V1 com banco real: elegibilidade, nota explicada e privilégios.

Professores e alunos são criados pelos próprios testes (nomes e e-mails fictícios, banco
descartável); nenhum professor ou avaliação é inventado pela recomendação.
"""

import psycopg
import pytest

from tests.db.test_scheduling_db import (  # noqa: F401 — fixtures reutilizadas
    FULL_WEEK,
    auth,
    cipher,
    client,
    google,
    make_client,
    people,
    publish,
)
from tests.test_onboarding_api import TEACHER


def match(client, people, who="s1", **params):
    query = {"subject": "matematica", **params}
    return client.get(
        "/v1/match/teachers", params=query, headers=auth(people["tokens"][people[who]])
    )


def test_recommends_eligible_teacher_with_explained_score(client, people) -> None:
    r = match(client, people)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["model_version"] == "smart-match-2026.11-v1"
    assert sum(data["weights"].values()) == 100
    # Critérios vindos do perfil do aluno (nível, orçamento, modalidade, dias e períodos).
    assert set(data["criteria"]["from_profile"]) >= {
        "education_level",
        "budget_max_cents",
        "preferred_modality",
    }
    assert len(data["results"]) == 1
    top = data["results"][0]
    assert top["teacher"]["id"] == str(people["teacher"])
    assert 0 <= top["score"] <= 100 and sum(top["breakdown"].values()) == pytest.approx(
        top["score"], abs=2
    )
    joined = " | ".join(top["reasons"])
    assert "Ensina Matemática" in joined and "orçamento" in joined
    assert top["next_slot"] is not None
    assert (
        "rating" not in str(top) and "avalia" not in joined.lower()
    )  # nada de avaliação inventada


def test_filters_change_score_and_suggest_alternatives(client, people) -> None:
    cheap = match(
        client, people, budget_max_cents=2000, modality="presencial", use_profile=False
    ).json()
    full = match(client, people, use_profile=False).json()
    assert cheap["results"][0]["score"] < full["results"][0]["score"]
    # Sugestões só aparecem quando nenhum resultado é forte (nota < 60).
    if cheap["results"][0]["score"] < 60:
        assert any("orçamento" in s for s in cheap["suggestions"])


def test_ineligible_teachers_are_never_recommended(
    client, people, users, make_token, admin
) -> None:
    # Professor com perfil e horários, mas SEM credenciamento/publicação.
    other = users.create("Prof Sem Credenciamento")
    token = make_token(other)
    client.post("/v1/me/roles", json={"role": "teacher"}, headers=auth(token))
    assert (
        client.put("/v1/me/teacher-profile", json=TEACHER, headers=auth(token)).status_code == 200
    )
    client.put("/v1/me/availability", json={"windows": FULL_WEEK}, headers=auth(token))
    ids = {r["teacher"]["id"] for r in match(client, people).json()["results"]}
    assert str(other) not in ids
    # Conta suspensa: sai da recomendação mesmo publicada.
    admin.execute(
        "update public.profiles set status = 'suspended' where id = %s", (people["teacher"],)
    )
    try:
        data = match(client, people).json()
        assert data["results"] == [] and data["total_candidates"] == 0
        assert "Ainda não há professores credenciados" in data["suggestions"][0]
    finally:
        admin.execute(
            "update public.profiles set status = 'active' where id = %s", (people["teacher"],)
        )


def test_production_requires_active_payout_account(people, admin) -> None:
    def ids(env: str) -> set[str]:
        rows = admin.execute(
            "select private.match_candidates('matematica', %s::public.payment_environment) as data",
            (env,),
        ).fetchone()["data"]
        return {r["id"] for r in rows}

    assert str(people["teacher"]) in ids("sandbox")
    assert str(people["teacher"]) not in ids(
        "production"
    )  # sem recebedor: não é elegível comercialmente
    admin.execute(
        "insert into public.teacher_payout_accounts (teacher_id, sub_account_id, environment, tax_id_last4) "
        "values (%s, 'sacc_matchtest01', 'production', '1234')",
        (people["teacher"],),
    )
    try:
        assert str(people["teacher"]) in ids("production")
    finally:
        admin.execute(
            "delete from public.teacher_payout_accounts where teacher_id = %s and environment = 'production'",
            (people["teacher"],),
        )


def test_only_students_and_known_subjects(client, people) -> None:
    assert match(client, people, who="teacher").status_code == 403
    assert match(client, people, subject="astrologia").status_code == 422
    assert client.get("/v1/match/teachers", params={"subject": "matematica"}).status_code == 401


def test_candidates_function_is_not_exposed_to_app_roles(as_user, people) -> None:
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        as_user(people["s1"]).execute(
            "select private.match_candidates('matematica', 'sandbox'::public.payment_environment)"
        )
