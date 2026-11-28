"""Proteção de Aula EduSearch (participantes autenticados; regras no banco)."""

import hmac
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request

from app.auth.dependencies import CurrentUser, get_database
from app.db import BaseDatabase
from app.errors import unauthorized
from app.schemas.common import ErrorResponse
from app.schemas.lesson_protection import (
    CompletionReportIn,
    ConfirmCompletionIn,
    DisputeIn,
    DisputeResponseIn,
    RescheduleAnswerIn,
    RescheduleIn,
)
from app.services.lesson_protection import (
    LessonProtectionService,
    get_lesson_protection_service,
    sweep,
)

router = APIRouter(tags=["proteção de aula"])
Service = Annotated[LessonProtectionService, Depends(get_lesson_protection_service)]
_ERRORS: dict[int | str, dict[str, object]] = {
    401: {"model": ErrorResponse},
    403: {"model": ErrorResponse},
    404: {"model": ErrorResponse, "description": "Aula inexistente ou de outra pessoa"},
    409: {"model": ErrorResponse, "description": "Ação fora da janela ou do estado da aula"},
    422: {"model": ErrorResponse},
}


@router.get("/v1/lessons/{lesson_id}/protection", responses=_ERRORS)
def protection(lesson_id: UUID, user: CurrentUser, service: Service) -> dict:
    """Estado da aula, evidências, prazos e ações permitidas agora (calculadas no servidor)."""
    return service.view(user, lesson_id)


@router.post("/v1/lessons/{lesson_id}/check-in", responses=_ERRORS)
def check_in(lesson_id: UUID, user: CurrentUser, service: Service) -> dict:
    """Registra a presença com o horário do servidor. Repetir não altera o primeiro registro."""
    return service.check_in(user, lesson_id)


@router.post("/v1/lessons/{lesson_id}/completion-report", responses=_ERRORS)
def completion_report(
    lesson_id: UUID, payload: CompletionReportIn, user: CurrentUser, service: Service
) -> dict:
    """Professor informa a conclusão. Não libera valores: aguarda o aluno ou a janela."""
    return service.report_completion(user, lesson_id, payload.topics, payload.notes)


@router.post("/v1/lessons/{lesson_id}/confirm", responses=_ERRORS)
def confirm(
    lesson_id: UUID, payload: ConfirmCompletionIn, user: CurrentUser, service: Service
) -> dict:
    """Aluno confirma que a aula aconteceu."""
    return service.confirm(user, lesson_id, payload.learning_consent)


@router.post("/v1/lessons/{lesson_id}/disputes", responses=_ERRORS)
def dispute(lesson_id: UUID, payload: DisputeIn, user: CurrentUser, service: Service) -> dict:
    """Contestação ou ausência da outra parte. Bloqueia a parcela até a resolução humana."""
    return service.dispute(user, lesson_id, payload.reason, payload.description)


@router.post("/v1/lessons/{lesson_id}/disputes/response", responses=_ERRORS)
def dispute_response(
    lesson_id: UUID, payload: DisputeResponseIn, user: CurrentUser, service: Service
) -> dict:
    return service.respond(user, lesson_id, payload.statement)


@router.post("/v1/lessons/{lesson_id}/reschedule", responses=_ERRORS)
def reschedule(lesson_id: UUID, payload: RescheduleIn, user: CurrentUser, service: Service) -> dict:
    return service.propose_reschedule(user, lesson_id, payload.starts_at)


@router.post("/v1/lessons/{lesson_id}/reschedule/{request_id}", responses=_ERRORS)
def answer_reschedule(
    lesson_id: UUID,
    request_id: UUID,
    payload: RescheduleAnswerIn,
    user: CurrentUser,
    service: Service,
) -> dict:
    return service.answer_reschedule(user, lesson_id, request_id, payload.accept)


@router.get("/v1/me/lesson-earnings", responses=_ERRORS)
def lesson_earnings(user: CurrentUser, service: Service) -> dict:
    """Parcela do professor por estado. Saldo da subconta não é saldo disponível para saque."""
    return service.earnings(user)


@router.post("/v1/internal/lessons/protection-sweep", tags=["internal"])
def protection_sweep(
    request: Request,
    database: Annotated[BaseDatabase, Depends(get_database)],
    secret: Annotated[str | None, Header(alias="X-Lesson-Sweep-Secret")] = None,
) -> dict[str, int]:
    """Máquina-a-máquina (Cron): aplica transições por tempo. Só contadores, nenhum dado de aula."""
    settings = request.app.state.settings
    expected = settings.lesson_protection_sweep_secret
    if expected is None or not hmac.compare_digest(secret or "", expected.get_secret_value()):
        raise unauthorized("invalid_sweep_credentials", "Credencial de serviço inválida.")
    return sweep(database, settings.lesson_protection_sweep_batch)
