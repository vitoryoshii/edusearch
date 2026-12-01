"""Catálogo Acadêmico público: árvore, busca, especialidades e sugestões de disciplinas."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response

from app.auth.dependencies import CurrentUser
from app.schemas.catalog import (
    CatalogSpecialtyPage,
    CatalogSubjectPage,
    CatalogTreeOut,
    SubjectRequestIn,
    SubjectRequestOut,
)
from app.schemas.common import ErrorResponse
from app.services.catalog import CatalogService, get_catalog_service

router = APIRouter(tags=["catálogo"])
Service = Annotated[CatalogService, Depends(get_catalog_service)]
_ERRORS: dict[int | str, dict[str, object]] = {
    401: {"model": ErrorResponse},
    404: {"model": ErrorResponse},
    409: {"model": ErrorResponse},
    422: {"model": ErrorResponse},
    429: {"model": ErrorResponse},
    503: {"model": ErrorResponse, "description": "Banco indisponível"},
}
# Dados de referência sem dados pessoais: navegador e CDN podem guardar, mas revalidam SEMPRE pela
# versão do catálogo (ETag → 304 barato). Publicar/alterar no Admin muda a versão e a próxima
# leitura já recebe o catálogo novo — invalidação imediata, sem purga manual de CDN.
PUBLIC_CACHE = "public, no-cache"


def _cached(request: Request, response: Response, service: CatalogService) -> bool:
    """Define ETag/Cache-Control; True = o cliente já tem esta versão (304)."""
    etag = f'W/"catalog-{service.version()}"'
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = PUBLIC_CACHE
    return request.headers.get("if-none-match") == etag


def _not_modified(response: Response) -> Response:
    return Response(
        status_code=304,
        headers={"ETag": response.headers["ETag"], "Cache-Control": PUBLIC_CACHE},
    )


@router.get("/v1/catalog", response_model=CatalogTreeOut, responses=_ERRORS)
def catalog_tree(
    request: Request,
    response: Response,
    service: Service,
    include_subjects: bool = True,
) -> CatalogTreeOut | Response:
    """Categorias (com contagem), níveis de ensino e objetivos. Com ``include_subjects=false`` a
    resposta fica pequena mesmo com milhares de disciplinas: carregue-as por categoria em
    ``/v1/catalog/subjects?category=…`` (paginado)."""
    if _cached(request, response, service):
        return _not_modified(response)
    return service.tree(include_subjects)


@router.get("/v1/catalog/subjects", response_model=CatalogSubjectPage, responses=_ERRORS)
def catalog_subjects(
    request: Request,
    response: Response,
    service: Service,
    q: Annotated[str, Query(max_length=80)] = "",
    category: Annotated[str | None, Query(max_length=60, pattern=r"^[a-z0-9-]+$")] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0, le=10_000)] = 0,
) -> CatalogSubjectPage | Response:
    """Busca paginada sem acentos por nome, sinônimo, categoria ou especialidade
    ("calculo i" → Cálculo Diferencial…, "toefl" → Inglês)."""
    if _cached(request, response, service):
        return _not_modified(response)
    return service.search_subjects(q, category, limit, offset)


@router.get("/v1/catalog/specialties", response_model=CatalogSpecialtyPage, responses=_ERRORS)
def catalog_specialties(
    request: Request,
    response: Response,
    service: Service,
    subjects: Annotated[str, Query(max_length=1300, pattern=r"^[a-z0-9,-]*$")] = "",
    general: bool = True,
    q: Annotated[str, Query(max_length=80)] = "",
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=10_000)] = 0,
) -> CatalogSpecialtyPage | Response:
    """Especialidades das disciplinas informadas (slugs separados por vírgula) e, se ``general``,
    as gerais (ENEM, reforço escolar...)."""
    if _cached(request, response, service):
        return _not_modified(response)
    slugs = [s for s in subjects.split(",") if s][:20]
    return service.specialties(slugs, general, q, limit, offset)


@router.post(
    "/v1/catalog/subject-requests",
    response_model=SubjectRequestOut,
    status_code=201,
    responses=_ERRORS,
)
def request_subject(
    payload: SubjectRequestIn, user: CurrentUser, service: Service
) -> SubjectRequestOut:
    """Sugere uma disciplina que não está no catálogo. A equipe decide no Admin."""
    return service.request_subject(user, payload)


@router.get("/v1/me/subject-requests", response_model=list[SubjectRequestOut], responses=_ERRORS)
def my_subject_requests(user: CurrentUser, service: Service) -> list[SubjectRequestOut]:
    return service.my_requests(user)
