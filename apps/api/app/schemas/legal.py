"""Documentos jurídicos: versões, aceites e identificação institucional."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.legal import AcceptanceContext, LegalDocument


class LegalDocumentVersion(BaseModel):
    id: UUID
    document: LegalDocument
    title: str
    url: str
    version: str
    status: Literal["candidate", "current", "superseded"]
    audience: Literal["all", "student", "teacher"]
    acceptance_kind: Literal["accept", "acknowledge", "informative"]
    requires_reacceptance: bool
    summary: str
    effective_at: datetime | None


class Channel(BaseModel):
    key: str
    email: str


class InstitutionOut(BaseModel):
    product: str
    brand: str
    # Pendentes (None) até a validação cadastral: nunca preenchidos por presunção.
    registered_name: str | None
    cnpj: str
    legal_form: str
    location: str
    address: str | None
    signature: str
    channels: list[Channel]


class LegalCatalogOut(BaseModel):
    institution: InstitutionOut
    # Histórico público de versões (candidatas, vigentes e substituídas).
    versions: list[LegalDocumentVersion]
    # Falso enquanto nenhum documento estiver vigente (aceite ainda indisponível).
    acceptance_open: bool


class LegalAcceptanceOut(BaseModel):
    id: UUID
    document: LegalDocument
    version: str
    acceptance_kind: Literal["accept", "acknowledge"]
    context: AcceptanceContext
    accepted_at: datetime


class MyLegalOut(BaseModel):
    current: list[LegalDocumentVersion]
    pending: list[LegalDocumentVersion]
    acceptances: list[LegalAcceptanceOut]


class LegalAcceptIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    documents: Annotated[list[LegalDocument], Field(min_length=1, max_length=7)]
    context: AcceptanceContext

    @field_validator("documents")
    @classmethod
    def _unique(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("documentos repetidos")
        return value
