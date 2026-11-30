"""Aceite versionado dos documentos jurídicos: tudo sob RLS do próprio usuário.

O horário, o documento e a versão de cada aceite são definidos pelo banco (gatilho); o app só diz
quais documentos aceita e em que contexto. Aceites nunca são alterados nem apagados.
"""

from typing import Annotated, Any

import psycopg
from fastapi import Depends

from app import institutional as inst
from app.auth.dependencies import get_database
from app.auth.jwt import AuthenticatedUser
from app.db import BaseDatabase, as_connection_role
from app.errors import ApiError
from app.legal import TITLES, document_url, pending_versions
from app.repositories.profiles import ProfileRepository
from app.schemas.legal import (
    Channel,
    InstitutionOut,
    LegalAcceptanceOut,
    LegalAcceptIn,
    LegalCatalogOut,
    LegalDocumentVersion,
    MyLegalOut,
)

_VERSIONS = """
select id, document, version, status, audience, acceptance_kind, requires_reacceptance, summary,
       effective_at
  from public.legal_document_versions
 where status <> 'withdrawn'
 order by document, created_at desc
"""
_MINE = """
select id, document_version_id, document, version, acceptance_kind, context, accepted_at
  from public.legal_acceptances
 where user_id = %s
 order by accepted_at desc, document
"""


def _version(row: dict[str, Any]) -> LegalDocumentVersion:
    return LegalDocumentVersion(
        **row, title=TITLES[row["document"]], url=document_url(row["document"])
    )


def _titles(documents: list[str]) -> str:
    return ", ".join(TITLES.get(d, d) for d in documents)


def acceptance_required(documents: list[str]) -> ApiError:
    return ApiError(
        409,
        "legal_acceptance_required",
        "Para contratar, aceite antes os documentos vigentes: " + _titles(documents) + ".",
    )


def teacher_acceptance_required() -> ApiError:
    # Não expõe quais documentos faltam para outra pessoa.
    return ApiError(
        409,
        "teacher_legal_acceptance_required",
        "Este professor ainda não pode receber reservas. "
        "Tente outro professor ou volte mais tarde.",
    )


def require_booking_acceptances(conn: psycopg.Connection, student_id: Any, teacher_id: Any) -> None:
    """Contratação só com os aceites obrigatórios VIGENTES do aluno e do professor.

    Mesma regra do gatilho ``lessons_require_legal_acceptance`` (garantia final no banco); aqui a
    resposta é um 409 com os documentos. Sem versão vigente, a lista é vazia e nada é exigido.
    Roda dentro da transação do usuário, como o papel de conexão (a função é privada).
    """
    with as_connection_role(conn):
        row = conn.execute(
            "select private.legal_missing_documents(%s) as student, "
            "private.legal_missing_documents(%s) as teacher",
            (student_id, teacher_id),
        ).fetchone()
    assert row is not None  # noqa: S101 — SELECT sem FROM sempre devolve uma linha
    if row["student"]:
        raise acceptance_required(list(row["student"]))
    if row["teacher"]:
        raise teacher_acceptance_required()


def booking_legal_error(exc: psycopg.Error) -> ApiError | None:
    """Traduz a recusa do gatilho do banco (corrida com uma nova versão vigente)."""
    msg = (getattr(exc.diag, "message_primary", None) or "").strip()
    if msg == "legal_acceptance_required":
        detail = getattr(exc.diag, "message_detail", None) or ""
        return acceptance_required([d for d in detail.split(",") if d])
    if msg == "teacher_legal_acceptance_required":
        return teacher_acceptance_required()
    return None


def institution() -> InstitutionOut:
    return InstitutionOut(
        product=inst.PRODUCT,
        brand=inst.BRAND,
        registered_name=inst.REGISTERED_NAME,
        cnpj=inst.CNPJ,
        legal_form=inst.LEGAL_FORM,
        location=inst.LOCATION,
        address=inst.ADDRESS,
        signature=inst.signature_line(),
        channels=[Channel(key=k, email=v) for k, v in inst.CHANNELS.items()],
    )


class LegalService:
    def __init__(self, database: BaseDatabase) -> None:
        self._db = database

    def catalog(self) -> LegalCatalogOut:
        with self._db.anon_transaction() as conn:
            rows = conn.execute(_VERSIONS).fetchall()
        versions = [_version(r) for r in rows]
        return LegalCatalogOut(
            institution=institution(),
            versions=versions,
            acceptance_open=any(v.status == "current" for v in versions),
        )

    def _mine(self, conn: psycopg.Connection, user: AuthenticatedUser) -> MyLegalOut:
        rows = conn.execute(_VERSIONS).fetchall()
        current = [r for r in rows if r["status"] == "current"]
        accepted = conn.execute(_MINE, (user.id,)).fetchall()
        roles = ProfileRepository(conn).list_roles(user.id)
        return MyLegalOut(
            current=[_version(r) for r in current],
            pending=[_version(dict(r)) for r in pending_versions(current, accepted, roles)],
            acceptances=[
                LegalAcceptanceOut(
                    id=a["id"],
                    document=a["document"],
                    version=a["version"],
                    acceptance_kind=a["acceptance_kind"],
                    context=a["context"],
                    accepted_at=a["accepted_at"],
                )
                for a in accepted
            ],
        )

    def mine(self, user: AuthenticatedUser) -> MyLegalOut:
        with self._db.user_transaction(user) as conn:
            return self._mine(conn, user)

    def accept(self, user: AuthenticatedUser, data: LegalAcceptIn) -> MyLegalOut:
        with self._db.user_transaction(user) as conn:
            current = {
                r["document"]: r
                for r in conn.execute(_VERSIONS).fetchall()
                if r["status"] == "current"
            }
            missing = [d for d in data.documents if d not in current]
            if missing:
                raise ApiError(
                    409,
                    "legal_document_not_current",
                    "Documento ainda não vigente; não há versão para aceitar: "
                    + ", ".join(TITLES[d] for d in missing)
                    + ".",
                )
            informative = [
                d for d in data.documents if current[d]["acceptance_kind"] == "informative"
            ]
            if informative:
                raise ApiError(
                    422,
                    "legal_document_informative",
                    "Documento informativo não exige aceite: "
                    + ", ".join(TITLES[d] for d in informative)
                    + ".",
                )
            for d in data.documents:
                try:
                    conn.execute(
                        "insert into public.legal_acceptances "
                        "(user_id, document_version_id, context) values (%s, %s, %s) "
                        "on conflict (user_id, document_version_id) do nothing",
                        (user.id, current[d]["id"], data.context),
                    )
                except psycopg.errors.InsufficientPrivilege as exc:
                    raise ApiError(
                        409, "legal_document_not_current", "Documento ainda não vigente."
                    ) from exc
            return self._mine(conn, user)


def get_legal_service(
    database: Annotated[BaseDatabase, Depends(get_database)],
) -> LegalService:
    return LegalService(database)
