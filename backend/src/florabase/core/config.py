import re
from enum import StrEnum
from functools import lru_cache
from pathlib import Path
from typing import Self
from urllib.parse import urlsplit

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError

ONLINE_CONTACT_MAX_LENGTH = 200
# The contact is copied into an HTTP header comment: only characters that cannot end the header
# or the comment are allowed. Matched with fullmatch, so a trailing newline never passes.
_CONTACT_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
_CONTACT_URL = re.compile(r"https://[A-Za-z0-9._~:/?#@!$&'*+,=%-]+")


class Environment(StrEnum):
    DEVELOPMENT = "development"
    TEST = "test"
    PRODUCTION = "production"


class LogFormat(StrEnum):
    TEXT = "text"
    JSON = "json"


class CookieMode(StrEnum):
    SECURE = "secure"
    LOOPBACK_DEVELOPMENT = "loopback-development"


class ReferencesSetupMode(StrEnum):
    OFF = "off"
    AUTO = "auto"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="FLORABASE_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    environment: Environment = Environment.PRODUCTION
    database_url: str = Field(min_length=1)
    database_disposable: bool = False
    cors_origins: list[str] = Field(default_factory=list)
    canonical_origin: str | None = None
    cookie_mode: CookieMode = CookieMode.SECURE
    session_idle_seconds: int = Field(default=86_400, ge=900, le=86_400)
    session_absolute_seconds: int = Field(default=2_592_000, ge=86_400, le=2_592_000)
    session_touch_interval_seconds: int = Field(default=300, ge=60, le=3_600)
    device_session_idle_seconds: int = Field(default=2_592_000, ge=86_400, le=15_552_000)
    device_session_absolute_seconds: int = Field(default=15_552_000, ge=86_400, le=31_536_000)
    device_session_max_active: int = Field(default=20, ge=1, le=100)
    min_client_version: str = Field(default="0.1.0-beta.8", min_length=1, max_length=64)
    map_online_enabled: bool = False
    map_satellite_enabled: bool = True
    map_tile_url: str | None = None
    map_attribution: str | None = None
    login_failure_threshold: int = Field(default=5, ge=3, le=10)
    login_backoff_base_seconds: int = Field(default=5, ge=1, le=60)
    login_backoff_max_seconds: int = Field(default=900, ge=60, le=3_600)
    login_throttle_retention_seconds: int = Field(default=86_400, ge=3_600, le=604_800)
    log_level: str = "INFO"
    log_format: LogFormat = LogFormat.JSON
    botanical_cache_ttl_seconds: int = Field(default=86_400, ge=300, le=2_592_000)
    botanical_provider_connect_timeout_seconds: float = Field(default=3.0, ge=0.1, le=30)
    botanical_provider_read_timeout_seconds: float = Field(default=8.0, ge=0.1, le=60)
    online_contact: str | None = None
    attachment_storage_root: Path = Path("/var/lib/florabase/attachments")
    references_setup: ReferencesSetupMode = ReferencesSetupMode.OFF
    references_state_dir: Path = Path("/var/lib/florabase/data/state/reference")
    wcvp_snapshot_path: Path | None = None
    wcvp_v16_snapshot_path: Path | None = None
    wcvp_v16_require_seal: bool = False
    wfo_snapshot_path: Path | None = None
    attachment_max_bytes: int = Field(default=25 * 1024 * 1024, ge=1, le=25 * 1024 * 1024)
    demo_readonly: bool = False

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: str) -> str:
        try:
            make_url(value)
        except ArgumentError, ValueError:
            raise ValueError("Database URL is not a valid SQLAlchemy URL") from None
        return value

    @field_validator("map_tile_url")
    @classmethod
    def validate_map_tile_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        if not trimmed:
            return None
        if any(ch.isspace() for ch in trimmed):
            raise ValueError("Map tile URL must not contain whitespace")
        parsed = urlsplit(trimmed)
        if (
            parsed.scheme != "https"
            or not parsed.netloc
            or parsed.username is not None
            or parsed.password is not None
        ):
            raise ValueError("Map tile URL must be a valid https:// URL without credentials")
        if "{z}/{x}/{y}" not in parsed.path:
            raise ValueError("Map tile URL must include a {z}/{x}/{y} path template")
        return trimmed

    @field_validator("map_attribution")
    @classmethod
    def validate_map_attribution(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        if not trimmed:
            return None
        if len(trimmed) > 500:
            raise ValueError("Map attribution must be 500 characters or fewer")
        return trimmed

    @field_validator("online_contact")
    @classmethod
    def validate_online_contact(cls, value: str | None) -> str | None:
        trimmed = (value or "").strip()
        if not trimmed:
            return None
        if len(trimmed) <= ONLINE_CONTACT_MAX_LENGTH:
            if _CONTACT_EMAIL.fullmatch(trimmed):
                return trimmed
            if _CONTACT_URL.fullmatch(trimmed):
                parsed = urlsplit(trimmed)
                if parsed.hostname and parsed.username is None and parsed.password is None:
                    return trimmed
        raise ValueError(
            "Online contact must be an email address or an https:// URL without credentials, "
            f"parentheses or semicolons, {ONLINE_CONTACT_MAX_LENGTH} characters or fewer"
        )

    @model_validator(mode="after")
    def validate_secure_production_settings(self) -> Self:
        if not self.attachment_storage_root.is_absolute():
            raise ValueError("Attachment storage root must be an absolute path")
        normalized_root = Path(*self.attachment_storage_root.parts)
        if normalized_root == Path(normalized_root.anchor):
            raise ValueError("Attachment storage root must not be a filesystem root")
        if ".." in self.attachment_storage_root.parts:
            raise ValueError("Attachment storage root must not contain parent traversal")
        self.attachment_storage_root = normalized_root

        if not self.references_state_dir.is_absolute():
            raise ValueError("References state directory must be an absolute path")
        normalized_ref_dir = Path(*self.references_state_dir.parts)
        if normalized_ref_dir == Path(normalized_ref_dir.anchor):
            raise ValueError("References state directory must not be a filesystem root")
        if ".." in self.references_state_dir.parts:
            raise ValueError("References state directory must not contain parent traversal")
        self.references_state_dir = normalized_ref_dir

        if self.session_absolute_seconds <= self.session_idle_seconds:
            raise ValueError("Absolute session lifetime must exceed idle session lifetime")
        if self.device_session_absolute_seconds <= self.device_session_idle_seconds:
            raise ValueError(
                "Absolute device session lifetime must exceed idle device session lifetime"
            )

        if self.canonical_origin is not None:
            parsed = urlsplit(self.canonical_origin)
            if (
                not parsed.scheme
                or not parsed.netloc
                or parsed.username is not None
                or parsed.password is not None
                or parsed.path not in {"", "/"}
                or parsed.query
                or parsed.fragment
            ):
                raise ValueError("Canonical origin must contain only a scheme and authority")
            self.canonical_origin = f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"

        if self.environment is Environment.PRODUCTION:
            if "*" in self.cors_origins:
                raise ValueError("Wildcard CORS origins are forbidden in production")
            if self.canonical_origin is None:
                raise ValueError("Canonical public origin is required in production")
            if not self.canonical_origin.startswith("https://"):
                raise ValueError("Canonical public origin must use HTTPS in production")
            if self.cookie_mode is not CookieMode.SECURE:
                raise ValueError("Production requires secure session cookies")
            if self.cors_origins:
                raise ValueError(
                    "Production authentication requires same-origin CORS configuration"
                )
        elif self.cookie_mode is CookieMode.LOOPBACK_DEVELOPMENT:
            if self.environment is not Environment.DEVELOPMENT:
                raise ValueError("Development cookie mode is only permitted in development")
            if self.canonical_origin is None:
                raise ValueError("Development cookie mode requires a canonical origin")
            parsed = urlsplit(self.canonical_origin)
            if parsed.scheme != "http" or parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
                raise ValueError("Development cookie mode requires an HTTP loopback origin")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings.model_validate({})
