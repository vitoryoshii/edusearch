"""Contratos da agenda (Fase 3A): conexão com o Google Agenda, disponibilidade e aulas de teste.

Entradas recusam campos desconhecidos (422). IDs de evento, links do Meet, status de sincronização
e cancelamento são definidos só pelo servidor.
"""

import re
from datetime import datetime
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from app.schemas.onboarding import Weekday

_STRICT = ConfigDict(extra="forbid")
_HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$|^24:00$")


def _hhmm(value: str) -> str:
    if not _HHMM.match(value):
        raise ValueError("use o formato HH:MM")
    return value


HHMM = Annotated[str, AfterValidator(_hhmm)]

CredentialKind = Literal["graduated", "specialist", "university_student", "tutor"]
CalendarStatus = Literal["not_configured", "not_connected", "connected", "revoked"]
SyncStatus = Literal["not_connected", "pending", "synced", "failed", "removed"]
LessonStatus = Literal["scheduled", "cancelled", "awaiting_payment", "expired"]


# ------------------------------------------------------------------------------- estado


class SchedulingStatus(BaseModel):
    """O que está liberado nesta fase para ESTA conta (o frontend esconde o que não estiver)."""

    stage: Literal["off", "testing", "production"]
    calendar_configured: bool
    # Interruptor de emergência ligado: novas reservas pausadas (o resto da agenda funciona).
    bookings_paused: bool = False
    # Esta conta pode fazer novas reservas agora (estágio, admissão, documentos e interruptor).
    bookings_open: bool = False
    # Aula de teste gratuita (POST /v1/lessons): só em testing. Em production, só checkout.
    test_lessons_enabled: bool = False
    # production: conta na allowlist do beta fechado (testing/off: sempre true).
    admitted: bool = True
    # Motivo de bookings_open=false, em código estável (null quando aberto).
    blocked_reason: (
        Literal[
            "scheduling_disabled",
            "bookings_paused",
            "not_admitted",
            "legal_documents_not_current",
        ]
        | None
    ) = None
    payments_enabled: Literal[False] = False
    commercial_lessons_enabled: Literal[False] = False


# ------------------------------------------------------------------------------- Google Agenda


class CalendarConnection(BaseModel):
    status: CalendarStatus
    connected_at: datetime | None = None
    revoked_at: datetime | None = None


class AuthorizationStart(BaseModel):
    authorization_url: str


class AuthorizationComplete(BaseModel):
    model_config = _STRICT

    code: Annotated[str, Field(min_length=10, max_length=2048)]
    state: Annotated[str, Field(min_length=20, max_length=2048)]


# ------------------------------------------------------------------------------- disponibilidade


class AvailabilityWindow(BaseModel):
    model_config = _STRICT

    weekday: Weekday
    start: HHMM
    end: HHMM


class AvailabilityIn(BaseModel):
    model_config = _STRICT

    windows: Annotated[list[AvailabilityWindow], Field(max_length=28)]


class AvailabilityOut(BaseModel):
    timezone: Literal["America/Sao_Paulo"] = "America/Sao_Paulo"
    windows: list[AvailabilityWindow]


ExceptionKind = Literal["blocked", "extra"]


class AvailabilityExceptionIn(BaseModel):
    """Horário extra numa data ou bloqueio (férias, compromisso). Horários com fuso."""

    model_config = _STRICT

    kind: ExceptionKind
    starts_at: datetime
    ends_at: datetime
    note: Annotated[str, Field(min_length=1, max_length=120)] | None = None

    @model_validator(mode="after")
    def _valid(self) -> Self:
        if self.starts_at.tzinfo is None or self.ends_at.tzinfo is None:
            raise ValueError("informe os horários com fuso (ex.: 2026-12-20T08:00:00-03:00)")
        if self.ends_at <= self.starts_at:
            raise ValueError("o fim precisa ser depois do início")
        if self.note is not None and not self.note.strip():
            raise ValueError("observação vazia")
        return self


class AvailabilityExceptionOut(BaseModel):
    id: UUID
    kind: ExceptionKind
    starts_at: datetime
    ends_at: datetime
    note: str | None


class AvailabilityExceptionsOut(BaseModel):
    timezone: Literal["America/Sao_Paulo"] = "America/Sao_Paulo"
    exceptions: list[AvailabilityExceptionOut]


# ------------------------------------------------------------------------------- professores


class BookableTeacher(BaseModel):
    """Item do catálogo. Só dados do cadastro real: sem preço, avaliação ou certificado."""

    id: UUID
    display_name: str
    avatar_url: str | None
    headline: str | None
    subjects: list[str]
    lesson_durations_minutes: list[int]
    modality: str | None
    experience: str | None = None
    # Preço por aula (centavos) definido pelo professor; o checkout recalcula no servidor.
    price_cents: int | None = None
    # Categoria do credenciamento APROVADO; "university_student" = graduação em andamento.
    credential: CredentialKind | None = None
    # Primeiro horário livre (menor duração oferecida) nos próximos 14 dias; null se não houver.
    next_slot: datetime | None = None


class TeacherPublicProfile(BaseModel):
    """Perfil público do professor publicado (ou do próprio, em pré-visualização)."""

    id: UUID
    display_name: str
    avatar_url: str | None
    headline: str | None
    bio: str | None
    specialties: str | None
    academic_background: str | None
    experience: str | None
    teaching_methods: list[str]
    methodology: str | None
    modality: str | None
    lesson_durations_minutes: list[int]
    subjects: list[str]
    price_cents: int | None = None
    credential: "CredentialKind | None" = None
    is_published: bool
    is_own_profile: bool
    timezone: Literal["America/Sao_Paulo"] = "America/Sao_Paulo"


class CatalogFilters(BaseModel):
    """Filtros do catálogo — somente atributos que o cadastro real tem."""

    q: Annotated[str, Field(min_length=1, max_length=60)] | None = None
    subject: Annotated[str, Field(max_length=60, pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")] | None = None
    modality: Literal["online", "presencial", "hibrido"] | None = None
    # Período com disponibilidade semanal cadastrada (horário de Brasília).
    period: Literal["manha", "tarde", "noite"] | None = None
    # Só professores com horário livre nos próximos 14 dias.
    available_only: bool = False
    limit: Annotated[int, Field(ge=1, le=50)] = 20
    offset: Annotated[int, Field(ge=0, le=1000)] = 0


class SlotsOut(BaseModel):
    timezone: Literal["America/Sao_Paulo"] = "America/Sao_Paulo"
    duration_minutes: int
    slots: list[datetime]


# ------------------------------------------------------------------------------- aulas


class LessonCreate(BaseModel):
    model_config = _STRICT

    teacher_id: UUID
    subject: Annotated[str, Field(min_length=2, max_length=60, pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")]
    starts_at: datetime
    duration_minutes: Literal[30, 45, 60, 90]
    # Gerada pelo app a cada intenção de reserva: reenviar (clique duplo, nova tentativa) devolve a
    # MESMA aula em vez de criar outra.
    idempotency_key: UUID

    @model_validator(mode="after")
    def _aware(self) -> Self:
        if self.starts_at.tzinfo is None:
            raise ValueError("starts_at precisa de fuso (ex.: 2026-12-01T14:00:00-03:00)")
        return self


class LessonParty(BaseModel):
    id: UUID
    display_name: str | None


class LessonOut(BaseModel):
    id: UUID
    role: Literal["teacher", "student"]
    teacher: LessonParty
    student: LessonParty
    subject: str
    starts_at: datetime
    ends_at: datetime
    status: LessonStatus
    # true = aula do piloto sem cobrança; false = aula paga (ver payment).
    is_test: bool = True
    calendar_sync_status: SyncStatus
    meet_url: str | None
    cancelled_at: datetime | None
    cancelled_by_role: Literal["teacher", "student"] | None
    created_at: datetime
    payment: "LessonPayment | None" = None
    # Proteção de Aula (só aulas pagas): estado de realização, separado do status da agenda.
    protection_status: (
        Literal[
            "scheduled",
            "in_progress",
            "awaiting_confirmation",
            "completed",
            "not_held",
            "disputed",
            "cancelled",
        ]
        | None
    ) = None


class LessonPayment(BaseModel):
    id: UUID
    status: str
    amount_cents: int
