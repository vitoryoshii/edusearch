"""Documentos jurídicos: catálogo e regra de pendência de aceite (puro, testável sem banco)."""

from collections.abc import Iterable, Mapping
from typing import Any, Final, Literal

LegalDocument = Literal[
    "termos-de-uso",
    "politica-de-privacidade",
    "politica-de-cookies",
    "termos-do-professor",
    "cancelamento-reembolso",
    "protecao-de-aula",
    "diretrizes-da-comunidade",
]
AcceptanceContext = Literal[
    "signup",
    "student_onboarding",
    "teacher_onboarding",
    "credentialing",
    "booking",
    "reacceptance",
    "account",
]

TITLES: Final[dict[str, str]] = {
    "termos-de-uso": "Termos de Uso",
    "politica-de-privacidade": "Política de Privacidade",
    "politica-de-cookies": "Política de Cookies",
    "termos-do-professor": "Termos do Professor",
    "cancelamento-reembolso": "Política de Cancelamento e Reembolso",
    "protecao-de-aula": "Política de Proteção de Aula",
    "diretrizes-da-comunidade": "Diretrizes da Comunidade",
}
SITE_URL: Final = "https://edusearch.com.br"


def document_url(document: str) -> str:
    return f"{SITE_URL}/{document}"


def applies_to(audience: str, roles: Iterable[str]) -> bool:
    return audience == "all" or audience in set(roles)


def pending_versions(
    current: Iterable[Mapping[str, Any]],
    accepted: Iterable[Mapping[str, Any]],
    roles: Iterable[str],
) -> list[Mapping[str, Any]]:
    """Versões vigentes que a pessoa ainda precisa aceitar (ou declarar ciência).

    * Documento informativo nunca fica pendente.
    * Sem nenhum aceite do documento: pendente.
    * Já aceitou uma versão anterior: só fica pendente se a versão vigente exigir reaceite.
    * Já aceitou a versão vigente: não fica pendente.
    """
    roles = list(roles)
    by_doc: dict[str, set[str]] = {}
    for a in accepted:
        by_doc.setdefault(a["document"], set()).add(str(a["document_version_id"]))
    out = []
    for v in current:
        if v["acceptance_kind"] == "informative" or not applies_to(v["audience"], roles):
            continue
        seen = by_doc.get(v["document"], set())
        if str(v["id"]) in seen:
            continue
        if not seen or v["requires_reacceptance"]:
            out.append(v)
    return out
