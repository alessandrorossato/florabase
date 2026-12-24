import os

import pytest

os.environ.setdefault("FLORABASE_ENVIRONMENT", "test")
os.environ.setdefault("FLORABASE_DATABASE_URL", "postgresql+psycopg://test:test@db/test")


@pytest.fixture(autouse=True)
def _online_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    """Each test starts with no service on cooldown, and the queue never waits for one."""
    from florabase.enrichment_sources import online_client, service

    online_client.reset_host_limits()
    monkeypatch.setattr(service, "MAX_RATE_LIMIT_WAIT_SECONDS", -1.0)
