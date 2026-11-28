"""Smart Match Engine V1 (serviço): elegibilidade no banco, nota e explicação em app.matching."""

from typing import Annotated, Any

from fastapi import Depends, Request

from app.auth.dependencies import get_database
from app.auth.jwt import AuthenticatedUser
from app.db import BaseDatabase, as_connection_role
from app.errors import ApiError
from app.matching import MODEL_VERSION, WEIGHTS, Criteria, rank, score_candidate, suggestions
from app.repositories.catalog import CatalogRepository
from app.schemas.matching import (
    MatchCriteriaOut,
    MatchOut,
    MatchQuery,
    MatchResult,
    MatchTeacher,
)
from app.services.scheduling import DbSchedulingService, get_scheduling_service


class MatchService:
    def __init__(self, scheduling: DbSchedulingService) -> None:
        self._scheduling = scheduling

    @property
    def _env(self) -> str:
        stage = self._scheduling._settings.payments_stage  # noqa: SLF001
        return "production" if stage == "production" else "sandbox"

    @staticmethod
    def _criteria(query: MatchQuery, profile: dict[str, Any] | None) -> tuple[Criteria, list[str]]:
        used: list[str] = []
        p = profile or {}
        if not query.use_profile:
            p = {}

        def pick(value: Any, key: str) -> Any:
            if value not in (None, [], ()):
                return value
            got = p.get(key)
            if got not in (None, [], ()):
                used.append(key)
                return got
            return value

        level = pick(query.level, "education_level")
        budget = pick(query.budget_max_cents, "budget_max_cents")
        modality = pick(query.modality, "preferred_modality")
        weekdays = pick(query.weekdays, "preferred_weekdays") or []
        periods = pick(query.periods, "preferred_periods") or []
        criteria = Criteria(
            subject=query.subject,
            level=level,
            budget_max_cents=budget,
            modality=modality if modality != "hibrido" else None,
            weekdays=tuple(weekdays),
            periods=tuple(periods),
            difficulty_areas=tuple(p.get("difficulty_areas") or ()),
            goal=p.get("learning_goal"),
        )
        return criteria, used

    def match(self, user: AuthenticatedUser, query: MatchQuery) -> MatchOut:
        s = self._scheduling
        s._enabled()  # noqa: SLF001
        with s._db.user_transaction(user) as conn:  # noqa: SLF001
            s._guard(conn, user, "student")  # noqa: SLF001
            names = CatalogRepository(conn).subject_names()
            if query.subject not in names:
                raise ApiError(422, "unknown_subject", f"Disciplina inválida: {query.subject}.")
            profile = conn.execute(
                "select learning_goal, education_level::text as education_level, "
                "preferred_weekdays::text[] as preferred_weekdays, "
                "preferred_periods::text[] as preferred_periods, "
                "preferred_modality::text as preferred_modality, budget_max_cents, "
                "difficulty_areas::text[] as difficulty_areas "
                "from public.student_profiles where user_id = %s",
                (user.id,),
            ).fetchone()
            criteria, used = self._criteria(query, profile)
            with as_connection_role(conn):
                candidates = conn.execute(
                    "select private.match_candidates(%s, %s::public.payment_environment) as data",
                    (query.subject, self._env),
                ).fetchone()["data"]
            now = s._now()  # noqa: SLF001
            matches = []
            for cand in candidates:
                next_slot = s._next_slot(conn, user, cand)  # noqa: SLF001
                m = score_candidate(
                    criteria, cand, subject_name=names[query.subject], next_slot=next_slot, now=now
                )
                if m is not None:
                    matches.append(m)
        ranked = rank(matches)[: query.limit]
        results = [
            MatchResult(
                teacher=MatchTeacher(**{k: m.candidate.get(k) for k in MatchTeacher.model_fields}),
                score=m.score,
                breakdown=m.breakdown,
                reasons=m.reasons,
                next_slot=m.next_slot,
            )
            for m in ranked
        ]
        strong = [r for r in results if r.score >= 60]
        return MatchOut(
            model_version=MODEL_VERSION,
            weights=WEIGHTS,
            criteria=MatchCriteriaOut(
                subject=criteria.subject,
                level=criteria.level,  # type: ignore[arg-type]
                budget_max_cents=criteria.budget_max_cents,
                modality=criteria.modality,  # type: ignore[arg-type]
                weekdays=list(criteria.weekdays),  # type: ignore[arg-type]
                periods=list(criteria.periods),  # type: ignore[arg-type]
                from_profile=used,
            ),
            results=results,
            total_candidates=len(candidates),
            suggestions=[] if strong else suggestions(criteria, len(candidates)),
        )


def get_match_service(
    request: Request, database: Annotated[BaseDatabase, Depends(get_database)]
) -> MatchService:
    return MatchService(get_scheduling_service(request, database))  # type: ignore[arg-type]
