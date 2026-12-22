import pytest
from pydantic import ValidationError

from florabase import __version__
from florabase.core.config import CookieMode, Environment, Settings
from florabase.core.outbound import online_user_agent


def _settings(contact: str | None) -> Settings:
    return Settings(
        _env_file=None,
        environment=Environment.TEST,
        database_url="postgresql+psycopg://unused",
        cookie_mode=CookieMode.SECURE,
        online_contact=contact,
    )


def test_user_agent_names_the_project_site_and_no_personal_account() -> None:
    assert online_user_agent("enrichment") == (
        f"Florabase/{__version__} enrichment (+https://florabase.eu)"
    )


def test_user_agent_adds_the_configured_contact() -> None:
    assert online_user_agent("enrichment", "garden@example.org") == (
        f"Florabase/{__version__} enrichment (+https://florabase.eu; garden@example.org)"
    )


def test_contact_is_unset_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("FLORABASE_ONLINE_CONTACT", raising=False)
    settings = Settings(
        _env_file=None,
        environment=Environment.TEST,
        database_url="postgresql+psycopg://unused",
        cookie_mode=CookieMode.SECURE,
    )
    assert settings.online_contact is None


def test_contact_is_read_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FLORABASE_ONLINE_CONTACT", "garden@example.org")
    settings = Settings(
        _env_file=None,
        environment=Environment.TEST,
        database_url="postgresql+psycopg://unused",
        cookie_mode=CookieMode.SECURE,
    )
    assert settings.online_contact == "garden@example.org"


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("", None),
        ("   ", None),
        ("  garden@example.org ", "garden@example.org"),
        ("first.last+flora@mail.example.org", "first.last+flora@mail.example.org"),
        ("https://garden.example.org/about?lang=en", "https://garden.example.org/about?lang=en"),
        ("https://e.org/" + "a" * 186, "https://e.org/" + "a" * 186),
    ],
)
def test_contact_accepts_an_email_or_https_address(value: str, expected: str | None) -> None:
    assert _settings(value).online_contact == expected


@pytest.mark.parametrize(
    "value",
    [
        "garden@example.org\r\nX-Injected: yes",
        "https://garden.example.org/\nX-Injected: yes",
        "https://garden.example.org/a\tb",
        "garden@example.org) other/1.0 (",
        "https://garden.example.org/(a)",
        "https://garden.example.org/a;b",
        "https://garden.example.org/caffè",
        "https://user:secret@garden.example.org/",
        "https:///missing-host",
        "https://[broken",
        "http://garden.example.org/",
        "garden@localhost",
        "just a name",
        "https://e.org/" + "a" * 187,
    ],
)
def test_contact_rejects_unsafe_or_unusable_values(value: str) -> None:
    with pytest.raises(ValidationError, match="Online contact must be"):
        _settings(value)
