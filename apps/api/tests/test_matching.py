"""Smart Match Engine V1 sem banco: pesos, normalização 0–100, explicações e ordenação."""

from datetime import UTC, datetime, timedelta

import pytest
from pydantic import ValidationError

from app.matching import (
    WEIGHTS,
    Criteria,
    budget_score,
    rank,
    score_candidate,
    suggestions,
)
from app.schemas.matching import MatchQuery

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
FULL_DAY = [
    {"weekday": d, "start_minute": 8 * 60, "end_minute": 22 * 60}
    for d in ("seg", "ter", "qua", "qui", "sex")
]


def cand(**over):
    base = {
        "id": "00000000-0000-4000-8000-000000000001",
        "display_name": "Prof A",
        "headline": "Matemática para vestibular",
        "specialties": "Funções e geometria",
        "experience": "5-mais",
        "modality": "online",
        "price_cents": 8000,
        "teaching_methods": ["exercicios"],
        "lesson_durations_minutes": [60],
        "subject_levels": ["medio", "pre-vestibular"],
        "windows": FULL_DAY,
    }
    return base | over


def score(c: Criteria, candidate: dict, next_slot=NOW + timedelta(days=1)):
    return score_candidate(c, candidate, subject_name="Matemática", next_slot=next_slot, now=NOW)


def test_weights_sum_to_100_and_perfect_match_is_100() -> None:
    assert sum(WEIGHTS.values()) == 100
    m = score(
        Criteria(subject="matematica", level="medio", budget_max_cents=9000, modality="online"),
        cand(),
    )
    assert m is not None and m.score == 100
    assert m.breakdown == {
        "subject": 35,
        "availability": 25,
        "budget": 20,
        "experience": 15,
        "modality": 5,
    }
    assert any("Dentro do seu orçamento" in r for r in m.reasons)


def test_scores_are_normalized_and_explained() -> None:
    c = Criteria(
        subject="matematica",
        level="fundamental",
        budget_max_cents=5000,
        modality="presencial",
        weekdays=("sab",),
        periods=("manha",),
    )
    m = score(c, cand(experience=None))
    assert m is not None and 0 <= m.score <= 100
    # Nível não atendido (0.6×35=21); demais critérios zerados.
    assert m.score == 21
    joined = " | ".join(m.reasons)
    assert "não lista Ensino Fundamental" in joined and "Acima do seu orçamento" in joined
    assert "Não atende nos dias e períodos" in joined and "Atende só online" in joined


def test_without_free_slot_teacher_is_excluded() -> None:
    assert score(Criteria(subject="matematica"), cand(), next_slot=None) is None


def test_budget_tolerance_is_linear() -> None:
    c = Criteria(subject="matematica", budget_max_cents=8000)
    assert budget_score(c, 8000)[0] == 1.0
    assert budget_score(c, 9000)[0] == pytest.approx(0.5)
    assert budget_score(c, 10000)[0] == 0.0
    assert budget_score(Criteria(subject="matematica"), 99999) == (1.0, None)


def test_hybrid_teacher_serves_both_modalities() -> None:
    m = score(Criteria(subject="matematica", modality="presencial"), cand(modality="hibrido"))
    assert m is not None and m.breakdown["modality"] == 5


def test_goal_breaks_ties_and_is_explained_without_changing_the_score() -> None:
    c = Criteria(
        subject="matematica", difficulty_areas=("exercicios",), goal="Passar no vestibular"
    )
    a = score(c, cand(id="a", display_name="Zeca", teaching_methods=["exercicios"]))
    b = score(
        c,
        cand(
            id="b",
            display_name="Ana",
            teaching_methods=["teorica"],
            headline="Aulas",
            specialties=None,
        ),
    )
    assert a is not None and b is not None and a.score == b.score
    assert [m.candidate["display_name"] for m in rank([b, a])] == ["Zeca", "Ana"]
    assert any("listas de exercícios" in r for r in a.reasons)
    assert any("vestibular" in r for r in a.reasons)


def test_catalog_specialty_matching_the_goal_explains_and_breaks_ties() -> None:
    """Objetivo escolhido no catálogo ↔ especialidade declarada: desempata, não muda a nota."""
    c = Criteria(subject="matematica", goal="Preparação para o ENEM e vestibulares")
    plain = dict(headline="Aulas", specialties=None)
    a = score(c, cand(id="a", display_name="Zeca", catalog_specialties=["ENEM"], **plain))
    b = score(c, cand(id="b", display_name="Ana", catalog_specialties=["Trigonometria"], **plain))
    assert a is not None and b is not None and a.score == b.score
    assert [m.candidate["display_name"] for m in rank([b, a])] == ["Zeca", "Ana"]
    assert "Especialidade declarada: ENEM" in a.reasons
    assert not any("Especialidade declarada" in r for r in b.reasons)


def test_ranking_is_deterministic() -> None:
    c = Criteria(subject="matematica")
    ms = [
        score(c, cand(id=str(i), display_name=n)) for i, n in enumerate(["Carla", "Bruno", "Ana"])
    ]
    assert [m.candidate["display_name"] for m in rank(ms)] == ["Ana", "Bruno", "Carla"]
    assert [m.candidate["display_name"] for m in rank(list(reversed(ms)))] == [
        "Ana",
        "Bruno",
        "Carla",
    ]


def test_empty_state_suggests_real_filter_changes() -> None:
    assert "Ainda não há professores credenciados" in suggestions(Criteria(subject="x"), 0)[0]
    tips = suggestions(
        Criteria(subject="x", budget_max_cents=1000, periods=("noite",), modality="presencial"), 3
    )
    assert len(tips) == 3


def test_query_contract() -> None:
    with pytest.raises(ValidationError):
        MatchQuery.model_validate({"subject": "Matemática!"})
    with pytest.raises(ValidationError):
        MatchQuery.model_validate(
            {"subject": "matematica", "rating_min": 4}
        )  # não existe avaliação
    assert MatchQuery.model_validate({"subject": "matematica"}).use_profile is True
