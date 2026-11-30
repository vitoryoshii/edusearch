"""Documentos jurídicos: versões públicas, identificação institucional e aceite versionado."""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.auth.dependencies import CurrentUser
from app.schemas.common import ErrorResponse
from app.schemas.legal import LegalAcceptIn, LegalCatalogOut, MyLegalOut
from app.services.legal import LegalService, get_legal_service

router = APIRouter(tags=["documentos jurídicos"])
Service = Annotated[LegalService, Depends(get_legal_service)]
_ERRORS: dict[int | str, dict[str, object]] = {
    401: {"model": ErrorResponse},
    409: {"model": ErrorResponse, "description": "Documento ainda não vigente"},
    422: {"model": ErrorResponse},
}


@router.get("/v1/legal/documents", response_model=LegalCatalogOut)
def legal_documents(service: Service) -> LegalCatalogOut:
    """Identificação institucional e histórico de versões dos documentos (público)."""
    return service.catalog()


@router.get("/v1/me/legal", response_model=MyLegalOut, responses=_ERRORS)
def my_legal(user: CurrentUser, service: Service) -> MyLegalOut:
    """Versões vigentes, pendências de aceite (inclusive reaceite) e histórico da pessoa."""
    return service.mine(user)


@router.post(
    "/v1/me/legal/acceptances", response_model=MyLegalOut, status_code=201, responses=_ERRORS
)
def accept_legal(payload: LegalAcceptIn, user: CurrentUser, service: Service) -> MyLegalOut:
    """Registra o aceite das versões VIGENTES. Idempotente; nunca altera aceites anteriores."""
    return service.accept(user, payload)
