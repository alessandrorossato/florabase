"""FIELD-CAPTURE-001 PostgreSQL integration tests."""

from __future__ import annotations

import os
import struct
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock
from uuid import UUID, uuid7

import pytest
from alembic.config import Config
from PIL import Image
from sqlalchemy import Connection, create_engine, delete, func, inspect, select
from sqlalchemy.orm import Session
from test_taxonomy import META, SPECIES, data

from alembic import command
from florabase.acquisitions.model import Acquisition
from florabase.application_settings.model import ApplicationSettings
from florabase.attachments.api import get_attachment_storage
from florabase.attachments.model import Attachment
from florabase.attachments.storage import AttachmentStorage
from florabase.auth.dependencies import AuthenticatedActor
from florabase.auth.model import User
from florabase.auth.security import password_hasher
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.collection_photos.model import (
    CollectionPrimaryPhoto,
    MediaAsset,
)
from florabase.collection_photos.service import render_identity_cover_thumbnail
from florabase.cuttings.model import VegetativeLot
from florabase.field_captures.model import FieldCaptureDraft, FieldCaptureIdempotency
from florabase.field_captures.schemas import FieldCaptureRequest
from florabase.field_captures.service import create_field_capture
from florabase.identifications.model import Identification
from florabase.main import app
from florabase.plants.model import Plant, PlantGroup
from florabase.provenance_sites.model import ProvenanceSite
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import Sowing
from florabase.taxonomy.api import source_dependency
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.snapshot import build_index
from florabase.taxonomy.source import WfoSource

from .test_supplier_api import ORIGIN, request
from .test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration
URL = "/api/v1/field-captures"


@pytest.fixture
def source(tmp_path: Path) -> Any:
    destination = tmp_path / "wfo.sqlite"
    build_index(destination, *data(), META)
    app.dependency_overrides[source_dependency] = lambda: WfoSource(destination)
    yield
    app.dependency_overrides.pop(source_dependency, None)


@pytest.fixture
def storage(tmp_path: Path) -> Any:
    root = tmp_path / "attachments"
    root.mkdir()
    store = AttachmentStorage(root)
    app.dependency_overrides[get_attachment_storage] = lambda: store
    yield store
    app.dependency_overrides.pop(get_attachment_storage, None)


def _today_dict() -> dict[str, Any]:
    today = datetime.now(UTC).date()
    return {"precision": "day", "year": today.year, "month": today.month, "day": today.day}


def _today_iso() -> str:
    return datetime.now(UTC).date().isoformat()


def _post(
    browser: tuple[str, str],
    body: dict[str, Any],
    *,
    key: str,
) -> tuple[int, dict[str, str], Any]:
    cookie, csrf = browser
    return request(
        "POST",
        URL,
        body=body,
        headers={
            "cookie": cookie,
            "origin": ORIGIN,
            "x-csrf-token": csrf,
            "idempotency-key": key,
        },
    )


def _upload_photo(
    browser: tuple[str, str],
    capture_id: str,
    image_bytes: bytes,
    *,
    filename: str = "field.jpg",
    content_type: str = "image/jpeg",
) -> tuple[int, dict[str, str], Any]:
    from fastapi.testclient import TestClient

    cookie, csrf = browser
    cookie_name, _, cookie_value = cookie.partition("=")
    with TestClient(app, base_url=ORIGIN) as client:
        client.cookies.set(cookie_name, cookie_value)
        response = client.post(
            f"{URL}/{capture_id}/photo",
            headers={"origin": ORIGIN, "x-csrf-token": csrf},
            files={"file": (filename, image_bytes, content_type)},
        )
        return response.status_code, dict(response.headers), response.json()


def _jpeg_with_gps(orientation: int = 6) -> bytes:
    img = Image.new("RGB", (40, 30), color=(30, 120, 60))
    exif = img.getexif()
    exif[0x0112] = orientation
    gps = exif.get_ifd(0x8825)
    gps[1] = "N"
    gps[2] = (45.0, 10.0, 0.0)
    gps[3] = "E"
    gps[4] = (7.0, 40.0, 0.0)
    buf = BytesIO()
    img.save(buf, format="JPEG", quality=92, exif=exif.tobytes())
    raw = buf.getvalue()
    xmp = b"http://ns.adobe.com/xap/1.0/\x00<x:xmpmeta exif:GPSLatitude='45,10N'/>"
    return raw[:2] + b"\xff\xe1" + struct.pack(">H", len(xmp) + 2) + xmp + raw[2:]


def test_migration_0055_downgrade_and_upgrade() -> None:
    alembic_cfg = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    url = os.environ["FLORABASE_DATABASE_URL"]
    alembic_cfg.set_main_option("sqlalchemy.url", url)
    engine = create_engine(url)
    try:
        command.downgrade(alembic_cfg, "20261129_0054")
        assert "field_capture_drafts" not in inspect(engine).get_table_names()
        command.upgrade(alembic_cfg, "20261205_0055")
        assert "field_capture_drafts" in inspect(engine).get_table_names()
    finally:
        command.upgrade(alembic_cfg, "head")
        engine.dispose()


def test_all_four_material_kinds_and_domain_side_effects(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    source: None,
) -> None:
    # Enable accession template so auto-allocation is exercised.
    with Session(bind=database_connection) as db:
        settings = db.scalar(select(ApplicationSettings))
        if settings is None:
            settings = ApplicationSettings(id=uuid7(), accession_template="{year}-{seq:04}")
            db.add(settings)
        else:
            settings.accession_template = "{year}-{seq:04}"
        db.commit()

    cases: list[tuple[str, dict[str, Any], type[Any]]] = [
        ("seed_lot", {"material": "seed_lot"}, SeedLot),
        (
            "vegetative_lot",
            {
                "material": "vegetative_lot",
                "material_type": "leaf_cutting",
                "quantity": {"value": 4, "is_approximate": False},
            },
            VegetativeLot,
        ),
        ("plant", {"material": "plant"}, Plant),
        (
            "plant_group",
            {
                "material": "plant_group",
                "quantity": {"value": 3, "is_approximate": True},
            },
            PlantGroup,
        ),
    ]

    for idx, (kind, extra, model) in enumerate(cases):
        key = f"field-capture-kind-{idx}-{uuid7().hex[:16]}"
        status, headers, body = _post(
            authenticated_browser,
            {
                "identity": {"new": {"scientific_name": f"Quercus fieldtest{idx}"}},
                "captured_on": _today_dict(),
                "position": {
                    "latitude": f"45.10000{idx}",
                    "longitude": f"7.50000{idx}",
                    "coordinate_accuracy_m": "12.000",
                },
                "collector_number": f"AR-{idx}",
                "notes": f"Field note {idx}",
                **extra,
            },
            key=key,
        )
        assert status == 201, body
        assert body["record_kind"] == kind
        assert body["replayed"] is False
        assert body["accession_number"] is not None
        assert "location" in headers

        with Session(bind=database_connection) as db:
            record = db.get(model, UUID(body["record_id"]))
            assert record is not None
            assert record.provenance_site_id == UUID(body["provenance_site_id"])
            assert record.acquisition_id == UUID(body["acquisition_id"])

            acq = db.get(Acquisition, UUID(body["acquisition_id"]))
            assert acq is not None
            assert acq.provenance_type == "W"
            assert acq.collector_number == f"AR-{idx}"
            assert acq.collector is not None
            assert len(acq.collector) > 0
            assert acq.created_by_user_id is not None

            # Ruling #8: initial identification + created_by side effect matches normal create.
            ident = db.scalar(
                select(Identification).where(
                    getattr(Identification, f"{kind}_id") == UUID(body["record_id"])
                )
            )
            assert ident is not None
            assert ident.created_by_user_id is not None

        # Verify material detail & identification history APIs match regular create endpoints.
        cookie, _ = authenticated_browser
        prefix = {
            "seed_lot": "seed-lots",
            "vegetative_lot": "vegetative-lots",
            "plant": "plants",
            "plant_group": "plant-groups",
        }[kind]
        detail_status, _, detail_body = request(
            "GET",
            f"/api/v1/{prefix}/{body['record_id']}",
            headers={"cookie": cookie},
        )
        assert detail_status == 200, detail_body
        assert detail_body["acquisition"]["id"] == body["acquisition_id"]
        assert detail_body["acquisition"]["provenance_type"] == "W"

        ident_status, _, ident_body = request(
            "GET",
            f"/api/v1/{prefix}/{body['record_id']}/identifications",
            headers={"cookie": cookie},
        )
        assert ident_status == 200, ident_body
        assert len(ident_body["items"]) == 1
        assert ident_body["current"]["botanical_identity_id"] == body["identity_id"]


def test_identity_resolution_existing_wfo_and_offline_exact_reuse(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    source: None,
) -> None:
    # 1. WFO pick creates identity + WfoLink.
    status1, _, body1 = _post(
        authenticated_browser,
        {
            "material": "plant",
            "identity": {
                "new": {"scientific_name": "Genus species", "wfo": {"source_taxon_id": SPECIES}}
            },
            "captured_on": _today_dict(),
        },
        key=f"wfo-pick-{uuid7().hex[:16]}",
    )
    assert status1 == 201, body1
    assert body1["identity_created"] is True
    assert body1["wfo_linked"] is True
    with Session(bind=database_connection) as db:
        assert db.get(WfoLink, UUID(body1["identity_id"])) is not None

    # 2. Ruling #9: offline-friendly draft with identity.new.scientific_name reuses exact match.
    status2, _, body2 = _post(
        authenticated_browser,
        {
            "material": "seed_lot",
            "identity": {"new": {"scientific_name": "Genus species"}},
            "captured_on": _today_dict(),
        },
        key=f"offline-reuse-{uuid7().hex[:16]}",
    )
    assert status2 == 201, body2
    assert body2["identity_id"] == body1["identity_id"]
    assert body2["identity_created"] is False
    assert body2["wfo_linked"] is True

    # 3. Existing ID directly.
    status3, _, body3 = _post(
        authenticated_browser,
        {
            "material": "plant",
            "identity": {"existing_id": body1["identity_id"]},
            "captured_on": _today_dict(),
        },
        key=f"existing-id-{uuid7().hex[:16]}",
    )
    assert status3 == 201, body3
    assert body3["identity_id"] == body1["identity_id"]
    assert body3["identity_created"] is False


def test_site_reuse_inside_outside_accuracy_cap_and_no_coords_in_name(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    source: None,
) -> None:
    today_iso = _today_iso()
    # First capture creates 'Field site YYYY-MM-DD' with no coordinates in the name.
    s1, _, b1 = _post(
        authenticated_browser,
        {
            "material": "seed_lot",
            "identity": {"new": {"scientific_name": "Salvia pratensis"}},
            "captured_on": _today_dict(),
            "position": {
                "latitude": "45.500000",
                "longitude": "7.500000",
                "coordinate_accuracy_m": "20.000",
            },
        },
        key=f"site-1-{uuid7().hex[:16]}",
    )
    assert s1 == 201, b1
    assert b1["provenance_site_created"] is True
    assert b1["provenance_site_name"].startswith(f"Field site {today_iso}")
    assert "45.5" not in b1["provenance_site_name"]
    assert "7.5" not in b1["provenance_site_name"]

    # Inside reported accuracy (~11 m <= 20 m): reuses site!
    s2, _, b2 = _post(
        authenticated_browser,
        {
            "material": "seed_lot",
            "identity": {"existing_id": b1["identity_id"]},
            "captured_on": _today_dict(),
            "position": {
                "latitude": "45.500100",
                "longitude": "7.500000",
                "coordinate_accuracy_m": "20.000",
            },
        },
        key=f"site-2-{uuid7().hex[:16]}",
    )
    assert s2 == 201, b2
    assert b2["provenance_site_id"] == b1["provenance_site_id"]
    assert b2["provenance_site_created"] is False

    # Outside reported accuracy (~33 m > 20 m): creates a new site with #2 suffix.
    s3, _, b3 = _post(
        authenticated_browser,
        {
            "material": "seed_lot",
            "identity": {"existing_id": b1["identity_id"]},
            "captured_on": _today_dict(),
            "position": {
                "latitude": "45.500300",
                "longitude": "7.500000",
                "coordinate_accuracy_m": "20.000",
            },
        },
        key=f"site-3-{uuid7().hex[:16]}",
    )
    assert s3 == 201, b3
    assert b3["provenance_site_id"] != b1["provenance_site_id"]
    assert b3["provenance_site_created"] is True
    assert f"Field site {today_iso} #" in b3["provenance_site_name"]

    # Coarse GPS (> 100 m) is capped at 100 m: ~150 m away must NOT reuse site 1.
    s4, _, b4 = _post(
        authenticated_browser,
        {
            "material": "seed_lot",
            "identity": {"existing_id": b1["identity_id"]},
            "captured_on": _today_dict(),
            "position": {
                "latitude": "45.501350",
                "longitude": "7.500000",
                "coordinate_accuracy_m": "500.000",
            },
        },
        key=f"site-4-{uuid7().hex[:16]}",
    )
    assert s4 == 201, b4
    assert b4["provenance_site_created"] is True

    # Manual coordinates (accuracy=None): exact 6-decimal match reuses, 1e-6 offset creates new.
    s5, _, b5 = _post(
        authenticated_browser,
        {
            "material": "seed_lot",
            "identity": {"existing_id": b1["identity_id"]},
            "captured_on": _today_dict(),
            "position": {"latitude": "45.500000", "longitude": "7.500000"},
        },
        key=f"site-5-{uuid7().hex[:16]}",
    )
    assert s5 == 201, b5
    assert b5["provenance_site_id"] == b1["provenance_site_id"]
    assert b5["provenance_site_created"] is False


def test_idempotent_replay_conflict_and_concurrent_requests(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    source: None,
) -> None:
    key = f"idem-replay-{uuid7().hex[:16]}"
    payload = {
        "material": "plant",
        "identity": {"new": {"scientific_name": "Thymus vulgaris"}},
        "captured_on": _today_dict(),
        "position": {
            "latitude": "44.200000",
            "longitude": "8.100000",
            "coordinate_accuracy_m": "15.000",
        },
    }
    s1, h1, b1 = _post(authenticated_browser, payload, key=key)
    assert s1 == 201, b1
    assert b1["replayed"] is False
    assert "idempotency-replayed" not in {k.lower() for k in h1}

    # Exact replay returns identical capture/record IDs with replayed=True.
    s2, h2, b2 = _post(authenticated_browser, payload, key=key)
    assert s2 == 201, b2
    assert b2["replayed"] is True
    assert b2["capture_id"] == b1["capture_id"]
    assert b2["record_id"] == b1["record_id"]
    assert h2.get("idempotency-replayed") == "true"

    # Conflicting payload with same key returns 409.
    s3, _, b3 = _post(
        authenticated_browser,
        {**payload, "notes": "Different notes"},
        key=key,
    )
    assert s3 == 409, b3
    assert b3["detail"]["code"] == "idempotency_key_conflict"


def test_concurrent_identical_requests_produce_one_record(source: None) -> None:
    """Ruling #3: two real PostgreSQL connections serialize on pg_advisory_xact_lock."""
    engine = create_engine(os.environ["FLORABASE_DATABASE_URL"])
    concurrent_key = f"idem-concurrent-{uuid7().hex[:16]}"
    concurrent_user_id = uuid7()
    concurrent_login = f"concurrent-{uuid7().hex[:8]}"
    concurrent_user = User(
        id=concurrent_user_id,
        login_name=concurrent_login,
        display_name="Concurrent Collector",
        password_hash=password_hasher().hash("ConcurrentPass123!"),
        owner=True,
    )
    concurrent_actor = AuthenticatedActor(
        user_id=concurrent_user_id,
        login_name=concurrent_login,
        display_name="Concurrent Collector",
        owner=True,
        session=MagicMock(),
    )
    concurrent_payload = FieldCaptureRequest.model_validate(
        {
            "material": "seed_lot",
            "identity": {"new": {"scientific_name": f"Lavandula concurrent{uuid7().hex[:6]}"}},
            "captured_on": _today_dict(),
        }
    )
    wfo = app.dependency_overrides[source_dependency]()
    barrier = threading.Barrier(2)
    created_identity_id: UUID | None = None
    created_record_id: UUID | None = None
    created_acq_id: UUID | None = None

    try:
        with Session(engine) as setup_db:
            setup_db.add(concurrent_user)
            setup_db.commit()

        def worker() -> Any:
            with Session(engine) as worker_db:
                barrier.wait(timeout=5)
                res = create_field_capture(
                    worker_db,
                    concurrent_payload,
                    idempotency_key=concurrent_key,
                    actor=concurrent_actor,
                    source=wfo,
                )
                worker_db.commit()
                return res

        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(worker)
            f2 = pool.submit(worker)
            res1 = f1.result()
            res2 = f2.result()

        assert res1.capture_id == res2.capture_id
        assert res1.record_id == res2.record_id
        assert {res1.replayed, res2.replayed} == {False, True}
        created_identity_id = res1.identity_id
        created_record_id = res1.record_id
        created_acq_id = res1.acquisition_id

        with Session(engine) as check_db:
            ledger_count = check_db.scalar(
                select(func.count())
                .select_from(FieldCaptureIdempotency)
                .where(FieldCaptureIdempotency.idempotency_key == concurrent_key)
            )
            assert ledger_count == 1
    finally:
        with Session(engine) as cleanup_db:
            cleanup_db.execute(
                delete(FieldCaptureIdempotency).where(
                    FieldCaptureIdempotency.user_id == concurrent_user_id
                )
            )
            if created_record_id is not None:
                cleanup_db.execute(
                    delete(Identification).where(Identification.seed_lot_id == created_record_id)
                )
                cleanup_db.execute(delete(SeedLot).where(SeedLot.id == created_record_id))
            if created_acq_id is not None:
                cleanup_db.execute(delete(Acquisition).where(Acquisition.id == created_acq_id))
            if created_identity_id is not None:
                cleanup_db.execute(
                    delete(BotanicalIdentity).where(BotanicalIdentity.id == created_identity_id)
                )
            cleanup_db.execute(delete(User).where(User.id == concurrent_user_id))
            cleanup_db.commit()
        engine.dispose()


def test_photo_attach_lossless_strip_failure_recovery_404_and_410(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    source: None,
    storage: AttachmentStorage,
) -> None:
    key = f"photo-flow-{uuid7().hex[:16]}"
    s1, _, b1 = _post(
        authenticated_browser,
        {
            "material": "plant",
            "identity": {"new": {"scientific_name": "Ficus carica"}},
            "captured_on": _today_dict(),
        },
        key=key,
    )
    assert s1 == 201, b1
    capture_id = b1["capture_id"]

    # Photo failure after create (malformed bytes): record stays committed!
    bad_status, _, _ = _upload_photo(
        authenticated_browser, capture_id, b"not-a-valid-jpeg", content_type="image/jpeg"
    )
    assert bad_status == 422
    with Session(bind=database_connection) as db:
        assert db.get(Plant, UUID(b1["record_id"])) is not None

    # Valid photo upload succeeds, strips GPS EXIF losslessly, preserves Orientation, sets primary.
    jpeg_bytes = _jpeg_with_gps(orientation=6)
    p1_status, _, p1_body = _upload_photo(authenticated_browser, capture_id, jpeg_bytes)
    assert p1_status == 201, p1_body

    with Session(bind=database_connection) as db:
        attachment = db.get(Attachment, UUID(p1_body["attachment_id"]))
        assert attachment is not None
        stored_path = storage.active_path(attachment.storage_key, attachment.byte_size)
        stored_bytes = stored_path.read_bytes()
        assert b"GPSLatitude" not in stored_bytes
        with Image.open(BytesIO(stored_bytes)) as clean_img:
            assert clean_img.getexif().get(0x0112) == 6
            assert dict(clean_img.getexif().get_ifd(0x8825)) == {}
        thumb = render_identity_cover_thumbnail(stored_path)
        with Image.open(BytesIO(thumb)) as thumb_img:
            assert dict(thumb_img.getexif().get_ifd(0x8825)) == {}
        primary = db.scalar(
            select(CollectionPrimaryPhoto).where(
                CollectionPrimaryPhoto.plant_id == UUID(b1["record_id"])
            )
        )
        assert primary is not None
        assert str(primary.local_collection_photo_id) == p1_body["id"]

    # Idempotent photo replay returns identical photo; different bytes return 409.
    p2_status, _, p2_body = _upload_photo(authenticated_browser, capture_id, jpeg_bytes)
    assert p2_status == 201
    assert p2_body["id"] == p1_body["id"]

    other_jpeg = _jpeg_with_gps(orientation=1)
    p3_status, _, p3_body = _upload_photo(authenticated_browser, capture_id, other_jpeg)
    assert p3_status == 409
    assert p3_body["detail"]["code"] == "capture_photo_conflict"

    # Ruling #4: 404 for unknown capture or capture owned by another user.
    missing_status, _, _ = _upload_photo(authenticated_browser, str(uuid7()), jpeg_bytes)
    assert missing_status == 404

    with Session(bind=database_connection) as db:
        other_user = User(
            id=uuid7(),
            login_name=f"other-{uuid7().hex[:8]}",
            display_name="Other Owner",
            password_hash=password_hasher().hash("OtherPassword123!"),
            owner=True,
        )
        db.add(other_user)
        db.flush()
        other_capture_id = uuid7()
        now = datetime.now(UTC)
        db.add(
            FieldCaptureIdempotency(
                id=other_capture_id,
                user_id=other_user.id,
                idempotency_key=f"other-user-key-{uuid7().hex[:16]}",
                request_hash="0" * 64,
                response_status=201,
                response_body={},
                record_kind="plant",
                record_id=UUID(b1["record_id"]),
                created_at=now,
                expires_at=now.replace(year=now.year + 1),
            )
        )
        db.commit()

    foreign_status, _, foreign_body = _upload_photo(
        authenticated_browser, str(other_capture_id), jpeg_bytes
    )
    assert foreign_status == 404, foreign_body

    # Ruling #4: 410 capture_record_gone when target record was deleted before photo arrived.
    deleted_payload = {
        "material": "plant",
        "identity": {"new": {"scientific_name": "Ephemeral plant"}},
        "captured_on": _today_dict(),
    }
    deleted_key = f"deleted-target-{uuid7().hex[:16]}"
    s_del, _, b_del = _post(authenticated_browser, deleted_payload, key=deleted_key)
    assert s_del == 201, b_del
    cookie, csrf = authenticated_browser
    del_status, _, del_body = request(
        "DELETE",
        f"/api/v1/plants/{b_del['record_id']}",
        headers={"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf},
    )
    assert del_status == 204, del_body

    gone_status, _, gone_body = _upload_photo(
        authenticated_browser, b_del["capture_id"], jpeg_bytes
    )
    assert gone_status == 410, gone_body
    assert gone_body["detail"]["code"] == "capture_record_gone"
    # RECORD-DELETE-002 R7: an outbox replay of the capture is gone too, not a stale 201.
    replay_status, _, replay_body = _post(authenticated_browser, deleted_payload, key=deleted_key)
    assert replay_status == 410, replay_body
    assert replay_body["detail"]["code"] == "capture_record_gone"


def _post_draft(
    browser: tuple[str, str],
    body: dict[str, Any],
    *,
    key: str,
) -> tuple[int, dict[str, str], Any]:
    cookie, csrf = browser
    return request(
        "POST",
        f"{URL}/drafts",
        body=body,
        headers={
            "cookie": cookie,
            "origin": ORIGIN,
            "x-csrf-token": csrf,
            "idempotency-key": key,
        },
    )


def _upload_draft_photo(
    browser: tuple[str, str],
    draft_id: str,
    image_bytes: bytes,
) -> tuple[int, dict[str, str], Any]:
    from fastapi.testclient import TestClient

    cookie, csrf = browser
    cookie_name, _, cookie_value = cookie.partition("=")
    with TestClient(app, base_url=ORIGIN) as client:
        client.cookies.set(cookie_name, cookie_value)
        response = client.post(
            f"{URL}/drafts/{draft_id}/photo",
            headers={"origin": ORIGIN, "x-csrf-token": csrf},
            files={"file": ("draft.jpg", image_bytes, "image/jpeg")},
        )
        return response.status_code, dict(response.headers), response.json()


def test_draft_create_idempotency_replay_conflict_concurrency_and_isolation(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    storage: AttachmentStorage,
) -> None:
    key = f"draft-key-{uuid7().hex[:16]}"
    body = {
        "captured_on": _today_dict(),
        "position": {
            "latitude": "45.550000",
            "longitude": "8.110000",
            "coordinate_accuracy_m": "14.5",
        },
        "notes": "North ridge outcrop",
    }
    s1, h1, d1 = _post_draft(authenticated_browser, body, key=key)
    assert s1 == 201, d1
    assert d1["status"] == "open"
    assert d1["replayed"] is False
    assert "idempotency-replayed" not in {k.lower() for k in h1}

    # Replay returns same draft.
    s2, h2, d2 = _post_draft(authenticated_browser, body, key=key)
    assert s2 == 201, d2
    assert d2["id"] == d1["id"]
    assert d2["replayed"] is True
    assert h2.get("idempotency-replayed") == "true"

    # Key reuse with different payload returns 409.
    s3, _, d3 = _post_draft(authenticated_browser, {**body, "notes": "Different notes"}, key=key)
    assert s3 == 409, d3
    assert d3["detail"]["code"] == "idempotency_key_conflict"

    # Photo upload strips EXIF GPS losslessly, replays idempotently, rejects mismatched bytes.
    jpeg = _jpeg_with_gps(orientation=6)
    p1_s, _, p1 = _upload_draft_photo(authenticated_browser, d1["id"], jpeg)
    assert p1_s == 201, p1
    with Session(bind=database_connection) as db:
        att = db.get(Attachment, UUID(p1["attachment_id"]))
        assert att is not None
        raw_stored = storage.active_path(att.storage_key, att.byte_size).read_bytes()
        assert b"GPSLatitude" not in raw_stored
        with Image.open(BytesIO(raw_stored)) as img:
            assert img.getexif().get(0x0112) == 6
            assert dict(img.getexif().get_ifd(0x8825)) == {}

    p2_s, _, p2 = _upload_draft_photo(authenticated_browser, d1["id"], jpeg)
    assert p2_s == 201
    assert p2["attachment_id"] == p1["attachment_id"]

    p3_s, _, p3 = _upload_draft_photo(
        authenticated_browser, d1["id"], _jpeg_with_gps(orientation=1)
    )
    assert p3_s == 409
    assert p3["detail"]["code"] == "capture_photo_conflict"

    # Listing & detail return thumbnail; thumbnail endpoint serves WebP.
    cookie, csrf = authenticated_browser
    list_s, _, list_b = request("GET", f"{URL}/drafts", headers={"cookie": cookie})
    assert list_s == 200, list_b
    assert any(
        item["id"] == d1["id"] and item["thumbnail_url"] == p1["thumbnail_url"]
        for item in list_b["items"]
    )

    get_s, _, get_b = request("GET", f"{URL}/drafts/{d1['id']}", headers={"cookie": cookie})
    assert get_s == 200, get_b
    assert get_b["thumbnail_url"] == p1["thumbnail_url"]

    # Foreign draft returns 404 on GET, photo, attach, complete-new, discard.
    with Session(bind=database_connection) as db:
        other = User(
            id=uuid7(),
            login_name=f"draft-other-{uuid7().hex[:8]}",
            display_name="Other Collector",
            password_hash=password_hasher().hash("OtherPassword123!"),
            owner=True,
        )
        db.add(other)
        db.flush()
        today = datetime.now(UTC).date()
        foreign = FieldCaptureDraft(
            id=uuid7(),
            created_by_user_id=other.id,
            captured_on_precision="day",
            captured_on_year=today.year,
            captured_on_month=today.month,
            captured_on_day=today.day,
            status="open",
        )
        db.add(foreign)
        db.commit()
        foreign_id = str(foreign.id)

    for method, suffix, extra in (
        ("GET", "", None),
        ("POST", "/discard", {}),
        ("POST", "/attach", {"target_type": "plant", "target_id": str(uuid7())}),
    ):
        fs, _, _ = request(
            method,
            f"{URL}/drafts/{foreign_id}{suffix}",
            body=extra,
            headers={"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf},
        )
        assert fs == 404
    fp_s, _, _ = _upload_draft_photo(authenticated_browser, foreign_id, jpeg)
    assert fp_s == 404

    # Real PostgreSQL thread concurrency for draft creation with identical Idempotency-Key.
    from florabase.field_captures.schemas import FieldCaptureDraftCreate
    from florabase.field_captures.service import create_field_capture_draft

    race_key = f"race-draft-{uuid7().hex[:16]}"
    race_user_id = uuid7()
    url = os.environ["FLORABASE_DATABASE_URL"]
    engine = create_engine(url, pool_size=4)
    try:
        with Session(engine) as setup_db:
            setup_db.add(
                User(
                    id=race_user_id,
                    login_name=f"race-draft-{uuid7().hex[:8]}",
                    display_name="Race Draft User",
                    password_hash=password_hasher().hash("RacePass123!"),
                    owner=True,
                )
            )
            setup_db.commit()
        actor = AuthenticatedActor(
            user_id=race_user_id,
            login_name="race-draft",
            display_name="Race Draft User",
            owner=True,
            session=MagicMock(),
        )
        barrier = threading.Barrier(2)

        def _worker() -> tuple[str, bool]:
            with Session(engine) as worker_db:
                barrier.wait(timeout=10)
                res = create_field_capture_draft(
                    worker_db,
                    FieldCaptureDraftCreate.model_validate({"captured_on": _today_dict()}),
                    idempotency_key=race_key,
                    actor=actor,
                )
                worker_db.commit()
                return str(res.id), res.replayed

        with ThreadPoolExecutor(max_workers=2) as pool:
            r1, r2 = list(pool.map(lambda _: _worker(), range(2)))
        assert r1[0] == r2[0]
        assert sorted([r1[1], r2[1]]) == [False, True]
        with Session(engine) as verify_db:
            assert (
                verify_db.scalar(
                    select(func.count())
                    .select_from(FieldCaptureDraft)
                    .where(FieldCaptureDraft.created_by_user_id == race_user_id)
                )
                == 1
            )
    finally:
        with Session(engine) as cleanup_db:
            cleanup_db.execute(delete(User).where(User.id == race_user_id))
            cleanup_db.commit()
        engine.dispose()


def test_draft_complete_new_attach_and_discard(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    source: None,
    storage: AttachmentStorage,
) -> None:
    cookie, csrf = authenticated_browser
    jpeg = _jpeg_with_gps(orientation=3)

    # 1. complete-new: inherits captured_on/position/notes, creates record/site/W acq, moves photo.
    s1, _, d1 = _post_draft(
        authenticated_browser,
        {
            "captured_on": _today_dict(),
            "position": {
                "latitude": "44.123456",
                "longitude": "9.654321",
                "coordinate_accuracy_m": "8",
            },
            "notes": "Limestone ledge",
        },
        key=f"comp-draft-{uuid7().hex[:16]}",
    )
    assert s1 == 201
    p1_s, _, _ = _upload_draft_photo(authenticated_browser, d1["id"], jpeg)
    assert p1_s == 201

    comp_key = f"complete-new-{uuid7().hex[:16]}"
    comp_body = {
        "material": "plant",
        "identity": {"new": {"scientific_name": "Campanula isophylla"}},
    }
    c1_s, c1_h, c1 = request(
        "POST",
        f"{URL}/drafts/{d1['id']}/complete-new",
        body=comp_body,
        headers={
            "cookie": cookie,
            "origin": ORIGIN,
            "x-csrf-token": csrf,
            "idempotency-key": comp_key,
        },
    )
    assert c1_s == 201, c1
    assert c1["replayed"] is False
    assert c1_h.get("location") == f"/api/v1/plants/{c1['record_id']}"
    assert c1["provenance_site_id"] is not None

    with Session(bind=database_connection) as db:
        plant = db.get(Plant, UUID(c1["record_id"]))
        assert plant is not None
        assert plant.notes == "Limestone ledge"
        assert plant.acquisition_id == UUID(c1["acquisition_id"])
        acq = db.get(Acquisition, plant.acquisition_id)
        assert acq is not None
        assert acq.provenance_type == "W"
        primary = db.scalar(
            select(CollectionPrimaryPhoto).where(CollectionPrimaryPhoto.plant_id == plant.id)
        )
        assert primary is not None
        draft_row = db.get(FieldCaptureDraft, UUID(d1["id"]))
        assert draft_row is not None
        assert draft_row.status == "completed"
        assert draft_row.completed_record_kind == "plant"
        assert draft_row.completed_record_id == plant.id

    # Idempotent replay of complete-new succeeds; different key returns 409 draft_not_open.
    c2_s, c2_h, c2 = request(
        "POST",
        f"{URL}/drafts/{d1['id']}/complete-new",
        body=comp_body,
        headers={
            "cookie": cookie,
            "origin": ORIGIN,
            "x-csrf-token": csrf,
            "idempotency-key": comp_key,
        },
    )
    assert c2_s == 201, c2
    assert c2["replayed"] is True
    assert c2["record_id"] == c1["record_id"]
    assert c2_h.get("idempotency-replayed") == "true"

    c3_s, _, c3 = request(
        "POST",
        f"{URL}/drafts/{d1['id']}/complete-new",
        body=comp_body,
        headers={
            "cookie": cookie,
            "origin": ORIGIN,
            "x-csrf-token": csrf,
            "idempotency-key": f"other-key-{uuid7().hex[:16]}",
        },
    )
    assert c3_s == 409
    assert c3["detail"]["code"] == "draft_not_open"

    # 2. attach: links to existing record without changing provenance/acquisition.
    # Plant without primary photo gets primary; provenance_site_id and acquisition_id stay intact.
    plant_id = plant.id
    with Session(bind=database_connection) as db:
        identity = db.scalar(select(BotanicalIdentity).limit(1))
        assert identity is not None
        site = ProvenanceSite(id=uuid7(), name="Existing Site")
        db.add(site)
        db.flush()
        target_seed = SeedLot(
            id=uuid7(),
            botanical_identity_id=identity.id,
            label="Lot A",
            source_kind="self_collected",
            provenance_site_id=site.id,
        )
        db.add(target_seed)
        target_sowing = Sowing(id=uuid7(), seed_lot_id=target_seed.id)
        db.add(target_sowing)
        db.commit()
        seed_id = str(target_seed.id)
        sowing_id = str(target_sowing.id)
        orig_site_id = site.id

    s_a1, _, da1 = _post_draft(
        authenticated_browser,
        {"captured_on": _today_dict()},
        key=f"att1-draft-{uuid7().hex[:16]}",
    )
    assert s_a1 == 201
    _upload_draft_photo(authenticated_browser, da1["id"], jpeg)
    att1_s, _, att1 = request(
        "POST",
        f"{URL}/drafts/{da1['id']}/attach",
        body={"target_type": "seed_lot", "target_id": seed_id},
        headers={"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf},
    )
    assert att1_s == 200, att1
    assert att1["is_primary"] is True

    # Attach another draft to plant_id which already has primary -> linked, not replacing primary.
    s_a2, _, da2 = _post_draft(
        authenticated_browser,
        {"captured_on": _today_dict()},
        key=f"att2-draft-{uuid7().hex[:16]}",
    )
    assert s_a2 == 201
    _upload_draft_photo(authenticated_browser, da2["id"], _jpeg_with_gps(orientation=1))
    att2_s, _, att2 = request(
        "POST",
        f"{URL}/drafts/{da2['id']}/attach",
        body={"target_type": "plant", "target_id": str(plant_id)},
        headers={"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf},
    )
    assert att2_s == 200, att2
    assert att2["is_primary"] is False

    # Non-primary target (sowing from uploadCollectionPhoto enum) succeeds with is_primary=False.
    s_a3, _, da3 = _post_draft(
        authenticated_browser,
        {"captured_on": _today_dict()},
        key=f"att3-draft-{uuid7().hex[:16]}",
    )
    assert s_a3 == 201
    _upload_draft_photo(authenticated_browser, da3["id"], _jpeg_with_gps(orientation=8))
    att3_s, _, att3 = request(
        "POST",
        f"{URL}/drafts/{da3['id']}/attach",
        body={"target_type": "sowing", "target_id": sowing_id},
        headers={"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf},
    )
    assert att3_s == 200, att3
    assert att3["is_primary"] is False

    # Rejected target_type returns 422; attaching a completed draft returns 409.
    bad_att_s, _, _ = request(
        "POST",
        f"{URL}/drafts/{da3['id']}/attach",
        body={"target_type": "order", "target_id": sowing_id},
        headers={"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf},
    )
    assert bad_att_s == 422
    reatt_s, _, reatt = request(
        "POST",
        f"{URL}/drafts/{da3['id']}/attach",
        body={"target_type": "seed_lot", "target_id": seed_id},
        headers={"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf},
    )
    assert reatt_s == 409
    assert reatt["detail"]["code"] == "draft_not_open"

    with Session(bind=database_connection) as db:
        reloaded_seed = db.get(SeedLot, UUID(seed_id))
        assert reloaded_seed is not None
        assert reloaded_seed.provenance_site_id == orig_site_id
        assert reloaded_seed.acquisition_id is None
        primary_after = db.scalar(
            select(CollectionPrimaryPhoto).where(CollectionPrimaryPhoto.plant_id == plant_id)
        )
        assert primary_after is not None
        assert str(primary_after.local_collection_photo_id) != att2["photo"]["id"]

    # 3. discard: marks discarded and deletes unreferenced photo (attachment, asset, file).
    s_d, _, dd = _post_draft(
        authenticated_browser,
        {"captured_on": _today_dict()},
        key=f"disc-draft-{uuid7().hex[:16]}",
    )
    assert s_d == 201
    p_d_s, _, pd = _upload_draft_photo(authenticated_browser, dd["id"], jpeg)
    assert p_d_s == 201
    with Session(bind=database_connection) as db:
        att_before = db.get(Attachment, UUID(pd["attachment_id"]))
        assert att_before is not None
        stored_file = storage.active_path(att_before.storage_key, att_before.byte_size)
        assert stored_file.is_file()

    disc_s, _, disc = request(
        "POST",
        f"{URL}/drafts/{dd['id']}/discard",
        body={},
        headers={"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf},
    )
    assert disc_s == 200, disc
    assert disc["status"] == "discarded"
    assert disc["photo_attachment_id"] is None

    assert not stored_file.exists()
    with Session(bind=database_connection) as db:
        assert db.get(Attachment, UUID(pd["attachment_id"])) is None
        assert db.get(MediaAsset, UUID(pd["media_asset_id"])) is None

    disc_again_s, _, disc_again = request(
        "POST",
        f"{URL}/drafts/{dd['id']}/discard",
        body={},
        headers={"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf},
    )
    assert disc_again_s == 409
    assert disc_again["detail"]["code"] == "draft_not_open"
