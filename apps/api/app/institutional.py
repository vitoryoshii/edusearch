"""Identificação institucional e canais oficiais (espelho de packages/ui/src/institutional.json).

A fonte única é o JSON compartilhado com o website, o PWA e o Admin. A API é implantada sozinha
(apps/api), por isso mantém esta cópia; ``tests/test_institutional.py`` falha se divergirem.

Marca e nome empresarial cadastral são campos separados. Dados não fornecidos ficam ``None``
(nome empresarial cadastral e logradouro): nunca preencher com dados presumidos.
"""

from typing import Final

PRODUCT: Final = "EduSearch"
BRAND: Final = "VyteTech Solutions"
REGISTERED_NAME: Final[str | None] = None
CNPJ: Final = "68.154.130/0001-12"
LEGAL_FORM: Final = "MEI"
LOCATION: Final = "São Paulo – SP, Brasil"
ADDRESS: Final[str | None] = None
WEBSITE_URL: Final = "https://edusearch.com.br"
APP_URL: Final = "https://app.edusearch.com.br"
SIGNATURE: Final = "EduSearch — uma solução VyteTech Solutions."
COPYRIGHT: Final = "© 2026 EduSearch. Todos os direitos reservados."
DOCUMENT_VERSION: Final = "1.0"

CHANNELS: Final[dict[str, str]] = {
    "contact": "contato@edusearch.com.br",
    "support": "suporte@edusearch.com.br",
    "finance": "financeiro@edusearch.com.br",
    "privacy": "privacidade@edusearch.com.br",
    "legal": "juridico@edusearch.com.br",
    "commercial": "comercial@edusearch.com.br",
    "security": "seguranca@edusearch.com.br",
}

# Reply-To de cada template transacional. O Reply-To é configurado NO TEMPLATE publicado no
# Resend; a API não envia ``reply_to`` (nem ``subject``) e, portanto, não o sobrescreve. Este
# mapa documenta o esperado e é conferido nos testes contra TEMPLATE_VARIABLES.
FINANCIAL_TEMPLATES: Final = frozenset(
    {
        "edusearch-reserva-aguardando-pagamento-v1",
        "edusearch-pagamento-aguardando-confirmacao-v1",
        "edusearch-pagamento-confirmado-v1",
        "edusearch-cancelamento-v1",
    }
)
SECURITY_TEMPLATES: Final = frozenset({"edusearch-seguranca-acesso-v1"})


def expected_reply_to(template_alias: str) -> str:
    """Canal de resposta esperado do template (suporte, financeiro ou segurança)."""
    if template_alias in FINANCIAL_TEMPLATES:
        return CHANNELS["finance"]
    if template_alias in SECURITY_TEMPLATES:
        return CHANNELS["security"]
    return CHANNELS["support"]


def signature_line() -> str:
    """Assinatura institucional: "EduSearch — uma solução VyteTech Solutions. CNPJ: …"."""
    return f"{SIGNATURE} CNPJ: {CNPJ}."
