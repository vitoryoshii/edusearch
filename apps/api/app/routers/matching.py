"""Smart Match Engine V1: recomendação determinística e explicada de professores."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.auth.dependencies import CurrentUser
from app.schemas.common import ErrorResponse
from app.schemas.matching import MatchOut, MatchQuery
from app.services.matching import MatchService, get_match_service

router = APIRouter(tags=["recomendação"])
Service = Annotated[MatchService, Depends(get_match_service)]
_ERRORS: dict[int | str, dict[str, object]] = {
    401: {"model": ErrorResponse},
    403: {"model": ErrorResponse, "description": "Só alunos; agenda desligada"},
    422: {"model": ErrorResponse},
}


@router.get("/v1/match/teachers", response_model=MatchOut, responses=_ERRORS)
def match_teachers(
    user: CurrentUser, service: Service, query: Annotated[MatchQuery, Query()]
) -> MatchOut:
    """Professores elegíveis ordenados por compatibilidade (0–100), com os motivos de cada nota.

    Só professores credenciados, publicados, com conta ativa, preço, horário livre em 14 dias e
    elegibilidade comercial. Sem IA, sem avaliações inventadas: só dados reais do cadastro.
    """
    return service.match(user, query)
