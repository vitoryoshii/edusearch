"""Catálogo Acadêmico: leitura pública (anon + RLS), busca sem acentos e sugestões.

Toda leitura pública roda como ``anon``: o RLS só entrega registros ativos e publicados. A busca
compara o termo normalizado em Python (app.catalog.catalog_key) com ``search_key``/``alias_key``
gravados pelo banco (private.catalog_key), sem chamar funções privadas.
"""

from typing import Annotated, Any

import psycopg
from fastapi import Depends

from app.auth.dependencies import get_database
from app.auth.jwt import AuthenticatedUser
from app.catalog import catalog_key, like_pattern
from app.db import BaseDatabase
from app.errors import ApiError, not_found
from app.schemas.catalog import (
    CatalogCategory,
    CatalogGoal,
    CatalogLevel,
    CatalogSpecialty,
    CatalogSpecialtyPage,
    CatalogSubject,
    CatalogSubjectPage,
    CatalogTreeOut,
    SubjectRequestIn,
    SubjectRequestOut,
)

_SEARCH = """
select s.slug, s.name, c.slug as category, c.name as category_name,
       case when %(q)s = '' or s.search_key like %(k)s then null
            else (select a.alias from public.subject_aliases a
                   where a.subject_id = s.id and a.alias_key like %(k)s
                   order by a.alias limit 1) end as matched_alias,
       case when %(q)s = '' or s.search_key like %(k)s then null
            else (select sp.name from public.specialties sp
                   where sp.subject_id = s.id and sp.is_active and sp.status = 'published'
                     and sp.search_key like %(k)s
                   order by sp.sort_order, sp.name limit 1) end as matched_specialty,
       count(*) over () as total
  from public.subjects s
  left join public.subject_categories c on c.id = s.category_id
 where s.is_active and s.status = 'published'
   and (%(category)s::text is null or c.slug = %(category)s)
   and (%(q)s = ''
        or s.search_key like %(k)s
        or c.search_key like %(k)s
        or exists (select 1 from public.subject_aliases a
                    where a.subject_id = s.id and a.alias_key like %(k)s)
        or exists (select 1 from public.specialties sp
                    where sp.subject_id = s.id and sp.is_active and sp.status = 'published'
                      and sp.search_key like %(k)s))
 order by case when %(q)s = '' then 0
               when s.search_key = %(q)s then 0
               when s.search_key like %(prefix)s then 1
               when s.search_key like %(k)s then 2
               when exists (select 1 from public.subject_aliases a
                             where a.subject_id = s.id and a.alias_key like %(k)s) then 3
               when c.search_key like %(k)s then 5
               else 4 end,
          case when %(q)s = '' then s.sort_order else 0 end,
          s.name
 limit %(limit)s offset %(offset)s
"""

_SPECIALTIES = """
select sp.slug, sp.name, s.slug as subject, count(*) over () as total
  from public.specialties sp
  left join public.subjects s on s.id = sp.subject_id
 where sp.is_active and sp.status = 'published'
   and ((%(general)s and sp.subject_id is null) or s.slug = any(%(subjects)s))
   and (%(q)s = '' or sp.search_key like %(k)s)
 order by sp.subject_id nulls first, sp.sort_order, sp.name
 limit %(limit)s offset %(offset)s
"""

_REQUESTS = """
select q.id, q.name, q.status, s.slug as resolved_subject, q.created_at, q.resolved_at
  from public.subject_requests q
  left join public.subjects s on s.id = q.resolved_subject_id
 where q.requested_by = %s
 order by q.created_at desc
 limit 50
"""


def _page(rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    total = int(rows[0]["total"]) if rows else 0
    return [{k: v for k, v in r.items() if k != "total"} for r in rows], total


class CatalogService:
    def __init__(self, database: BaseDatabase) -> None:
        self._db = database

    def version(self) -> int:
        with self._db.anon_transaction() as conn:
            row = conn.execute("select version from public.catalog_meta").fetchone()
        return int(row["version"]) if row else 0

    def tree(self, include_subjects: bool = True) -> CatalogTreeOut:
        with self._db.anon_transaction() as conn:
            version = conn.execute("select version from public.catalog_meta").fetchone()
            cats = conn.execute(
                "select id, slug, name, description from public.subject_categories"
                " order by sort_order, name"
            ).fetchall()
            subs = conn.execute(
                "select s.slug, s.name, s.category_id from public.subjects s"
                " where s.is_active and s.status = 'published' order by s.sort_order, s.name"
            ).fetchall()
            levels = conn.execute(
                "select code::text as code, name from public.education_levels order by sort_order"
            ).fetchall()
            goals = conn.execute(
                "select slug, name from public.learning_goals order by sort_order, name"
            ).fetchall()
        by_cat: dict[Any, list[CatalogSubject]] = {}
        for s in subs:
            by_cat.setdefault(s["category_id"], []).append(
                CatalogSubject(slug=s["slug"], name=s["name"])
            )
        categories = []
        for c in cats:
            items = [
                x.model_copy(update={"category": c["slug"], "category_name": c["name"]})
                for x in by_cat.pop(c["id"], [])
            ]
            if items:
                categories.append(
                    CatalogCategory(
                        slug=c["slug"],
                        name=c["name"],
                        description=c["description"],
                        subject_count=len(items),
                        subjects=items if include_subjects else [],
                    )
                )
        # Disciplina sem categoria visível (categoria desativada ou ausente) continua escolhível.
        rest = [x for items in by_cat.values() for x in items]
        if rest:
            categories.append(
                CatalogCategory(
                    slug="outras",
                    name="Outras",
                    description=None,
                    subject_count=len(rest),
                    subjects=rest if include_subjects else [],
                )
            )
        return CatalogTreeOut(
            version=int(version["version"]) if version else 0,
            categories=categories,
            levels=[CatalogLevel(**r) for r in levels],
            goals=[CatalogGoal(**r) for r in goals],
        )

    def search_subjects(
        self, q: str, category: str | None, limit: int, offset: int
    ) -> CatalogSubjectPage:
        key = catalog_key(q)
        params = {
            "q": key,
            "k": like_pattern(q),
            "prefix": like_pattern(q)[1:],
            "category": category,
            "limit": limit,
            "offset": offset,
        }
        with self._db.anon_transaction() as conn:
            rows, total = _page(conn.execute(_SEARCH, params).fetchall())
        return CatalogSubjectPage(
            items=[CatalogSubject(**r) for r in rows], total=total, limit=limit, offset=offset
        )

    def specialties(
        self, subjects: list[str], general: bool, q: str, limit: int, offset: int
    ) -> CatalogSpecialtyPage:
        params = {
            "subjects": subjects,
            "general": general,
            "q": catalog_key(q),
            "k": like_pattern(q),
            "limit": limit,
            "offset": offset,
        }
        with self._db.anon_transaction() as conn:
            rows, total = _page(conn.execute(_SPECIALTIES, params).fetchall())
        return CatalogSpecialtyPage(
            items=[CatalogSpecialty(**r) for r in rows], total=total, limit=limit, offset=offset
        )

    # ------------------------------------------------------------------ sugestões

    def request_subject(self, user: AuthenticatedUser, data: SubjectRequestIn) -> SubjectRequestOut:
        with self._db.user_transaction(user) as conn:
            category_id = None
            if data.category:
                row = conn.execute(
                    "select id from public.subject_categories where slug = %s", (data.category,)
                ).fetchone()
                if row is None:
                    raise not_found("category_not_found", "Categoria não encontrada.")
                category_id = row["id"]
            try:
                with conn.transaction():
                    row = conn.execute(
                        "insert into public.subject_requests (name, category_id, note)"
                        " values (%s, %s, %s) returning id",
                        (data.name, category_id, data.note),
                    ).fetchone()
            except psycopg.errors.UniqueViolation as exc:
                raise ApiError(
                    409, "subject_request_duplicate", "Você já sugeriu esta disciplina."
                ) from exc
            except psycopg.errors.RaiseException as exc:
                msg = (getattr(exc.diag, "message_primary", None) or "").strip()
                if msg == "subject_already_exists":
                    raise ApiError(
                        409,
                        "subject_already_exists",
                        "Esta disciplina já existe no catálogo. Procure pelo nome ou sinônimo.",
                    ) from exc
                if msg == "subject_request_limit":
                    raise ApiError(
                        429,
                        "subject_request_limit",
                        "Você já tem 10 sugestões em análise. Aguarde a resposta da equipe.",
                    ) from exc
                raise
            assert row is not None  # noqa: S101 — INSERT ... RETURNING
            out = conn.execute(
                _REQUESTS.replace("where q.requested_by = %s", "where q.id = %s"), (row["id"],)
            ).fetchone()
        return SubjectRequestOut(**out)

    def my_requests(self, user: AuthenticatedUser) -> list[SubjectRequestOut]:
        with self._db.user_transaction(user) as conn:
            rows = conn.execute(_REQUESTS, (user.id,)).fetchall()
        return [SubjectRequestOut(**r) for r in rows]


def get_catalog_service(
    database: Annotated[BaseDatabase, Depends(get_database)],
) -> CatalogService:
    return CatalogService(database)
