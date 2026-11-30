"""Contratos do Catálogo Acadêmico (leitura pública, sugestões e Admin)."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from app.schemas.onboarding import EducationLevel, Text

_STRICT = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CatalogSubject(BaseModel):
    slug: str
    name: str
    category: str | None = None
    category_name: str | None = None
    matched_alias: str | None = Field(
        default=None, description="Sinônimo que casou com a busca (ex.: 'Cálculo I')."
    )
    matched_specialty: str | None = Field(
        default=None, description="Especialidade que casou com a busca (ex.: 'TOEFL')."
    )


class CatalogCategory(BaseModel):
    slug: str
    name: str
    description: str | None
    subject_count: int = Field(description="Disciplinas ativas e publicadas na categoria.")
    subjects: list[CatalogSubject] = Field(
        description="Vazia com include_subjects=false (carregue por categoria, paginado)."
    )


class CatalogLevel(BaseModel):
    code: EducationLevel
    name: str


class CatalogGoal(BaseModel):
    slug: str
    name: str


class CatalogTreeOut(BaseModel):
    version: int = Field(description="Muda a cada alteração do catálogo (também é o ETag).")
    categories: list[CatalogCategory]
    levels: list[CatalogLevel]
    goals: list[CatalogGoal]


class CatalogSubjectPage(BaseModel):
    items: list[CatalogSubject]
    total: int
    limit: int
    offset: int


class CatalogSpecialty(BaseModel):
    slug: str
    name: str
    subject: str | None = Field(description="Slug da disciplina; nulo = especialidade geral.")


class CatalogSpecialtyPage(BaseModel):
    items: list[CatalogSpecialty]
    total: int
    limit: int
    offset: int


def _name(value: str) -> str:
    if not any(c.isalnum() for c in value):
        raise ValueError("informe o nome da disciplina")
    return value


class SubjectRequestIn(BaseModel):
    model_config = _STRICT

    name: Annotated[Text, Field(min_length=2, max_length=80), AfterValidator(_name)]
    category: Annotated[str, Field(max_length=60)] | None = None
    note: Annotated[Text, Field(max_length=300)] | None = None


class SubjectRequestOut(BaseModel):
    id: UUID
    name: str
    status: Literal["pending", "approved", "rejected", "duplicate"]
    resolved_subject: str | None = None
    created_at: datetime
    resolved_at: datetime | None = None


# ------------------------------------------------------------------------------- Admin

CatalogKind = Literal["categories", "subjects", "specialties", "aliases", "levels", "goals"]


class AdminCatalogSaveIn(BaseModel):
    """Campos aceitos por tipo; os demais são ignorados pelo banco. Slug só na criação."""

    model_config = _STRICT

    slug: Annotated[str, Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$", max_length=60)] | None = None
    name: Annotated[Text, Field(min_length=2, max_length=80)] | None = None
    alias: Annotated[Text, Field(min_length=2, max_length=80)] | None = None
    description: Annotated[Text, Field(max_length=300)] | None = None
    category_id: UUID | None = None
    subject: Annotated[str, Field(max_length=60)] | None = None
    sort_order: Annotated[int, Field(ge=0, le=100_000)] | None = None
    status: Literal["draft", "published"] | None = None
    is_active: bool | None = None


class AdminRequestResolveIn(BaseModel):
    model_config = _STRICT

    resolution: Literal["approve", "duplicate", "reject"]
    category_id: UUID | None = None
    subject_id: UUID | None = None
    note: Annotated[Text, Field(max_length=300)] | None = None
