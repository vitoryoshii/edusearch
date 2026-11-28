"""Learning Space V1: contratos (somente dados reais do aluno)."""

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class CompletedLesson(BaseModel):
    lesson_id: UUID
    subject: str
    subject_name: str
    teacher_name: str | None
    starts_at: datetime
    ends_at: datetime
    completed_at: datetime | None
    topics: list[str]
    teacher_notes: str | None
    learning_consent: bool


class StudyItem(BaseModel):
    id: UUID
    title: str
    subject: str | None
    lesson_id: UUID | None
    done: bool
    done_at: datetime | None
    created_at: datetime


class UpcomingLesson(BaseModel):
    lesson_id: UUID
    subject_name: str
    teacher_name: str | None
    starts_at: datetime
    ends_at: datetime


class StudyBlockOut(BaseModel):
    day: date
    weekday: str
    period: Literal["manha", "tarde", "noite"]
    focus: str


class SubjectProgress(BaseModel):
    subject: str
    subject_name: str
    lessons_completed: int
    minutes_studied: int
    topics: list[str]


class LearningProgress(BaseModel):
    lessons_completed: int
    minutes_studied: int
    distinct_topics: int
    items_done: int
    items_total: int
    by_subject: list[SubjectProgress]


class LearningOut(BaseModel):
    goal: str | None
    preferred_weekdays: list[str]
    preferred_periods: list[str]
    progress: LearningProgress
    completed: list[CompletedLesson]
    upcoming: list[UpcomingLesson]
    plan: list[StudyBlockOut]
    items: list[StudyItem]


class StudyItemIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: Annotated[str, Field(min_length=2, max_length=160)]
    subject: Annotated[str, Field(max_length=60, pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")] | None = None
    lesson_id: UUID | None = None

    @field_validator("title")
    @classmethod
    def _no_control(cls, value: str) -> str:
        if any(ord(ch) < 32 for ch in value):
            raise ValueError("título inválido")
        return value


class StudyItemPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    done: bool
