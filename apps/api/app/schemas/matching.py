"""Smart Match Engine V1: contratos da recomendação determinística."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

Level = Literal[
    "fundamental",
    "medio",
    "tecnico",
    "pre-vestibular",
    "graduacao",
    "pos-graduacao",
    "concursos",
    "livre",
]
Weekday = Literal["seg", "ter", "qua", "qui", "sex", "sab", "dom"]
Period = Literal["manha", "tarde", "noite"]
Modality = Literal["online", "presencial", "hibrido"]


class MatchQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    subject: Annotated[str, Field(max_length=60, pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")]
    level: Level | None = None
    budget_max_cents: Annotated[int, Field(ge=0, le=10_000_000)] | None = None
    modality: Modality | None = None
    weekdays: list[Weekday] = Field(default_factory=list, max_length=7)
    periods: list[Period] = Field(default_factory=list, max_length=3)
    # Preenche o que não foi informado com o perfil do aluno (nível, orçamento, preferências).
    use_profile: bool = True
    limit: Annotated[int, Field(ge=1, le=20)] = 10


class MatchCriteriaOut(BaseModel):
    subject: str
    level: Level | None
    budget_max_cents: int | None
    modality: Modality | None
    weekdays: list[Weekday]
    periods: list[Period]
    from_profile: list[str]


class MatchTeacher(BaseModel):
    id: UUID
    display_name: str
    avatar_url: str | None
    headline: str | None
    modality: str | None
    experience: str | None
    price_cents: int
    lesson_durations_minutes: list[int]


class MatchResult(BaseModel):
    teacher: MatchTeacher
    score: Annotated[int, Field(ge=0, le=100)]
    breakdown: dict[str, int]
    reasons: list[str]
    next_slot: datetime | None


class MatchOut(BaseModel):
    model_version: str
    weights: dict[str, int]
    criteria: MatchCriteriaOut
    results: list[MatchResult]
    total_candidates: int
    suggestions: list[str]
