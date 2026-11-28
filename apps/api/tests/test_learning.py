"""Learning Space V1 sem banco: cronograma determinístico baseado nas preferências do aluno."""

from datetime import UTC, date, datetime

from app.learning import study_plan

NOW = datetime(2026, 11, 30, 15, 0, tzinfo=UTC)  # segunda-feira, 12h em Brasília


def test_no_preferences_means_no_invented_schedule() -> None:
    assert (
        study_plan(
            now=NOW, weekdays=[], periods=["noite"], lesson_days=set(), focus_items=["Frações"]
        )
        == []
    )
    assert (
        study_plan(now=NOW, weekdays=["seg"], periods=[], lesson_days=set(), focus_items=[]) == []
    )


def test_blocks_follow_preferred_days_skip_lesson_days_and_rotate_real_topics() -> None:
    plan = study_plan(
        now=NOW,
        weekdays=["ter", "qui", "sab"],
        periods=["noite", "manha"],
        lesson_days={date(2026, 12, 3)},  # quinta com aula: sem bloco extra
        focus_items=["Frações", "Equações"],
    )
    assert [(b.day.isoformat(), b.weekday, b.period) for b in plan] == [
        ("2026-12-01", "ter", "manha"),
        ("2026-12-05", "sab", "manha"),
    ]
    assert [b.focus for b in plan] == ["Revisar: Frações", "Revisar: Equações"]


def test_without_topics_blocks_are_generic() -> None:
    plan = study_plan(
        now=NOW, weekdays=["qua"], periods=["tarde"], lesson_days=set(), focus_items=[]
    )
    assert len(plan) == 1 and plan[0].focus == "Estudo livre"
