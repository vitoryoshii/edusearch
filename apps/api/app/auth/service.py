"""Credenciais máquina-a-máquina (Cron → API) dos endpoints internos."""

import hmac

from pydantic import SecretStr


def service_secret_matches(provided: str | None, expected: SecretStr | None) -> bool:
    """Compara o segredo do cabeçalho em tempo constante.

    Sem segredo configurado, recusa sempre. A comparação é feita em bytes: com ``str``,
    ``hmac.compare_digest`` lança ``TypeError`` para caracteres não ASCII (cabeçalhos HTTP chegam
    decodificados em latin-1), o que transformava uma credencial inválida em erro 500.
    """
    if expected is None:
        return False
    return hmac.compare_digest(
        (provided or "").encode("utf-8"), expected.get_secret_value().encode("utf-8")
    )
