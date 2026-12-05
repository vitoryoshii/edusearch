"""Configuração da API, lida de variáveis de ambiente (prefixo ``API_``) ou de ``.env``.

Nenhum segredo tem valor padrão. Ver ``apps/api/.env.example``.
"""

from functools import lru_cache
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Algoritmos assimétricos aceitos. HS256 (segredo compartilhado legado) e "none" nunca são aceitos.
_ALLOWED_JWT_ALGORITHMS = frozenset({"ES256", "RS256", "EdDSA"})


def _split_csv(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="API_", extra="ignore")

    environment: str = "development"

    # CORS: origens EXATAS separadas por vírgula. Curinga não é aceito.
    cors_origins: str = "http://localhost:5173,http://localhost:5174,http://localhost:5190"

    # Supabase Auth. Ex.: https://pgltvnwdvatyihrozlvn.supabase.co
    supabase_url: str | None = None
    jwt_audience: str = "authenticated"
    jwt_algorithms: str = "ES256"
    jwt_leeway_seconds: int = Field(default=10, ge=0, le=60)
    # A documentação do Supabase pede para não guardar o JWKS por mais de 10 minutos.
    jwks_cache_seconds: int = Field(default=600, ge=30, le=600)
    jwks_min_refresh_seconds: int = Field(default=30, ge=1, le=300)
    jwks_timeout_seconds: float = Field(default=5.0, gt=0, le=30)

    # PostgreSQL. O papel de conexão precisa poder "SET ROLE authenticated"
    # (ver docs/database-design.md).
    database_url: SecretStr | None = None
    db_pool_min_size: int = Field(default=1, ge=0, le=20)
    db_pool_max_size: int = Field(default=5, ge=1, le=50)
    db_connect_timeout_seconds: float = Field(default=5.0, gt=0, le=60)
    db_statement_timeout_ms: int = Field(default=5000, ge=100, le=60000)

    # Hosts aceitos para avatar_url (sufixos). A foto do Google e o Storage do projeto.
    avatar_allowed_host_suffixes: str = "googleusercontent.com"

    enable_docs: bool = True

    # ------------------------------------------------------------------ agenda (Fase 3A)
    # off (padrão): rotas de agenda/aulas respondem 403 "scheduling_disabled".
    # testing: liberadas para toda conta autenticada; reservas são aulas de TESTE (sem cobrança)
    # ou checkout no ambiente de pagamentos configurado.
    # production (beta fechado): só contas da allowlist de admissão (private.signup_allowlist,
    # conferida pela API mesmo com o hook de cadastro desligado); reserva SÓ pelo checkout (aula
    # de teste gratuita é recusada); exige versões vigentes dos documentos da contratação.
    # Nunca é ligado automaticamente: só por esta variável, numa decisão de operação.
    scheduling_stage: str = "off"
    # Interruptor de emergência: true pausa NOVAS reservas (aula de teste e checkout) sem desligar
    # a agenda. Consultas, cancelamentos, reagendamentos e Google seguem funcionando.
    scheduling_bookings_paused: bool = False

    # Google Agenda/Meet: o MESMO cliente OAuth (Web) do login, com fluxo SEPARADO (código + PKCE)
    # e escopo mínimo. O segredo só existe no servidor.
    google_oauth_client_id: str | None = None
    google_oauth_client_secret: SecretStr | None = None
    # URI de retorno EXATA cadastrada no Google Cloud (página do app que repassa o código à API).
    google_oauth_redirect_uri: str | None = None
    # Chave AES-256 (32 bytes em base64url) que cifra o refresh token. Fora do banco e do Git.
    token_encryption_key: SecretStr | None = None
    token_encryption_key_version: int = Field(default=1, ge=1, le=32767)
    google_timeout_seconds: float = Field(default=10.0, gt=0, le=30)

    # ------------------------------------------------------------------ pagamentos (Fase 5)
    # off (padrão) | sandbox (chave abc_dev_, sem dinheiro real) |
    # production (chave abc_prod_ + aprovação operacional).
    payments_stage: str = "off"
    abacatepay_api_key: SecretStr | None = None
    # Segredo do webhook (32+ caracteres) cadastrado ao criar o webhook na AbacatePay.
    abacatepay_webhook_secret: SecretStr | None = None
    # Chave PÚBLICA HMAC da AbacatePay (constante da documentação de segurança dos webhooks).
    # Copie exatamente de docs.abacatepay.com/pages/notificacoes/seguranca. Sem ela, todo webhook
    # é recusado.
    abacatepay_webhook_public_key: SecretStr | None = None
    # Split Pix com subcontas: só depois que o suporte da AbacatePay habilitar na conta.
    abacatepay_split_enabled: bool = False
    # Saques são irreversíveis e ficam desligados até homologação financeira explícita.
    subaccount_withdrawals_enabled: bool = False
    # Notificações transacionais ficam desligadas até domínio, DNS e operação serem homologados.
    notifications_stage: str = "off"
    resend_api_key: SecretStr | None = None
    resend_from: str | None = None
    resend_timeout_seconds: float = Field(default=10.0, gt=0, le=30)
    notifications_dispatch_secret: SecretStr | None = None
    notifications_batch_size: int = Field(default=10, ge=1, le=100)
    # Trust Engine do credenciamento: sem segredo, o endpoint interno recusa toda chamada.
    trust_dispatch_secret: SecretStr | None = None
    trust_batch_size: int = Field(default=10, ge=1, le=25)
    # Proteção de Aula: varredura agendada (Cron → API) das transições por tempo. Segredo
    # PRÓPRIO, distinto do Trust Engine e das notificações.
    lesson_protection_sweep_secret: SecretStr | None = None
    lesson_protection_sweep_batch: int = Field(default=100, ge=1, le=500)
    # Orçamento por chamada do dispatcher: abaixo do maxDuration da função (Vercel Hobby = 10 s).
    trust_dispatch_budget_seconds: float = Field(default=8.0, ge=1, le=55)
    # Fontes externas de verificação. Somente "none" está implementado: sem integração homologada,
    # identidade e formação ficam pendentes (nunca aprovadas por declaração).
    trust_identity_provider: Literal["none"] = "none"
    trust_academic_registry: Literal["none"] = "none"
    # Versão vigente dos termos profissionais; deve coincidir com o frontend.
    teacher_terms_version: str = Field(
        default="teacher-terms-2026-11", pattern=r"^[a-z0-9][a-z0-9._-]{0,79}$"
    )
    # Chave PUBLICÁVEL do Supabase (não é segredo): usada com o token do titular para baixar o
    # próprio documento e inspecionar o conteúdo. Sem ela, documentos ficam com inspeção pendente.
    supabase_publishable_key: str | None = None
    document_inspection_timeout_seconds: float = Field(default=10.0, gt=0, le=30)
    # Autorização operacional EXPLÍCITA para cobrar de verdade.
    payments_production_approved: bool = False
    payments_hold_seconds: int = Field(default=900, ge=300, le=3600)
    abacatepay_timeout_seconds: float = Field(default=10.0, gt=0, le=30)

    @field_validator("payments_stage")
    @classmethod
    def _validate_payments_stage(cls, value: str) -> str:
        if value not in {"off", "sandbox", "production"}:
            raise ValueError("API_PAYMENTS_STAGE aceita apenas off, sandbox ou production")
        return value

    @field_validator("notifications_stage")
    @classmethod
    def _validate_notifications_stage(cls, value: str) -> str:
        if value not in {"off", "sandbox", "production"}:
            raise ValueError("API_NOTIFICATIONS_STAGE aceita apenas off, sandbox ou production")
        return value

    @model_validator(mode="after")
    def _payments_guardrails(self) -> "Settings":
        """Impede subir com chave do ambiente errado (falha na inicialização, não na cobrança)."""
        key = self.abacatepay_api_key.get_secret_value() if self.abacatepay_api_key else ""
        if key.startswith("abc_prod_") and self.payments_stage != "production":
            raise ValueError(
                "chave de PRODUÇÃO da AbacatePay só é aceita com API_PAYMENTS_STAGE=production"
            )
        if self.payments_stage == "sandbox" and key and not key.startswith("abc_dev_"):
            raise ValueError("API_PAYMENTS_STAGE=sandbox exige chave de desenvolvimento (abc_dev_)")
        if self.payments_stage == "production":
            if not key.startswith("abc_prod_"):
                raise ValueError(
                    "API_PAYMENTS_STAGE=production exige chave de produção (abc_prod_)"
                )
            if not self.payments_production_approved:
                raise ValueError(
                    "produção exige API_PAYMENTS_PRODUCTION_APPROVED=true (autorização operacional)"
                )
            if not self.abacatepay_split_enabled:
                raise ValueError(
                    "produção exige API_ABACATEPAY_SPLIT_ENABLED=true "
                    "(Pix real sem split é bloqueado)"
                )
        secret = self.abacatepay_webhook_secret
        if secret is not None and len(secret.get_secret_value()) < 32:
            raise ValueError("API_ABACATEPAY_WEBHOOK_SECRET precisa ter ao menos 32 caracteres")
        trust_secret = self.trust_dispatch_secret
        if trust_secret is not None and len(trust_secret.get_secret_value()) < 32:
            raise ValueError("API_TRUST_DISPATCH_SECRET precisa ter ao menos 32 caracteres")
        sweep_secret = self.lesson_protection_sweep_secret
        if sweep_secret is not None and len(sweep_secret.get_secret_value()) < 32:
            raise ValueError(
                "API_LESSON_PROTECTION_SWEEP_SECRET precisa ter ao menos 32 caracteres"
            )
        if (
            sweep_secret is not None
            and self.trust_dispatch_secret is not None
            and sweep_secret.get_secret_value() == self.trust_dispatch_secret.get_secret_value()
        ):
            raise ValueError(
                "API_LESSON_PROTECTION_SWEEP_SECRET deve ser diferente do segredo do Trust Engine"
            )
        return self

    @property
    def notifications_configured(self) -> bool:
        """Somente metadado de readiness; envio continua desligado até existir outbox homologada."""
        return bool(self.notifications_stage != "off" and self.resend_api_key and self.resend_from)

    @property
    def payments_configured(self) -> bool:
        return bool(
            self.payments_stage != "off"
            and self.abacatepay_api_key
            and self.abacatepay_webhook_secret
            and self.abacatepay_webhook_public_key
        )

    @field_validator("scheduling_stage")
    @classmethod
    def _validate_stage(cls, value: str) -> str:
        if value not in {"off", "testing", "production"}:
            raise ValueError("API_SCHEDULING_STAGE aceita apenas off, testing ou production")
        return value

    @field_validator("google_oauth_redirect_uri")
    @classmethod
    def _validate_redirect(cls, value: str | None) -> str | None:
        if value is None or value.strip() == "":
            return None
        parts = urlsplit(value.strip())
        local = parts.hostname in {"localhost", "127.0.0.1"}
        if parts.scheme != "https" and not (local and parts.scheme == "http"):
            raise ValueError("API_GOOGLE_OAUTH_REDIRECT_URI deve usar https")
        if not parts.netloc or parts.query or parts.fragment:
            raise ValueError("API_GOOGLE_OAUTH_REDIRECT_URI deve ser uma URL exata, sem query")
        return value.strip()

    @property
    def calendar_configured(self) -> bool:
        return bool(
            self.google_oauth_client_id
            and self.google_oauth_client_secret
            and self.google_oauth_redirect_uri
            and self.token_encryption_key
        )

    @field_validator("cors_origins")
    @classmethod
    def _validate_origins(cls, value: str) -> str:
        for origin in _split_csv(value):
            parts = urlsplit(origin)
            if origin == "*" or "*" in origin:
                raise ValueError("API_CORS_ORIGINS não aceita curinga; liste as origens exatas")
            bad_scheme = parts.scheme not in {"http", "https"}
            if bad_scheme or not parts.netloc or parts.path not in {"", "/"}:
                raise ValueError(f"origem inválida em API_CORS_ORIGINS: {origin!r}")
            if parts.scheme == "http" and parts.hostname not in {"localhost", "127.0.0.1"}:
                raise ValueError(f"origem sem HTTPS só é aceita para localhost: {origin!r}")
        return value

    @field_validator("supabase_url")
    @classmethod
    def _validate_supabase_url(cls, value: str | None) -> str | None:
        if value is None or value.strip() == "":
            return None
        value = value.strip().rstrip("/")
        parts = urlsplit(value)
        local = parts.hostname in {"localhost", "127.0.0.1"}
        if parts.scheme != "https" and not (local and parts.scheme == "http"):
            raise ValueError("API_SUPABASE_URL deve usar https")
        if parts.path or parts.query:
            raise ValueError("API_SUPABASE_URL deve ser só a origem do projeto (sem caminho)")
        return value

    @field_validator("jwt_algorithms")
    @classmethod
    def _validate_algorithms(cls, value: str) -> str:
        algs = _split_csv(value)
        if not algs or any(a not in _ALLOWED_JWT_ALGORITHMS for a in algs):
            raise ValueError(f"API_JWT_ALGORITHMS aceita apenas {sorted(_ALLOWED_JWT_ALGORITHMS)}")
        return value

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.rstrip("/") for o in _split_csv(self.cors_origins)]

    @property
    def jwt_algorithm_list(self) -> list[str]:
        return _split_csv(self.jwt_algorithms)

    @property
    def jwt_issuer(self) -> str | None:
        return f"{self.supabase_url}/auth/v1" if self.supabase_url else None

    @property
    def jwks_url(self) -> str | None:
        return f"{self.supabase_url}/auth/v1/.well-known/jwks.json" if self.supabase_url else None

    @property
    def avatar_host_suffix_list(self) -> list[str]:
        suffixes = [s.lower().lstrip(".") for s in _split_csv(self.avatar_allowed_host_suffixes)]
        if self.supabase_url:
            host = urlsplit(self.supabase_url).hostname
            if host:
                suffixes.append(host.lower())
        return suffixes


@lru_cache
def get_settings() -> Settings:
    return Settings()
