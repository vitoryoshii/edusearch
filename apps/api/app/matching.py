"""Smart Match Engine V1: recomendação DETERMINÍSTICA de professores (sem IA, sem serviço externo).

Pontuação normalizada de 0 a 100, com pesos fixos e versionados:

    disciplina 35 · disponibilidade 25 · orçamento 20 · experiência 15 · modalidade 5

Cada critério vale de 0 a 1; a nota é a soma ponderada, arredondada. Critérios que o aluno não
informou ficam neutros (valem 1) e são identificados na explicação. O "objetivo de aprendizagem"
(dificuldades e texto do objetivo) não altera a nota: desempata e explica.

Os candidatos já chegam ELEGÍVEIS (credenciados, publicados, conta ativa, preço, disponibilidade e
elegibilidade comercial — private.match_candidates). Sem horário livre nos próximos 14 dias o
professor é excluído: disponibilidade válida é obrigatória.
"""

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from app.scheduling import LOCAL_TZ, Window

MODEL_VERSION = "smart-match-2026.11-v1"
WEIGHTS: dict[str, int] = {
    "subject": 35,
    "availability": 25,
    "budget": 20,
    "experience": 15,
    "modality": 5,
}
EXPERIENCE_SCORE = {"menos-1": 0.25, "1-3": 0.5, "3-5": 0.8, "5-mais": 1.0}
EXPERIENCE_LABEL = {
    "menos-1": "menos de 1 ano",
    "1-3": "1 a 3 anos",
    "3-5": "3 a 5 anos",
    "5-mais": "mais de 5 anos",
}
PERIODS = {"manha": (6 * 60, 12 * 60), "tarde": (12 * 60, 18 * 60), "noite": (18 * 60, 24 * 60)}
PERIOD_LABEL = {"manha": "manhã", "tarde": "tarde", "noite": "noite"}
WEEKDAYS = ("seg", "ter", "qua", "qui", "sex", "sab", "dom")
LEVEL_LABEL = {
    "fundamental": "Ensino Fundamental",
    "medio": "Ensino Médio",
    "tecnico": "Ensino Técnico",
    "pre-vestibular": "Pré-vestibular",
    "graduacao": "Graduação",
    "pos-graduacao": "Pós-graduação",
    "concursos": "Concursos",
    "livre": "Curso livre",
}
MODALITY_LABEL = {"online": "online", "presencial": "presencial", "hibrido": "online e presencial"}
# Dificuldade declarada pelo aluno → metodologia do professor que a endereça.
DIFFICULTY_TO_METHOD = {
    "base": "teorica",
    "exercicios": "exercicios",
    "pratica": "pratica",
    "fala": "conversacao",
    "organizacao": "projetos",
}
METHOD_LABEL = {
    "teorica": "explicação teórica",
    "exercicios": "listas de exercícios",
    "pratica": "prática guiada",
    "conversacao": "conversação",
    "projetos": "projetos e organização",
}
BUDGET_TOLERANCE = 0.25  # até 25% acima do orçamento a nota cai linearmente até zero
STOPWORDS = {
    "para", "com", "uma", "que", "das", "dos", "meu", "minha", "mais", "como", "sobre", "aula",
    "aulas", "quero", "preciso", "estudar", "aprender", "melhorar",
}  # fmt: skip


@dataclass(frozen=True)
class Criteria:
    subject: str
    level: str | None = None
    budget_max_cents: int | None = None
    modality: str | None = None
    weekdays: tuple[str, ...] = ()
    periods: tuple[str, ...] = ()
    difficulty_areas: tuple[str, ...] = ()
    goal: str | None = None


@dataclass
class Match:
    candidate: dict[str, Any]
    score: int
    breakdown: dict[str, int]
    reasons: list[str] = field(default_factory=list)
    next_slot: datetime | None = None
    method_fit: int = 0


def _brl(cents: int) -> str:
    return f"R$ {cents / 100:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _windows(candidate: dict[str, Any]) -> list[Window]:
    return [
        Window(str(w["weekday"]), int(w["start_minute"]), int(w["end_minute"]))
        for w in candidate.get("windows") or []
    ]


def subject_score(c: Criteria, cand: dict[str, Any], subject_name: str) -> tuple[float, str]:
    levels = cand.get("subject_levels") or []
    if c.level and levels and c.level not in levels:
        return 0.6, f"Ensina {subject_name}, mas não lista {LEVEL_LABEL.get(c.level, c.level)}"
    if c.level and (not levels or c.level in levels):
        return 1.0, f"Ensina {subject_name} para {LEVEL_LABEL.get(c.level, c.level)}"
    return 1.0, f"Ensina {subject_name}"


def availability_score(
    c: Criteria, windows: list[Window], next_slot: datetime, now: datetime
) -> tuple[float, str]:
    if c.weekdays or c.periods:
        days = c.weekdays or WEEKDAYS
        periods = c.periods or tuple(PERIODS)
        wanted = [(d, p) for d in days for p in periods]
        covered = [
            (d, p)
            for d, p in wanted
            if any(
                w.weekday == d and w.start_minute < PERIODS[p][1] and w.end_minute > PERIODS[p][0]
                for w in windows
            )
        ]
        ratio = len(covered) / len(wanted)
        if not covered:
            return 0.0, "Não atende nos dias e períodos que você prefere"
        periods_hit = sorted({p for _, p in covered}, key=list(PERIODS).index)
        label = ", ".join(PERIOD_LABEL[p] for p in periods_hit)
        return (
            ratio,
            f"Atende {len(covered)} de {len(wanted)} combinações de dia e período ({label})",
        )
    local = next_slot.astimezone(LOCAL_TZ)
    delta = next_slot - now
    when = local.strftime("%d/%m às %H:%M")
    if delta <= timedelta(days=3):
        return 1.0, f"Próximo horário livre em {when}"
    if delta <= timedelta(days=7):
        return 0.8, f"Próximo horário livre em {when}"
    return 0.6, f"Próximo horário livre em {when}"


def budget_score(c: Criteria, price_cents: int) -> tuple[float, str | None]:
    if c.budget_max_cents is None:
        return 1.0, None
    if price_cents <= c.budget_max_cents:
        return 1.0, f"Dentro do seu orçamento ({_brl(price_cents)} por aula)"
    limit = c.budget_max_cents * (1 + BUDGET_TOLERANCE)
    if price_cents >= limit or c.budget_max_cents == 0:
        return 0.0, f"Acima do seu orçamento ({_brl(price_cents)} por aula)"
    ratio = 1 - (price_cents - c.budget_max_cents) / (limit - c.budget_max_cents)
    return ratio, f"Um pouco acima do seu orçamento ({_brl(price_cents)} por aula)"


def experience_score(experience: str | None) -> tuple[float, str | None]:
    if not experience:
        return 0.0, None
    return EXPERIENCE_SCORE.get(experience, 0.0), (
        f"Experiência declarada: {EXPERIENCE_LABEL.get(experience, experience)}"
    )


def modality_score(c: Criteria, modality: str | None) -> tuple[float, str | None]:
    if not c.modality:
        return 1.0, None
    if modality == c.modality or modality == "hibrido":
        return 1.0, f"Atende {MODALITY_LABEL.get(c.modality, c.modality)}"
    return 0.0, f"Atende só {MODALITY_LABEL.get(modality or '', 'outra modalidade')}"


def _tokens(text: str | None) -> set[str]:
    if not text:
        return set()
    plain = unicodedata.normalize("NFKD", text.lower()).encode("ascii", "ignore").decode()
    return {t for t in re.findall(r"[a-z0-9]{4,}", plain) if t not in STOPWORDS}


def goal_fit(c: Criteria, cand: dict[str, Any]) -> tuple[int, list[str]]:
    """Objetivo de aprendizagem: desempata e explica, sem alterar a nota."""
    reasons: list[str] = []
    methods = set(cand.get("teaching_methods") or [])
    wanted = {DIFFICULTY_TO_METHOD[d] for d in c.difficulty_areas if d in DIFFICULTY_TO_METHOD}
    hits = sorted(methods & wanted)
    if hits:
        reasons.append(
            "Metodologia alinhada às suas dificuldades: " + ", ".join(METHOD_LABEL[m] for m in hits)
        )
    goal_words = _tokens(c.goal)
    # Especialidades do catálogo acadêmico que casam com o objetivo (ex.: objetivo "Preparação
    # para o ENEM" ↔ especialidade "ENEM"): explicam e desempatam, sem alterar a nota.
    catalog = [sp for sp in cand.get("catalog_specialties") or [] if goal_words & _tokens(sp)]
    if catalog:
        reasons.append("Especialidade declarada: " + ", ".join(catalog[:3]))
    profile_words = _tokens(" ".join(filter(None, [cand.get("headline"), cand.get("specialties")])))
    common = sorted(goal_words & profile_words)
    if common:
        reasons.append("O perfil menciona: " + ", ".join(common[:3]))
    return len(hits) + len(catalog) + len(common), reasons


def score_candidate(
    c: Criteria,
    cand: dict[str, Any],
    *,
    subject_name: str,
    next_slot: datetime | None,
    now: datetime,
) -> Match | None:
    """Nota 0–100 com explicação. ``None`` quando não há horário livre em 14 dias."""
    if next_slot is None:
        return None
    parts: dict[str, float] = {}
    reasons: list[str] = []
    parts["subject"], why = subject_score(c, cand, subject_name)
    reasons.append(why)
    parts["availability"], why = availability_score(c, _windows(cand), next_slot, now)
    reasons.append(why)
    parts["budget"], why_opt = budget_score(c, int(cand["price_cents"]))
    if why_opt:
        reasons.append(why_opt)
    parts["experience"], why_opt = experience_score(cand.get("experience"))
    if why_opt:
        reasons.append(why_opt)
    parts["modality"], why_opt = modality_score(c, cand.get("modality"))
    if why_opt:
        reasons.append(why_opt)
    fit, goal_reasons = goal_fit(c, cand)
    breakdown = {k: round(WEIGHTS[k] * v) for k, v in parts.items()}
    score = round(sum(WEIGHTS[k] * v for k, v in parts.items()))
    return Match(
        candidate=cand,
        score=max(0, min(100, score)),
        breakdown=breakdown,
        reasons=reasons + goal_reasons,
        next_slot=next_slot,
        method_fit=fit,
    )


def rank(matches: list[Match]) -> list[Match]:
    """Nota ↓, aderência ao objetivo ↓, horário mais próximo ↑, nome (estável)."""
    far = datetime.max.replace(tzinfo=LOCAL_TZ)
    return sorted(
        matches,
        key=lambda m: (
            -m.score,
            -m.method_fit,
            m.next_slot or far,
            str(m.candidate.get("display_name") or ""),
            str(m.candidate.get("id")),
        ),
    )


def suggestions(c: Criteria, total_candidates: int) -> list[str]:
    """Alternativas reais de filtro quando nada (ou pouco) combina."""
    out: list[str] = []
    if total_candidates == 0:
        out.append("Ainda não há professores credenciados com horários para esta disciplina.")
        out.append("Tente outra disciplina ou volte em breve.")
        return out
    if c.budget_max_cents is not None:
        out.append("Aumente o orçamento máximo ou remova o limite de preço.")
    if c.weekdays or c.periods:
        out.append("Inclua outros dias ou períodos.")
    if c.modality:
        out.append("Aceite outras modalidades (online ou presencial).")
    if c.level:
        out.append("Remova o nível de ensino para ver professores da disciplina em geral.")
    return out or ["Os professores desta disciplina não têm horários livres nos próximos 14 dias."]
