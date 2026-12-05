"""Portões do estágio da agenda (API_SCHEDULING_STAGE), usados pela agenda E pelo checkout.

- off: nada de agenda nem reserva (403 ``scheduling_disabled``).
- testing: agenda liberada às contas autenticadas; reserva gratuita = aula de TESTE.
- production (beta fechado):
  * só contas da allowlist de admissão (``private.scheduling_admitted``), de quem reserva E do
    professor reservado (isolamento: quem está fora do beta não aparece nem recebe reservas);
  * reserva só pelo checkout (``paid=True``); aula de teste gratuita é recusada;
  * exige versões vigentes dos documentos da contratação (``private.scheduling_legal_ready``);
    os aceites de cada pessoa continuam conferidos por ``require_booking_acceptances`` e pelo
    gatilho do banco.
- ``API_SCHEDULING_BOOKINGS_PAUSED=true`` pausa novas reservas em qualquer estágio.

Nada aqui liga produção: o estágio vem só da variável de ambiente.
"""

from typing import Any
from uuid import UUID

from app.config import Settings
from app.db import as_connection_role
from app.errors import ApiError, forbidden, service_unavailable
from app.repositories.scheduling import SchedulingRepository


def scheduling_disabled() -> ApiError:
    return forbidden("scheduling_disabled", "A agenda ainda não está disponível nesta fase.")


def not_admitted() -> ApiError:
    return forbidden(
        "scheduling_not_admitted",
        "A agenda está em beta fechado e ainda não foi liberada para esta conta.",
    )


def bookings_paused() -> ApiError:
    return service_unavailable(
        "scheduling_bookings_paused",
        "Novas reservas estão temporariamente pausadas. Suas aulas marcadas continuam valendo.",
    )


def legal_not_current() -> ApiError:
    return service_unavailable(
        "legal_documents_not_current",
        "As reservas abrem quando os documentos da contratação estiverem vigentes.",
    )


def test_lessons_disabled() -> ApiError:
    return forbidden(
        "test_lessons_disabled",
        "Nesta fase as reservas são feitas pelo pagamento. Aulas de teste não estão disponíveis.",
    )


def require_enabled(settings: Settings) -> None:
    if settings.scheduling_stage == "off":
        raise scheduling_disabled()


def is_admitted(conn: Any, settings: Settings, user_id: UUID) -> bool:
    if settings.scheduling_stage != "production":
        return True
    with as_connection_role(conn):
        return SchedulingRepository(conn).admitted(user_id)


def require_access(conn: Any, settings: Settings, user_id: UUID) -> None:
    """Acesso às telas da agenda (catálogo, horários, disponibilidade) no estágio atual."""
    require_enabled(settings)
    if not is_admitted(conn, settings, user_id):
        raise not_admitted()


def require_booking(
    conn: Any, settings: Settings, user_id: UUID, teacher_id: UUID, *, paid: bool
) -> None:
    """Nova reserva (aula de teste ou checkout). Repetições idempotentes não passam por aqui."""
    require_enabled(settings)
    if settings.scheduling_bookings_paused:
        raise bookings_paused()
    if settings.scheduling_stage != "production":
        return
    if not paid:
        raise test_lessons_disabled()
    with as_connection_role(conn):
        repo = SchedulingRepository(conn)
        if not repo.admitted(user_id):
            raise not_admitted()
        if not repo.admitted(teacher_id):
            # Professor fora do beta: para o aluno, simplesmente não existe.
            raise ApiError(404, "teacher_not_found", "Professor não encontrado.")
        if not repo.legal_ready():
            raise legal_not_current()


def booking_state(conn: Any, settings: Settings, user_id: UUID) -> dict[str, Any]:
    """Campos de SchedulingStatus que dependem da conta e do estágio."""
    stage = settings.scheduling_stage
    if stage == "off":
        return {"admitted": False, "bookings_open": False, "blocked_reason": "scheduling_disabled"}
    admitted = is_admitted(conn, settings, user_id)
    reason = None
    if settings.scheduling_bookings_paused:
        reason = "bookings_paused"
    elif not admitted:
        reason = "not_admitted"
    elif stage == "production":
        with as_connection_role(conn):
            if not SchedulingRepository(conn).legal_ready():
                reason = "legal_documents_not_current"
    return {"admitted": admitted, "bookings_open": reason is None, "blocked_reason": reason}
