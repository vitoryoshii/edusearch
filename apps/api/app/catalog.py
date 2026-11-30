"""Catálogo acadêmico: normalização de busca e slugs (puro, sem banco).

Espelha ``private.catalog_key`` / ``private.catalog_slug`` (unaccent + minúsculas + espaços
simples) para o português: as colunas ``search_key``/``alias_key`` são gravadas pelo banco, e a
API normaliza o termo da busca do mesmo jeito para comparar sem acentos.
"""

import re
import unicodedata

_SPACES = re.compile(r"\s+")
_NON_SLUG = re.compile(r"[^a-z0-9]+")


def catalog_key(text: str | None) -> str:
    """Sem acentos, minúsculas e espaços simples: "Matemática  Básica" → "matematica basica"."""
    decomposed = unicodedata.normalize("NFKD", (text or "").strip())
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))
    return _SPACES.sub(" ", plain.lower())


def catalog_slug(text: str) -> str:
    return _NON_SLUG.sub("-", catalog_key(text)).strip("-")[:60]


def like_pattern(term: str) -> str:
    """Padrão LIKE seguro para a chave normalizada (escapa % _ \\)."""
    key = catalog_key(term)
    escaped = key.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"
