"""Learning Space V1: histórico, tópicos, anotações, checklist, progresso e cronograma do aluno."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response

from app.auth.dependencies import CurrentUser
from app.schemas.common import ErrorResponse
from app.schemas.learning import LearningOut, StudyItem, StudyItemIn, StudyItemPatch
from app.services.learning import LearningService, get_learning_service

router = APIRouter(tags=["estudos"])
Service = Annotated[LearningService, Depends(get_learning_service)]
_ERRORS: dict[int | str, dict[str, object]] = {
    401: {"model": ErrorResponse},
    403: {"model": ErrorResponse},
    404: {"model": ErrorResponse},
    409: {"model": ErrorResponse},
    422: {"model": ErrorResponse},
}


@router.get("/v1/me/learning", response_model=LearningOut, responses=_ERRORS)
def learning(user: CurrentUser, service: Service) -> LearningOut:
    """Área de estudos: só aulas concluídas do próprio aluno e dados que ele mesmo cadastrou."""
    return service.overview(user)


@router.post("/v1/me/study-items", response_model=StudyItem, status_code=201, responses=_ERRORS)
def add_item(payload: StudyItemIn, user: CurrentUser, service: Service) -> StudyItem:
    return service.add_item(user, payload)


@router.put("/v1/me/study-items/{item_id}", response_model=StudyItem, responses=_ERRORS)
def set_done(
    item_id: UUID, payload: StudyItemPatch, user: CurrentUser, service: Service
) -> StudyItem:
    return service.set_done(user, item_id, payload)


@router.delete("/v1/me/study-items/{item_id}", status_code=204, responses=_ERRORS)
def delete_item(item_id: UUID, user: CurrentUser, service: Service) -> Response:
    service.delete_item(user, item_id)
    return Response(status_code=204)
