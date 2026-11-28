"""Lesson Protection Engine: check-in, conclusão, contestação, remarcação e elegibilidade.

Toda regra (janela de check-in, tolerância, janela de contestação, transições e bloqueio da
parcela do professor) vive no banco, em funções ``private.lesson_*`` executadas sob bloqueio e
com as claims verificadas do JWT. A API só autentica, valida o formato e traduz os erros.
"""

from collections.abc import Callable
from typing import Annotated, Any
from uuid import UUID, uuid4

import psycopg
from fastapi import Depends, Request

from app.auth.dependencies import get_database
from app.auth.jwt import AuthenticatedUser
from app.config import Settings
from app.db import BaseDatabase, as_connection_role
from app.errors import ApiError, forbidden, not_found
from app.repositories.profiles import ProfileRepository

# Código estável → (status HTTP, mensagem). Desconhecidos viram 409 genérico.
_ERRORS: dict[str, tuple[int, str]] = {
    "lesson_action_not_allowed": (409, "Esta ação não está disponível para a aula agora."),
    "checkin_window_closed": (409, "O check-in só fica disponível perto do horário da aula."),
    "checkin_required": (409, "Faça o check-in antes de informar a conclusão."),
    "lesson_not_finished": (409, "A conclusão só pode ser informada no fim da aula."),
    "lesson_not_started": (409, "A aula ainda não começou."),
    "absence_tolerance_pending": (
        409,
        "Aguarde o fim da tolerância de atraso antes de informar ausência.",
    ),
    "contest_window_closed": (
        409,
        "A janela de contestação pelo app terminou. Fale com o suporte: seus direitos como "
        "consumidor continuam garantidos.",
    ),
    "dispute_already_open": (409, "Já existe uma contestação em análise para esta aula."),
    "lesson_already_resolved": (409, "Esta aula já foi resolvida pela equipe EduSearch."),
    "dispute_reason_invalid": (422, "Motivo de contestação inválido para o seu papel."),
    "dispute_description_invalid": (422, "Descreva o ocorrido em 10 a 1000 caracteres."),
    "learning_notes_invalid": (422, "Tópicos ou anotações inválidos."),
    "reschedule_slot_invalid": (
        422,
        "Novo horário inválido: escolha um horário futuro dentro da disponibilidade.",
    ),
    "reschedule_slot_unavailable": (409, "Este horário já está ocupado."),
}


def _translate(exc: psycopg.Error) -> ApiError:
    state = getattr(exc, "sqlstate", None)
    message = str(getattr(getattr(exc, "diag", None), "message_primary", "") or "")
    if state == "P0002":
        return not_found("lesson_not_found", "Aula não encontrada.")
    if state == "P0001" and message in _ERRORS:
        status, text = _ERRORS[message]
        return ApiError(status, message, text)
    if state == "P0001":
        return ApiError(409, "lesson_action_not_allowed", _ERRORS["lesson_action_not_allowed"][1])
    raise exc


class LessonProtectionService:
    def __init__(
        self,
        database: BaseDatabase,
        settings: Settings,
        *,
        on_rescheduled: Callable[[AuthenticatedUser, UUID], None] | None = None,
    ) -> None:
        self._db = database
        self._settings = settings
        self._on_rescheduled = on_rescheduled

    @property
    def _env(self) -> str:
        return "production" if self._settings.payments_stage == "production" else "sandbox"

    def _call(self, user: AuthenticatedUser, sql: str, params: tuple[Any, ...]) -> dict[str, Any]:
        try:
            with self._db.user_transaction(user) as conn, as_connection_role(conn):
                row = conn.execute(sql, params).fetchone()
        except psycopg.errors.RaiseException as exc:
            raise _translate(exc) from exc
        except psycopg.errors.NoDataFound as exc:
            raise _translate(exc) from exc
        return row["data"]

    def view(self, user: AuthenticatedUser, lesson_id: UUID) -> dict[str, Any]:
        return self._call(user, "select private.lesson_protection_view(%s) as data", (lesson_id,))

    def _act(self, user: AuthenticatedUser, lesson_id: UUID, sql: str, *params: Any) -> dict:
        self._call(user, sql, (lesson_id, *params))
        return self.view(user, lesson_id)

    def check_in(self, user: AuthenticatedUser, lesson_id: UUID) -> dict[str, Any]:
        return self._act(user, lesson_id, "select private.lesson_check_in(%s) as data")

    def report_completion(
        self, user: AuthenticatedUser, lesson_id: UUID, topics: list[str], notes: str | None
    ) -> dict[str, Any]:
        return self._act(
            user,
            lesson_id,
            "select private.lesson_report_completion(%s, %s::text[], %s) as data",
            topics,
            notes,
        )

    def confirm(self, user: AuthenticatedUser, lesson_id: UUID, consent: bool) -> dict[str, Any]:
        return self._act(
            user, lesson_id, "select private.lesson_confirm_completion(%s, %s) as data", consent
        )

    def dispute(
        self, user: AuthenticatedUser, lesson_id: UUID, reason: str, description: str
    ) -> dict[str, Any]:
        return self._act(
            user,
            lesson_id,
            "select private.lesson_open_dispute(%s, %s, %s) as data",
            reason,
            description,
        )

    def respond(self, user: AuthenticatedUser, lesson_id: UUID, statement: str) -> dict[str, Any]:
        return self._act(
            user, lesson_id, "select private.lesson_dispute_respond(%s, %s) as data", statement
        )

    def propose_reschedule(
        self, user: AuthenticatedUser, lesson_id: UUID, starts_at: Any
    ) -> dict[str, Any]:
        return self._act(
            user,
            lesson_id,
            "select private.lesson_propose_reschedule(%s, %s) as data",
            starts_at,
        )

    def answer_reschedule(
        self, user: AuthenticatedUser, lesson_id: UUID, request_id: UUID, accept: bool
    ) -> dict[str, Any]:
        result = self._call(
            user,
            "select private.lesson_answer_reschedule(%s, %s, %s) as data",
            (lesson_id, request_id, accept),
        )
        if result.get("accepted") and self._on_rescheduled is not None:
            # O novo horário já está gravado; a agenda é sincronizada em seguida (sem rollback).
            self._on_rescheduled(user, lesson_id)
        return self.view(user, lesson_id)

    def earnings(self, user: AuthenticatedUser) -> dict[str, Any]:
        with self._db.user_transaction(user) as conn:
            if "teacher" not in ProfileRepository(conn).list_roles(user.id):
                raise forbidden("role_required", "Disponível apenas para contas de professor.")
            with as_connection_role(conn):
                # Aulas vencidas do próprio professor antes de somar (mesmas regras da varredura).
                conn.execute("select private.lesson_protection_refresh_mine()")
                row = conn.execute(
                    "select private.lesson_earnings_summary("
                    "%s::public.payment_environment) as data",
                    (self._env,),
                ).fetchone()
        data = dict(row["data"])
        # O saldo creditado na subconta pelo split NÃO é saldo sacável: só aulas concluídas.
        data["withdrawals_enabled"] = bool(
            self._env == "production" and self._settings.subaccount_withdrawals_enabled
        )
        return data


class AdminLessonProtection:
    """Leitura e resolução administrativas (RBAC e auditoria no banco)."""

    def __init__(self, database: BaseDatabase) -> None:
        self._db = database

    def _run(self, sql: str, params: tuple[Any, ...]) -> dict[str, Any]:
        try:
            with self._db.service_transaction() as conn:
                row = conn.execute(sql, params).fetchone()
        except psycopg.Error as exc:
            state = getattr(exc, "sqlstate", None)
            if state == "42501":
                raise forbidden(
                    "admin_permission_required", "Sua conta não tem permissão administrativa."
                ) from exc
            if state == "P0002":
                raise not_found("lesson_not_found", "Aula não encontrada.") from exc
            if state == "22023":
                code = str(getattr(getattr(exc, "diag", None), "message_primary", "") or "")
                raise ApiError(422, code or "lesson_resolution_invalid", "Ação inválida.") from exc
            raise
        return row["data"]

    def overview(self, actor: UUID) -> dict[str, Any]:
        return self._run("select private.admin_lesson_protection_overview(%s) as data", (actor,))

    def case(self, actor: UUID, lesson_id: UUID) -> dict[str, Any]:
        return self._run("select private.admin_lesson_case(%s, %s) as data", (actor, lesson_id))

    def resolve(
        self, actor: UUID, lesson_id: UUID, resolution: str, justification: str
    ) -> dict[str, Any]:
        return self._run(
            "select private.admin_lesson_resolve(%s, %s, %s, %s, %s) as data",
            (actor, lesson_id, resolution, justification, uuid4()),
        )


def get_lesson_protection_service(
    request: Request, database: Annotated[BaseDatabase, Depends(get_database)]
) -> LessonProtectionService:
    from app.services.scheduling import get_scheduling_service  # noqa: PLC0415 — evita ciclo

    scheduling = get_scheduling_service(request, database)

    def on_rescheduled(user: AuthenticatedUser, lesson_id: UUID) -> None:
        scheduling.reschedule_calendar(user, lesson_id)  # type: ignore[attr-defined]

    return LessonProtectionService(
        database, request.app.state.settings, on_rescheduled=on_rescheduled
    )


def sweep(database: BaseDatabase, batch: int) -> dict[str, int]:
    """Varredura agendada (sem usuário): transições por tempo e conclusão por evidência."""
    with database.service_transaction() as conn:
        row = conn.execute(
            "select private.lesson_protection_sweep(%s) as data", (batch,)
        ).fetchone()
    return dict(row["data"])
