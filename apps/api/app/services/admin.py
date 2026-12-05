"""Serviços administrativos: autorização persistida e negação por padrão."""

from datetime import UTC, datetime, timedelta
from typing import Annotated, Any
from uuid import UUID, uuid4

import psycopg
from fastapi import Depends, Request
from psycopg.types.json import Jsonb

from app.auth.dependencies import get_database
from app.auth.jwt import AuthenticatedUser
from app.db import BaseDatabase, as_connection_role
from app.errors import ApiError, forbidden, not_found, service_unavailable
from app.services.lesson_protection import AdminLessonProtection
from app.trust.review_storage import (
    SIGNED_URL_TTL_SECONDS,
    SignedUrlDeniedError,
    SignedUrlUnavailableError,
    StorageDocumentSigner,
)

# Códigos estáveis das regras do banco (Trust V2) → mensagens para o operador.
_TRUST_MESSAGES = {
    "trust_self_review_forbidden": "Ninguém pode revisar ou decidir o próprio credenciamento.",
    "trust_justification_invalid": "Informe uma justificativa entre 20 e 500 caracteres.",
    "trust_review_not_allowed": "O dossiê não está aguardando revisão.",
    "trust_review_requirement_invalid": "Requisito não admite revisão humana.",
    "trust_review_method_invalid": "Método de verificação não aceito para este requisito.",
    "trust_review_result_invalid": "Resultado inválido.",
    "trust_review_checks_invalid": "Conferência desconhecida para este requisito.",
    "trust_review_checks_incomplete": (
        "Para registrar como comprovado, marque todas as conferências."
    ),
    "trust_review_reference_required": "Informe a referência verificável da fonte consultada.",
    "trust_review_reference_invalid": (
        "A referência não pode conter números de documentos pessoais (CPF, RG etc.)."
    ),
    "trust_document_not_reviewable": "O documento não é a versão vigente válida deste dossiê.",
    "trust_document_not_examined": "Abra o documento antes de registrar a evidência.",
    "trust_approval_not_allowed": "O dossiê não pode ser aprovado no estado atual.",
    "trust_approval_requirements_unmet": "Ainda há requisitos sem evidência suficiente.",
    "trust_distinct_approver_required": (
        "A política exige que a aprovação seja feita por outra pessoa revisora."
    ),
    "trust_reason_invalid": "Motivo inválido.",
    "trust_transition_invalid": "Transição de credenciamento inválida para o estado atual.",
    "trust_filter_invalid": "Filtro inválido.",
}


def _trust_error(exc: psycopg.Error) -> Exception:
    """Mapeia as regras do banco do Trust Engine para erros HTTP estáveis."""
    state = exc.sqlstate
    code = str(getattr(exc.diag, "message_primary", "") or "")
    if state == "P0002":
        return not_found("trust_resource_not_found", "Registro não encontrado.")
    if state == "42501":
        if code == "trust_self_review_forbidden":
            return forbidden(code, _TRUST_MESSAGES[code])
        return forbidden("admin_permission_required", "Sua conta não tem permissão administrativa.")
    if state == "22023":
        return ApiError(
            422, code or "trust_action_invalid", _TRUST_MESSAGES.get(code, "Ação inválida.")
        )
    return exc


class AdminService:
    def __init__(self, database: BaseDatabase) -> None:
        self._db = database

    def _permission(self, user: AuthenticatedUser, permission: str) -> str:
        # A tabela privada não é exposta ao usuário: a função só roda como a API.
        with self._db.user_transaction(user) as conn:
            with as_connection_role(conn):
                role = conn.execute(
                    "select private.admin_role_for(%s) as role", (user.id,)
                ).fetchone()["role"]
                allowed = conn.execute(
                    "select private.admin_has_permission(%s, %s) as allowed", (user.id, permission)
                ).fetchone()["allowed"]
        if not allowed:
            raise forbidden(
                "admin_permission_required", "Sua conta não tem permissão administrativa."
            )
        return str(role)

    def me(self, user: AuthenticatedUser) -> dict[str, Any]:
        # /me comprova a identidade administrativa; não exige dashboard.read para que
        # auditores possam iniciar sessão sem receber privilégios de outro módulo.
        with self._db.user_transaction(user) as conn:
            with as_connection_role(conn):
                role = conn.execute(
                    "select private.admin_role_for(%s) as role", (user.id,)
                ).fetchone()["role"]
        if not role:
            raise forbidden(
                "admin_permission_required", "Sua conta não tem permissão administrativa."
            )
        return {"id": user.id, "role": role}

    def _read_v2(self, query: str, params: tuple[object, ...]) -> dict[str, Any]:
        try:
            with self._db.service_transaction() as conn:
                return conn.execute(query, params).fetchone()["data"]
        except psycopg.errors.UndefinedFunction as exc:
            raise service_unavailable(
                "admin_schema_update_required",
                "O módulo administrativo aguarda a atualização revisada do banco.",
            ) from exc

    def dashboard(
        self, user: AuthenticatedUser, days: int, environment: str = "production"
    ) -> dict[str, Any]:
        self._permission(user, "dashboard.read")
        since = datetime.now(UTC) - timedelta(days=days)
        return self._read_v2(
            "select private.admin_dashboard_v2(%s, %s, %s) as data",
            (user.id, since, environment),
        )

    def financial_list(
        self, user: AuthenticatedUser, kind: str, limit: int, offset: int, environment: str
    ) -> dict[str, Any]:
        self._permission(user, "payments.read")
        return self._read_v2(
            "select private.admin_financial_list_v2(%s, %s, %s, %s, %s) as data",
            (user.id, kind.replace("-", "_"), limit, offset, environment),
        )

    def teachers(
        self, user: AuthenticatedUser, limit: int, offset: int, status: str | None
    ) -> dict[str, Any]:
        self._permission(user, "teachers.read")
        return self._read_v2(
            "select private.admin_teachers_v2(%s, %s, %s, %s) as data",
            (user.id, limit, offset, status),
        )

    def teacher_transition(
        self, user: AuthenticatedUser, teacher_id: UUID, action: str, justification: str
    ) -> dict[str, Any]:
        permission = f"teachers.{action if action != 'reactivate' else 'suspend'}"
        self._permission(user, permission)
        try:
            with self._db.service_transaction() as conn:
                row = conn.execute(
                    "select private.admin_transition_teacher(%s, %s, %s, %s, %s) as data",
                    (user.id, teacher_id, action, justification, uuid4()),
                ).fetchone()
        except Exception as exc:
            # Não converte falhas de banco genéricas; só evita enumerar professor inexistente.
            if getattr(exc, "sqlstate", None) == "P0002":
                raise not_found("teacher_not_found", "Professor não encontrado.") from exc
            if getattr(exc, "sqlstate", None) == "22023" and "trust_credential_required" in str(
                exc
            ):
                raise ApiError(
                    422,
                    "trust_credential_required",
                    "O professor ainda não tem credenciamento aprovado pelo Trust Engine.",
                ) from exc
            if getattr(exc, "sqlstate", None) == "22023" and "teacher_transition_invalid" in str(
                exc
            ):
                raise ApiError(
                    422, "teacher_transition_invalid", "Transição de professor inválida."
                ) from exc
            raise
        return row["data"]

    # ---------------------------------------------------------------- Trust Engine

    def trust_overview(self, user: AuthenticatedUser) -> dict[str, Any]:
        self._permission(user, "teachers.read")
        with self._db.service_transaction() as conn:
            row = conn.execute(
                "select private.admin_trust_overview(%s) as data", (user.id,)
            ).fetchone()
        return row["data"]

    def trust_teacher(self, user: AuthenticatedUser, teacher_id: UUID) -> dict[str, Any]:
        self._permission(user, "teachers.read")
        try:
            with self._db.service_transaction() as conn:
                row = conn.execute(
                    "select private.admin_trust_teacher(%s, %s) as data", (user.id, teacher_id)
                ).fetchone()
        except Exception as exc:
            if getattr(exc, "sqlstate", None) == "P0002":
                raise not_found("teacher_not_found", "Dossiê não encontrado.") from exc
            raise
        return row["data"]

    def _trust_write(self, sql: str, params: tuple[Any, ...]) -> dict[str, Any]:
        # O erro é traduzido DENTRO da transação: a camada de banco converteria 42501 em um
        # "forbidden" genérico. Levantar ApiError aqui ainda desfaz a transação inteira.
        with self._db.service_transaction() as conn:
            try:
                row = conn.execute(sql, params).fetchone()
            except psycopg.Error as exc:
                mapped = _trust_error(exc)
                if mapped is exc:
                    raise
                raise mapped from exc
        return row["data"]

    # ------------------------------------------------- Trust V2: revisão humana auditável

    def trust_queue(
        self, user: AuthenticatedUser, status: str, query: str | None, limit: int, offset: int
    ) -> dict[str, Any]:
        self._permission(user, "teachers.read")
        return self._trust_write(
            "select private.admin_trust_queue(%s, %s, %s, %s, %s) as data",
            (user.id, status, query, limit, offset),
        )

    def trust_review_dossier(self, user: AuthenticatedUser, teacher_id: UUID) -> dict[str, Any]:
        self._permission(user, "teachers.read")
        return self._trust_write(
            "select private.admin_trust_review_dossier(%s, %s) as data", (user.id, teacher_id)
        )

    def trust_document_url(
        self,
        user: AuthenticatedUser,
        document_id: UUID,
        token: str,
        signer: StorageDocumentSigner | None,
    ) -> dict[str, Any]:
        self._permission(user, "teachers.verify")
        if signer is None:
            raise service_unavailable(
                "document_viewer_unavailable", "Visualização de documentos indisponível."
            )
        grant = self._trust_write(
            "select private.admin_trust_document_access(%s, %s, %s) as data",
            (user.id, document_id, uuid4()),
        )
        try:
            url = signer.sign(grant["storage_path"], token)
        except SignedUrlDeniedError as exc:
            raise forbidden(
                "document_access_denied", "O Storage negou o acesso a este documento."
            ) from exc
        except SignedUrlUnavailableError as exc:
            raise service_unavailable(
                "document_viewer_unavailable", "Visualização de documentos indisponível."
            ) from exc
        # O caminho interno do objeto não é devolvido ao navegador.
        return {
            "url": url,
            "expires_in": SIGNED_URL_TTL_SECONDS,
            "content_type": grant["content_type"],
            "kind": grant["kind"],
            "version": grant["version"],
        }

    def trust_record_evidence(
        self, user: AuthenticatedUser, teacher_id: UUID, data: dict[str, Any]
    ) -> dict[str, Any]:
        self._permission(user, "teachers.verify")
        return self._trust_write(
            "select private.admin_trust_record_evidence(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
            " as data",
            (
                user.id,
                teacher_id,
                data["requirement"],
                data["method"],
                data["document_id"],
                data["result"],
                data["checks"],
                data.get("reference"),
                data["justification"],
                uuid4(),
            ),
        )

    def trust_approve(
        self, user: AuthenticatedUser, teacher_id: UUID, justification: str
    ) -> dict[str, Any]:
        self._permission(user, "teachers.approve")
        return self._trust_write(
            "select private.admin_trust_approve(%s, %s, %s, %s) as data",
            (user.id, teacher_id, justification, uuid4()),
        )

    def trust_request_changes(
        self, user: AuthenticatedUser, teacher_id: UUID, reasons: list[str], justification: str
    ) -> dict[str, Any]:
        self._permission(user, "teachers.reject")
        return self._trust_write(
            "select private.admin_trust_request_changes(%s, %s, %s, %s, %s) as data",
            (user.id, teacher_id, reasons, justification, uuid4()),
        )

    def trust_reject(
        self, user: AuthenticatedUser, teacher_id: UUID, reason: str, justification: str
    ) -> dict[str, Any]:
        self._permission(user, "teachers.reject")
        return self._trust_write(
            "select private.admin_trust_reject(%s, %s, %s, %s, %s) as data",
            (user.id, teacher_id, reason, justification, uuid4()),
        )

    def trust_revoke(
        self, user: AuthenticatedUser, teacher_id: UUID, reason: str, justification: str
    ) -> dict[str, Any]:
        self._permission(user, "teachers.suspend")
        return self._trust_write(
            "select private.admin_trust_revoke(%s, %s, %s, %s, %s) as data",
            (user.id, teacher_id, reason, justification, uuid4()),
        )

    def trust_resolve_contestation(
        self,
        user: AuthenticatedUser,
        contestation_id: UUID,
        resolution: str,
        justification: str,
    ) -> dict[str, Any]:
        self._permission(user, "teachers.reject")
        return self._trust_write(
            "select private.admin_trust_resolve_contestation(%s, %s, %s, %s, %s) as data",
            (user.id, contestation_id, resolution, justification, uuid4()),
        )

    def trust_reprocess(
        self, user: AuthenticatedUser, teacher_id: UUID, justification: str
    ) -> dict[str, Any]:
        self._permission(user, "teachers.reject")
        return self._trust_write(
            "select private.admin_trust_reprocess(%s, %s, %s, %s) as data",
            (user.id, teacher_id, justification, uuid4()),
        )

    # ------------------------------------------------------------ Proteção de Aula

    def lesson_protection_overview(self, user: AuthenticatedUser) -> dict[str, Any]:
        self._permission(user, "lessons.read")
        return AdminLessonProtection(self._db).overview(user.id)

    def lesson_case(self, user: AuthenticatedUser, lesson_id: UUID) -> dict[str, Any]:
        self._permission(user, "lessons.read")
        return AdminLessonProtection(self._db).case(user.id, lesson_id)

    def lesson_resolve(
        self, user: AuthenticatedUser, lesson_id: UUID, resolution: str, justification: str
    ) -> dict[str, Any]:
        # Nenhum estorno é executado: refund_due só abre a solicitação de reembolso.
        self._permission(user, "lessons.resolve")
        engine = AdminLessonProtection(self._db)
        return engine.resolve(user.id, lesson_id, resolution, justification)

    def operational_list(
        self, user: AuthenticatedUser, kind: str, limit: int, offset: int, query: str | None
    ) -> dict[str, Any]:
        permissions = {
            "students": "users.read",
            "lessons": "lessons.read",
            "payments": "payments.read",
            "payout-accounts": "payments.read",
            "notifications": "notifications.read",
            "audit": "audit.read",
            "administrators": "admins.manage",
        }
        self._permission(user, permissions[kind])
        with self._db.service_transaction() as conn:
            row = conn.execute(
                "select private.admin_operational_list(%s, %s, %s, %s, %s) as data",
                (user.id, kind.replace("-", "_"), limit, offset, query),
            ).fetchone()
        return row["data"]

    # ------------------------------------------------------------------ catálogo acadêmico

    def catalog_stats(self, user: AuthenticatedUser) -> dict[str, Any]:
        self._permission(user, "catalog.read")
        with self._db.service_transaction() as conn:
            row = conn.execute(
                "select private.admin_catalog_stats(%s) as data", (user.id,)
            ).fetchone()
        return row["data"]

    def catalog_list(
        self,
        user: AuthenticatedUser,
        kind: str,
        query: str | None,
        active: bool | None,
        limit: int,
        offset: int,
    ) -> dict[str, Any]:
        self._permission(user, "catalog.read")
        with self._db.service_transaction() as conn:
            row = conn.execute(
                "select private.admin_catalog_list(%s, %s, %s, %s, %s, %s) as data",
                (user.id, kind, query, active, limit, offset),
            ).fetchone()
        return row["data"]

    def catalog_save(
        self, user: AuthenticatedUser, kind: str, item_id: UUID | None, data: dict[str, Any]
    ) -> dict[str, Any]:
        self._permission(user, "catalog.manage")
        return self._catalog_call(
            "select private.admin_catalog_save(%s, %s, %s, %s, %s) as data",
            (user.id, kind, item_id, Jsonb(data), uuid4()),
        )

    def catalog_delete_alias(self, user: AuthenticatedUser, alias_id: UUID) -> dict[str, Any]:
        self._permission(user, "catalog.manage")
        return self._catalog_call(
            "select private.admin_catalog_delete_alias(%s, %s, %s) as data",
            (user.id, alias_id, uuid4()),
        )

    def catalog_resolve_request(
        self,
        user: AuthenticatedUser,
        request_id: UUID,
        resolution: str,
        category_id: UUID | None,
        subject_id: UUID | None,
        note: str | None,
    ) -> dict[str, Any]:
        self._permission(user, "catalog.manage")
        return self._catalog_call(
            "select private.admin_catalog_resolve_request(%s, %s, %s, %s, %s, %s, %s) as data",
            (user.id, request_id, resolution, category_id, subject_id, note, uuid4()),
        )

    def _catalog_call(self, sql: str, params: tuple[Any, ...]) -> dict[str, Any]:
        """Executa uma escrita do catálogo e traduz as regras do banco em erros estáveis."""
        try:
            with self._db.service_transaction() as conn:
                row = conn.execute(sql, params).fetchone()
        except psycopg.errors.UniqueViolation as exc:
            raise ApiError(
                409, "catalog_duplicate", "Já existe um registro com este nome, slug ou sinônimo."
            ) from exc
        except psycopg.errors.InsufficientPrivilege as exc:
            raise forbidden(
                "admin_permission_required", "Sua conta não tem permissão administrativa."
            ) from exc
        except psycopg.errors.NoDataFound as exc:
            raise not_found("catalog_not_found", "Registro do catálogo não encontrado.") from exc
        except psycopg.errors.RaiseException as exc:
            msg = (getattr(exc.diag, "message_primary", None) or "").strip()
            texts = {
                "catalog_slug_immutable": "O slug é permanente e não pode ser alterado.",
                "catalog_unpublish_forbidden": (
                    "Registro publicado não volta a rascunho: desative-o para ocultá-lo."
                ),
                "subject_request_resolved": "Esta sugestão já foi decidida.",
            }
            if msg in texts:
                raise ApiError(409, msg, texts[msg]) from exc
            raise
        except (
            psycopg.errors.InvalidParameterValue,
            psycopg.errors.NotNullViolation,
            psycopg.errors.CheckViolation,
            psycopg.errors.InvalidTextRepresentation,
        ) as exc:
            detail = getattr(exc.diag, "message_detail", None)
            raise ApiError(
                422, "catalog_invalid", f"Dados inválidos{': ' + detail if detail else '.'}"
            ) from exc
        return row["data"]


def get_admin_service(
    request: Request, database: Annotated[BaseDatabase, Depends(get_database)]
) -> AdminService:
    return AdminService(database)
