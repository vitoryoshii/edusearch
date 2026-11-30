"""Learning Space V1: regras puras (sem IA, sem conteúdo inventado).

Cronograma determinístico: próximas aulas agendadas + blocos de estudo nos dias/períodos que o
próprio aluno informou no perfil. Os blocos sugerem revisar tópicos REAIS das aulas concluídas e
itens pendentes do checklist; sem tópicos nem itens, o bloco fica genérico ("Estudo livre").
"""

from dataclasses import dataclass
from datetime import date, datetime, timedelta

from app.scheduling import LOCAL_TZ

WEEKDAYS = ("seg", "ter", "qua", "qui", "sex", "sab", "dom")
PERIOD_LABEL = {"manha": "Manhã", "tarde": "Tarde", "noite": "Noite"}


@dataclass(frozen=True)
class StudyBlock:
    day: date
    weekday: str
    period: str
    focus: str


def study_plan(
    *,
    now: datetime,
    weekdays: list[str],
    periods: list[str],
    lesson_days: set[date],
    focus_items: list[str],
    days: int = 7,
    limit: int = 6,
) -> list[StudyBlock]:
    """Blocos nos próximos ``days`` dias, só em dias/períodos preferidos e fora dos dias com aula.

    Os focos giram em ordem sobre ``focus_items`` (tópicos e itens reais). Sem preferência
    cadastrada, não há cronograma: o app pede para o aluno informar dias e períodos.
    """
    if not weekdays or not periods:
        return []
    today = now.astimezone(LOCAL_TZ).date()
    blocks: list[StudyBlock] = []
    k = 0
    for offset in range(1, days + 1):
        d = today + timedelta(days=offset)
        wd = WEEKDAYS[d.weekday()]
        if wd not in weekdays or d in lesson_days:
            continue
        for p in [p for p in PERIOD_LABEL if p in periods][:1]:
            focus = (
                f"Revisar: {focus_items[k % len(focus_items)]}" if focus_items else "Estudo livre"
            )
            k += 1
            blocks.append(StudyBlock(day=d, weekday=wd, period=p, focus=focus))
        if len(blocks) >= limit:
            break
    return blocks
