"""API administrativa. Dados e permissões vêm exclusivamente do backend."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from app.auth.dependencies import BearerToken, CurrentUser
from app.schemas.catalog import AdminCatalogSaveIn, AdminRequestResolveIn, CatalogKind
from app.schemas.common import ErrorResponse
from app.schemas.lesson_protection import AdminLessonResolutionIn
from app.services.admin import AdminService, get_admin_service

router = APIRouter(prefix="/v1/admin", tags=["admin"])
Service = Annotated[AdminService, Depends(get_admin_service)]
_ERRORS = {
    401: {"model": ErrorResponse},
    403: {"model": ErrorResponse},
    404: {"model": ErrorResponse},
    503: {"model": ErrorResponse},
}


class TeacherAction(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    justification: str = Field(min_length=3, max_length=500)


@router.get("/me", responses=_ERRORS)
def me(user: CurrentUser, service: Service) -> dict:
    return service.me(user)


@router.get("/dashboard", responses=_ERRORS)
def dashboard(
    user: CurrentUser,
    service: Service,
    days: Annotated[int, Query(ge=1, le=365)] = 30,
    environment: Literal["production", "sandbox"] = "production",
) -> dict:
    return service.dashboard(user, days, environment)


@router.get("/teachers", responses=_ERRORS)
def teachers(
    user: CurrentUser,
    service: Service,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
    status: Literal["pending", "approved", "rejected"] | None = None,
) -> dict:
    return service.teachers(user, limit, offset, status)


@router.post(
    "/teachers/{teacher_id}/{action}", responses={**_ERRORS, 422: {"model": ErrorResponse}}
)
def teacher_action(
    teacher_id: UUID,
    action: Literal["approve", "reject", "suspend", "reactivate"],
    payload: TeacherAction,
    user: CurrentUser,
    service: Service,
) -> dict:
    return service.teacher_transition(user, teacher_id, action, payload.justification)


def _list(
    kind: str, user: CurrentUser, service: Service, limit: int, offset: int, query: str | None
) -> dict:
    return service.operational_list(user, kind, limit, offset, query)


@router.get("/students", responses=_ERRORS)
def students(
    user: CurrentUser,
    service: Service,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
    q: str | None = Query(default=None, max_length=80),
) -> dict:
    return _list("students", user, service, limit, offset, q)


@router.get("/lessons", responses=_ERRORS)
def lessons(
    user: CurrentUser,
    service: Service,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return _list("lessons", user, service, limit, offset, None)


@router.get("/payments", responses=_ERRORS)
def payments(
    user: CurrentUser,
    service: Service,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
    environment: Literal["production", "sandbox"] = "production",
) -> dict:
    return service.financial_list(user, "payments", limit, offset, environment)


@router.get("/payout-accounts", responses=_ERRORS)
def payout_accounts(
    user: CurrentUser,
    service: Service,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
    environment: Literal["production", "sandbox"] = "production",
) -> dict:
    return service.financial_list(user, "payout-accounts", limit, offset, environment)


@router.get("/notifications", responses=_ERRORS)
def notifications(
    user: CurrentUser,
    service: Service,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return _list("notifications", user, service, limit, offset, None)


@router.get("/audit", responses=_ERRORS)
def audit(
    user: CurrentUser,
    service: Service,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return _list("audit", user, service, limit, offset, None)


@router.get("/administrators", responses=_ERRORS)
def administrators(
    user: CurrentUser,
    service: Service,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return _list("administrators", user, service, limit, offset, None)


class TrustResolution(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    # Aprovar não é uma resolução humana: somente o Trust Engine aprova.
    resolution: Literal["reprocess", "request_changes", "reject", "uphold"]
    justification: str = Field(min_length=3, max_length=500)


@router.get("/trust", responses=_ERRORS)
def trust_overview(user: CurrentUser, service: Service) -> dict:
    return service.trust_overview(user)


@router.get("/trust/teachers/{teacher_id}", responses=_ERRORS)
def trust_teacher(teacher_id: UUID, user: CurrentUser, service: Service) -> dict:
    return service.trust_teacher(user, teacher_id)


@router.post(
    "/trust/contestations/{contestation_id}/resolve",
    responses={**_ERRORS, 422: {"model": ErrorResponse}},
)
def trust_resolve(
    contestation_id: UUID, payload: TrustResolution, user: CurrentUser, service: Service
) -> dict:
    return service.trust_resolve_contestation(
        user, contestation_id, payload.resolution, payload.justification
    )


@router.post(
    "/trust/teachers/{teacher_id}/reprocess",
    responses={**_ERRORS, 422: {"model": ErrorResponse}},
)
def trust_reprocess(
    teacher_id: UUID, payload: TeacherAction, user: CurrentUser, service: Service
) -> dict:
    return service.trust_reprocess(user, teacher_id, payload.justification)


# ------------------------------------------------- Trust V2: central de credenciamento

_TRUST_WRITE_ERRORS = {**_ERRORS, 422: {"model": ErrorResponse}}
Justification = Annotated[str, Field(min_length=20, max_length=500)]
ChangeReason = Literal[
    "document.identity_unreadable",
    "document.identity_mismatch",
    "document.identity_expired",
    "document.academic_unreadable",
    "document.academic_unverifiable",
    "document.academic_mismatch",
    "profile.incomplete",
    "profile.qualification_mismatch",
]


class _TrustIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class TrustEvidenceIn(_TrustIn):
    """Evidência humana: requisito, método, documento conferido e conferências realizadas.

    O servidor valida o método permitido por requisito, as conferências obrigatórias, a versão
    vigente do documento e se o revisor o abriu. Nenhum campo de estado vem do cliente.
    """

    requirement: Literal["identity.verified", "academic.issuer_verified"]
    method: Literal[
        "document_examination",
        "official_public_registry",
        "institution_confirmation",
        "digital_certificate",
    ]
    document_id: UUID
    result: Literal["passed", "failed", "inconclusive"]
    checks: list[Annotated[str, Field(pattern=r"^[a-z_]{3,60}$")]] = Field(max_length=10)
    reference: str | None = Field(default=None, min_length=3, max_length=300)
    justification: Justification


class TrustApproveIn(_TrustIn):
    justification: Justification


class TrustChangesIn(_TrustIn):
    reasons: list[ChangeReason] = Field(min_length=1, max_length=8)
    justification: Justification


class TrustRejectIn(_TrustIn):
    reason: Literal[
        "verification.identity_not_confirmed",
        "verification.qualification_not_confirmed",
        "verification.document_inconsistent",
        "verification.ineligible",
    ]
    justification: Justification


class TrustRevokeIn(_TrustIn):
    reason: Literal[
        "verification.credential_revoked_document",
        "verification.credential_revoked_conduct",
        "verification.credential_revoked_request",
    ]
    justification: Justification


@router.get("/trust/queue", responses=_TRUST_WRITE_ERRORS)
def trust_queue(
    user: CurrentUser,
    service: Service,
    status: Literal[
        "awaiting", "processing", "changes_requested", "approved", "rejected", "suspended", "all"
    ] = "awaiting",
    q: Annotated[str | None, Query(max_length=80)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return service.trust_queue(user, status, q, limit, offset)


@router.get("/trust/teachers/{teacher_id}/review", responses=_TRUST_WRITE_ERRORS)
def trust_review_dossier(teacher_id: UUID, user: CurrentUser, service: Service) -> dict:
    return service.trust_review_dossier(user, teacher_id)


@router.post(
    "/trust/documents/{document_id}/signed-url",
    responses={**_TRUST_WRITE_ERRORS, 503: {"model": ErrorResponse}},
)
def trust_document_url(
    document_id: UUID, request: Request, user: CurrentUser, token: BearerToken, service: Service
) -> dict:
    """URL assinada de 60 s, emitida com o JWT do revisor sob a policy do Storage. Auditada."""
    signer = getattr(request.app.state, "document_signer", None)
    return service.trust_document_url(user, document_id, token, signer)


@router.post("/trust/teachers/{teacher_id}/evidence", responses=_TRUST_WRITE_ERRORS)
def trust_record_evidence(
    teacher_id: UUID, payload: TrustEvidenceIn, user: CurrentUser, service: Service
) -> dict:
    return service.trust_record_evidence(user, teacher_id, payload.model_dump())


@router.post("/trust/teachers/{teacher_id}/approve", responses=_TRUST_WRITE_ERRORS)
def trust_approve(
    teacher_id: UUID, payload: TrustApproveIn, user: CurrentUser, service: Service
) -> dict:
    """Aprova somente se TODOS os requisitos tiverem evidência suficiente (checado no banco)."""
    return service.trust_approve(user, teacher_id, payload.justification)


@router.post("/trust/teachers/{teacher_id}/request-changes", responses=_TRUST_WRITE_ERRORS)
def trust_request_changes(
    teacher_id: UUID, payload: TrustChangesIn, user: CurrentUser, service: Service
) -> dict:
    return service.trust_request_changes(
        user, teacher_id, list(payload.reasons), payload.justification
    )


@router.post("/trust/teachers/{teacher_id}/reject", responses=_TRUST_WRITE_ERRORS)
def trust_reject(
    teacher_id: UUID, payload: TrustRejectIn, user: CurrentUser, service: Service
) -> dict:
    return service.trust_reject(user, teacher_id, payload.reason, payload.justification)


@router.post("/trust/teachers/{teacher_id}/revoke", responses=_TRUST_WRITE_ERRORS)
def trust_revoke(
    teacher_id: UUID, payload: TrustRevokeIn, user: CurrentUser, service: Service
) -> dict:
    return service.trust_revoke(user, teacher_id, payload.reason, payload.justification)


@router.get("/lessons/protection", responses=_ERRORS)
def lesson_protection_overview(user: CurrentUser, service: Service) -> dict:
    """Aulas contestadas, não realizadas e sem evidência, com valores bloqueados e exposição."""
    return service.lesson_protection_overview(user)


@router.get("/lessons/{lesson_id}/case", responses=_ERRORS)
def lesson_case(lesson_id: UUID, user: CurrentUser, service: Service) -> dict:
    return service.lesson_case(user, lesson_id)


@router.post("/lessons/{lesson_id}/resolve", responses={**_ERRORS, 422: {"model": ErrorResponse}})
def lesson_resolve(
    lesson_id: UUID, payload: AdminLessonResolutionIn, user: CurrentUser, service: Service
) -> dict:
    return service.lesson_resolve(user, lesson_id, payload.resolution, payload.justification)


# ------------------------------------------------------------------ catálogo acadêmico

_CATALOG_ERRORS = {**_ERRORS, 409: {"model": ErrorResponse}, 422: {"model": ErrorResponse}}


@router.get("/catalog-stats", responses=_ERRORS)
def catalog_stats(user: CurrentUser, service: Service) -> dict:
    """Indicadores reais do Catálogo Acadêmico (categorias, disciplinas, especialidades...)."""
    return service.catalog_stats(user)


@router.get("/catalog/{kind}", responses=_ERRORS)
def catalog_list(
    kind: Literal[CatalogKind, "requests"],
    user: CurrentUser,
    service: Service,
    q: Annotated[str | None, Query(max_length=80)] = None,
    active: bool | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    """Lista paginada (inclui rascunhos e desativados). Em ``requests``, active=true = pendentes."""
    return service.catalog_list(user, kind, q, active, limit, offset)


@router.post("/catalog/{kind}", status_code=201, responses=_CATALOG_ERRORS)
def catalog_create(
    kind: CatalogKind, payload: AdminCatalogSaveIn, user: CurrentUser, service: Service
) -> dict:
    return service.catalog_save(
        user, kind, None, payload.model_dump(mode="json", exclude_none=True)
    )


@router.put("/catalog/{kind}/{item_id}", responses=_CATALOG_ERRORS)
def catalog_update(
    kind: CatalogKind,
    item_id: UUID,
    payload: AdminCatalogSaveIn,
    user: CurrentUser,
    service: Service,
) -> dict:
    """Edição parcial: só os campos enviados mudam. Slug é permanente (ignorado na edição)."""
    data = payload.model_dump(mode="json", exclude_none=True, exclude={"slug"})
    if "description" in payload.model_fields_set and payload.description is None:
        data["description"] = None
    return service.catalog_save(user, kind, item_id, data)


@router.delete("/catalog/aliases/{alias_id}", responses=_CATALOG_ERRORS)
def catalog_delete_alias(alias_id: UUID, user: CurrentUser, service: Service) -> dict:
    """Só sinônimos são removidos; disciplinas, categorias e especialidades são desativadas."""
    return service.catalog_delete_alias(user, alias_id)


@router.post("/catalog/requests/{request_id}/resolve", responses=_CATALOG_ERRORS)
def catalog_resolve_request(
    request_id: UUID, payload: AdminRequestResolveIn, user: CurrentUser, service: Service
) -> dict:
    return service.catalog_resolve_request(
        user, request_id, payload.resolution, payload.category_id, payload.subject_id, payload.note
    )
