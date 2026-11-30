"""Dados institucionais: paridade com a fonte única e Reply-To preservado nos e-mails."""

import json
import re
from pathlib import Path

import httpx

from app import institutional as inst
from app.notifications import TEMPLATE_VARIABLES, ResendClient

SHARED = Path(__file__).resolve().parents[3] / "packages" / "ui" / "src" / "institutional.json"


def test_backend_mirrors_the_shared_institutional_config() -> None:
    data = json.loads(SHARED.read_text(encoding="utf-8"))
    assert data["product"] == inst.PRODUCT
    assert data["brand"] == inst.BRAND
    assert data["registeredName"] == inst.REGISTERED_NAME
    assert data["cnpj"] == inst.CNPJ
    assert data["legalForm"] == inst.LEGAL_FORM
    assert data["location"] == inst.LOCATION == "São Paulo – SP, Brasil"
    assert data["copyright"] == inst.COPYRIGHT
    assert data["documentVersion"] == inst.DOCUMENT_VERSION == "1.0"
    assert data["address"] == inst.ADDRESS
    assert data["websiteUrl"] == inst.WEBSITE_URL
    assert data["appUrl"] == inst.APP_URL
    assert data["signature"] == inst.SIGNATURE
    assert {k: v["email"] for k, v in data["channels"].items()} == inst.CHANNELS


def test_no_invented_registry_data_and_no_ltda() -> None:
    # Nome empresarial cadastral e logradouro não foram fornecidos: continuam nulos.
    assert inst.REGISTERED_NAME is None and inst.ADDRESS is None
    text = SHARED.read_text(encoding="utf-8")
    assert "LTDA" not in text.upper()
    assert inst.signature_line() == (
        "EduSearch — uma solução VyteTech Solutions. CNPJ: 68.154.130/0001-12."
    )


def test_cnpj_check_digits_are_valid() -> None:
    digits = [int(c) for c in re.sub(r"\D", "", inst.CNPJ)]
    assert len(digits) == 14

    def dv(base: list[int]) -> int:
        weights = list(range(len(base) - 7, 1, -1)) + list(range(9, 1, -1))
        rest = sum(d * w for d, w in zip(base, weights, strict=True)) % 11
        return 0 if rest < 2 else 11 - rest

    assert dv(digits[:12]) == digits[12]
    assert dv(digits[:13]) == digits[13]


def test_all_channels_are_official_edusearch_addresses() -> None:
    assert set(inst.CHANNELS) == {
        "contact",
        "support",
        "finance",
        "privacy",
        "legal",
        "commercial",
        "security",
    }
    for email in inst.CHANNELS.values():
        assert re.fullmatch(r"[a-z]+@edusearch\.com\.br", email)


def test_every_template_has_an_expected_reply_channel() -> None:
    allowed = {inst.CHANNELS["support"], inst.CHANNELS["finance"], inst.CHANNELS["security"]}
    assert len(TEMPLATE_VARIABLES) == 17
    assert inst.FINANCIAL_TEMPLATES <= set(TEMPLATE_VARIABLES)
    assert inst.SECURITY_TEMPLATES <= set(TEMPLATE_VARIABLES)
    for alias in TEMPLATE_VARIABLES:
        assert inst.expected_reply_to(alias) in allowed
    assert inst.expected_reply_to("edusearch-pagamento-confirmado-v1") == (
        "financeiro@edusearch.com.br"
    )
    assert inst.expected_reply_to("edusearch-seguranca-acesso-v1") == "seguranca@edusearch.com.br"
    assert inst.expected_reply_to("edusearch-aula-confirmada-v1") == "suporte@edusearch.com.br"


def test_api_never_overrides_the_template_reply_to_or_subject() -> None:
    """O Reply-To vem do template publicado no Resend: o payload só leva from, to e template."""
    payloads = []

    def handler(request: httpx.Request) -> httpx.Response:
        payloads.append(json.loads(request.content))
        return httpx.Response(200, json={"id": "email_1"})

    client = ResendClient("re_test", "EduSearch <notificacoes@mail.edusearch.com.br>")
    client._http = httpx.Client(  # noqa: SLF001
        base_url="https://api.resend.com", transport=httpx.MockTransport(handler)
    )
    for alias, variables in TEMPLATE_VARIABLES.items():
        client.send_template(
            recipient="pessoa@example.com",
            template_alias=alias,
            variables=dict.fromkeys(variables, "x"),
            idempotency_key=f"teste/{alias}",
        )
    assert len(payloads) == 17
    for payload in payloads:
        assert set(payload) == {"from", "to", "template"}
        assert set(payload["template"]) == {"id", "variables"}
        assert "reply_to" not in json.dumps(payload).lower()
        assert "replyto" not in json.dumps(payload).lower()
