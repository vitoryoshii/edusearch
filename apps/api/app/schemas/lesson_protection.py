"""Proteção de Aula EduSearch: entradas das ações dos participantes.

O horário de cada ação vem sempre do servidor; nenhuma entrada aceita horário de check-in.
"""

from datetime import datetime
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

DisputeReason = Literal[
    "teacher_absent", "student_absent", "lesson_incomplete", "technical_issue", "quality", "other"
]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CompletionReportIn(_Strict):
    # Tópicos abordados e anotações autorizadas: privados aos participantes da aula.
    topics: list[str] = Field(default_factory=list, max_length=20)
    notes: str | None = Field(default=None, max_length=4000)

    @field_validator("topics")
    @classmethod
    def _topics(cls, value: list[str]) -> list[str]:
        cleaned = [t.strip() for t in value if t and t.strip()]
        if any(len(t) > 120 for t in cleaned):
            raise ValueError("cada tópico pode ter até 120 caracteres")
        return cleaned


class ConfirmCompletionIn(_Strict):
    # Autoriza o uso futuro dos tópicos pelo Learning Engine (resumo, exercícios, plano).
    learning_consent: bool = False


class DisputeIn(_Strict):
    reason: DisputeReason
    description: str = Field(min_length=10, max_length=1000)


class DisputeResponseIn(_Strict):
    statement: str = Field(min_length=10, max_length=1000)


class RescheduleIn(_Strict):
    starts_at: datetime

    @model_validator(mode="after")
    def _aware(self) -> Self:
        if self.starts_at.tzinfo is None:
            raise ValueError("starts_at precisa de fuso (ex.: 2026-12-01T14:00:00-03:00)")
        return self


class RescheduleAnswerIn(_Strict):
    accept: bool


class AdminLessonResolutionIn(_Strict):
    # Nenhuma resolução executa estorno: "refund_due" abre a solicitação para a operação.
    resolution: Literal["release_to_teacher", "refund_due"]
    justification: str = Field(min_length=3, max_length=500)
