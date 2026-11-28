"""Learning Space V1: tudo sob o RLS do próprio aluno (user_transaction), sem IA generativa."""

from collections import OrderedDict
from datetime import UTC, datetime
from typing import Annotated, Any
from uuid import UUID

import psycopg
from fastapi import Depends, Request

from app.auth.dependencies import get_database
from app.auth.jwt import AuthenticatedUser
from app.db import BaseDatabase, as_connection_role
from app.errors import ApiError, forbidden, not_found
from app.learning import study_plan
from app.repositories.profiles import ProfileRepository
from app.scheduling import LOCAL_TZ
from app.schemas.learning import (
    CompletedLesson,
    LearningOut,
    LearningProgress,
    StudyBlockOut,
    StudyItem,
    StudyItemIn,
    StudyItemPatch,
    SubjectProgress,
    UpcomingLesson,
)

MAX_ITEMS = 200

_COMPLETED = """
select l.id as lesson_id, s.slug as subject, s.name as subject_name,
       pt.display_name as teacher_name,
       l.starts_at, l.ends_at, lp.completed_at,
       coalesce(n.topics, '{}') as topics, n.notes as teacher_notes,
       coalesce(n.student_consent, false) as learning_consent
  from public.lesson_protection lp
  join public.lessons l on l.id = lp.lesson_id
  join public.subjects s on s.id = l.subject_id
  left join public.profiles pt on pt.id = l.teacher_id
  left join public.lesson_learning_notes n on n.lesson_id = l.id
 where lp.student_id = %s and lp.delivery_status = 'completed'
 order by l.starts_at desc
 limit 100
"""
_UPCOMING = """
select l.id as lesson_id, s.name as subject_name, pt.display_name as teacher_name,
       l.starts_at, l.ends_at
  from public.lessons l
  join public.subjects s on s.id = l.subject_id
  left join public.profiles pt on pt.id = l.teacher_id
 where l.student_id = %s and l.status = 'scheduled' and l.ends_at > now()
 order by l.starts_at
 limit 20
"""
_ITEMS = """
select i.id, i.title, s.slug as subject, i.lesson_id, i.done, i.done_at, i.created_at
  from public.student_study_items i
  left join public.subjects s on s.id = i.subject_id
 where i.student_id = %s
 order by i.done, i.created_at desc
"""


class LearningService:
    def __init__(self, database: BaseDatabase, clock: Any = None) -> None:
        self._db = database
        self._now = clock or (lambda: datetime.now(UTC))

    def _student(self, conn: Any, user: AuthenticatedUser) -> None:
        if "student" not in ProfileRepository(conn).list_roles(user.id):
            raise forbidden("role_required", "Disponível apenas para contas de aluno.")

    def overview(self, user: AuthenticatedUser) -> LearningOut:
        with self._db.user_transaction(user) as conn:
            self._student(conn, user)
            # Transições por tempo da Proteção de Aula antes de ler (mesmas regras da varredura).
            with as_connection_role(conn):
                conn.execute("select private.lesson_protection_refresh_mine()")
            profile = conn.execute(
                "select learning_goal, preferred_weekdays::text[] as weekdays, "
                "preferred_periods::text[] as periods "
                "from public.student_profiles where user_id = %s",
                (user.id,),
            ).fetchone() or {"learning_goal": None, "weekdays": [], "periods": []}
            completed = conn.execute(_COMPLETED, (user.id,)).fetchall()
            upcoming = conn.execute(_UPCOMING, (user.id,)).fetchall()
            items = conn.execute(_ITEMS, (user.id,)).fetchall()

        by_subject: OrderedDict[str, dict[str, Any]] = OrderedDict()
        all_topics: list[str] = []
        minutes = 0
        for row in completed:
            dur = int((row["ends_at"] - row["starts_at"]).total_seconds() // 60)
            minutes += dur
            entry = by_subject.setdefault(
                row["subject"],
                {
                    "subject": row["subject"],
                    "subject_name": row["subject_name"],
                    "lessons_completed": 0,
                    "minutes_studied": 0,
                    "topics": [],
                },
            )
            entry["lessons_completed"] += 1
            entry["minutes_studied"] += dur
            for t in row["topics"] or []:
                if t not in entry["topics"]:
                    entry["topics"].append(t)
                if t not in all_topics:
                    all_topics.append(t)
        pending = [i["title"] for i in items if not i["done"]]
        lesson_days = {u["starts_at"].astimezone(LOCAL_TZ).date() for u in upcoming}
        plan = study_plan(
            now=self._now(),
            weekdays=list(profile["weekdays"] or []),
            periods=list(profile["periods"] or []),
            lesson_days=lesson_days,
            focus_items=pending[:3] + all_topics[:5],
        )
        return LearningOut(
            goal=profile["learning_goal"],
            preferred_weekdays=list(profile["weekdays"] or []),
            preferred_periods=list(profile["periods"] or []),
            progress=LearningProgress(
                lessons_completed=len(completed),
                minutes_studied=minutes,
                distinct_topics=len(all_topics),
                items_done=sum(1 for i in items if i["done"]),
                items_total=len(items),
                by_subject=[SubjectProgress(**v) for v in by_subject.values()],
            ),
            completed=[CompletedLesson(**r) for r in completed],
            upcoming=[UpcomingLesson(**r) for r in upcoming],
            plan=[
                StudyBlockOut(day=b.day, weekday=b.weekday, period=b.period, focus=b.focus)
                for b in plan
            ],  # type: ignore[arg-type]
            items=[StudyItem(**i) for i in items],
        )

    def add_item(self, user: AuthenticatedUser, data: StudyItemIn) -> StudyItem:
        with self._db.user_transaction(user) as conn:
            self._student(conn, user)
            count = conn.execute(
                "select count(*) as n from public.student_study_items where student_id = %s",
                (user.id,),
            ).fetchone()["n"]
            if count >= MAX_ITEMS:
                raise ApiError(409, "study_items_limit", "Limite de itens do checklist atingido.")
            subject_id = None
            if data.subject:
                row = conn.execute(
                    "select id from public.subjects where slug = %s", (data.subject,)
                ).fetchone()
                if row is None:
                    raise ApiError(422, "unknown_subject", f"Disciplina inválida: {data.subject}.")
                subject_id = row["id"]
            try:
                row = conn.execute(
                    "insert into public.student_study_items "
                    "(student_id, title, subject_id, lesson_id) "
                    "values (%s, %s, %s, %s) returning id",
                    (user.id, data.title, subject_id, data.lesson_id),
                ).fetchone()
            except psycopg.errors.InsufficientPrivilege as exc:
                # RLS: aula de outra pessoa (ou inexistente) não pode ser vinculada.
                raise not_found("lesson_not_found", "Aula não encontrada.") from exc
            item = conn.execute(
                _ITEMS.replace("order by", "and i.id = %s order by"), (user.id, row["id"])
            ).fetchone()
        return StudyItem(**item)

    def set_done(self, user: AuthenticatedUser, item_id: UUID, data: StudyItemPatch) -> StudyItem:
        with self._db.user_transaction(user) as conn:
            updated = conn.execute(
                "update public.student_study_items set done = %s, "
                "done_at = case when %s then now() end where id = %s and student_id = %s",
                (data.done, data.done, item_id, user.id),
            ).rowcount
            if updated != 1:
                raise not_found("study_item_not_found", "Item não encontrado.")
            item = conn.execute(
                _ITEMS.replace("order by", "and i.id = %s order by"), (user.id, item_id)
            ).fetchone()
        return StudyItem(**item)

    def delete_item(self, user: AuthenticatedUser, item_id: UUID) -> None:
        with self._db.user_transaction(user) as conn:
            deleted = conn.execute(
                "delete from public.student_study_items where id = %s and student_id = %s",
                (item_id, user.id),
            ).rowcount
        if deleted != 1:
            raise not_found("study_item_not_found", "Item não encontrado.")


def get_learning_service(
    request: Request, database: Annotated[BaseDatabase, Depends(get_database)]
) -> LearningService:
    return LearningService(database, getattr(request.app.state, "clock", None))
