"""How Florabase names itself to the online services it contacts (ADR 0024)."""

from florabase import __version__

PROJECT_URL = "https://florabase.eu"


def online_user_agent(purpose: str, contact: str | None = None) -> str:
    """Name the shared software and, only when the operator set one, their own contact.

    `contact` must be the validated `Settings.online_contact`; it is not escaped here.
    """
    details = f"+{PROJECT_URL}; {contact}" if contact else f"+{PROJECT_URL}"
    return f"Florabase/{__version__} {purpose} ({details})"
