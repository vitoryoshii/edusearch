"""URL assinada de curta duração para o revisor examinar um documento de credenciamento.

A API não possui chave de serviço do Storage: a URL é pedida com o JWT do PRÓPRIO revisor e a
policy ``teacher_verification_storage_select_reviewer`` só a autoriza quando o banco registrou
uma concessão auditada (``private.admin_trust_document_access``) e o revisor mantém a permissão
``teachers.verify``. O arquivo nunca passa pela API nem é enviado a terceiros.
"""

from urllib.parse import quote

import httpx

from app.trust.inspection import BUCKET

SIGNED_URL_TTL_SECONDS = 60


class SignedUrlUnavailableError(Exception):
    """Storage indisponível ou resposta inesperada."""


class SignedUrlDeniedError(Exception):
    """A policy do Storage negou o acesso (sem concessão válida ou permissão)."""


class StorageDocumentSigner:
    def __init__(
        self,
        supabase_url: str,
        publishable_key: str,
        *,
        timeout: float = 10.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._base = supabase_url.rstrip("/")
        self._key = publishable_key
        self._timeout = timeout
        self._transport = transport

    def sign(self, storage_path: str, reviewer_token: str) -> str:
        url = f"{self._base}/storage/v1/object/sign/{BUCKET}/{quote(storage_path)}"
        headers = {"Authorization": f"Bearer {reviewer_token}", "apikey": self._key}
        try:
            with httpx.Client(
                timeout=self._timeout, transport=self._transport, follow_redirects=False
            ) as client:
                response = client.post(
                    url, headers=headers, json={"expiresIn": SIGNED_URL_TTL_SECONDS}
                )
        except httpx.HTTPError as exc:
            raise SignedUrlUnavailableError(exc.__class__.__name__) from exc
        if response.status_code in {400, 401, 403, 404}:
            raise SignedUrlDeniedError
        if response.status_code != 200:
            raise SignedUrlUnavailableError(f"http_{response.status_code}")
        try:
            signed = response.json().get("signedURL") or response.json().get("signedUrl")
        except ValueError as exc:
            raise SignedUrlUnavailableError("invalid_json") from exc
        if not isinstance(signed, str) or not signed:
            raise SignedUrlUnavailableError("missing_signed_url")
        # O Storage devolve caminho relativo ("/object/sign/..."); só aceitamos o próprio host.
        if signed.startswith("http://") or signed.startswith("https://"):
            if not signed.startswith(self._base + "/"):
                raise SignedUrlUnavailableError("unexpected_host")
            return signed
        return f"{self._base}/storage/v1{signed if signed.startswith('/') else '/' + signed}"
