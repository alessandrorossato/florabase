"""FIELD-CAPTURE-001 unit tests: schema validation, distance math, lossless EXIF stripping, API."""

from __future__ import annotations

import struct
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock
from uuid import uuid7

import pytest
from fastapi import UploadFile
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError

from florabase.acquisitions import service as acquisitions_service
from florabase.attachments.api import get_attachment_storage
from florabase.attachments.storage import AttachmentStorage, AttachmentStorageError
from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
)
from florabase.collection_photos.schemas import LocalPhotoResponse
from florabase.collection_photos.service import (
    CollectionPhotoError,
    render_identity_cover_thumbnail,
)
from florabase.core.cors import NATIVE_APP_ALLOW_HEADERS
from florabase.data_export.registry import EXCLUDED, TABLES
from florabase.db.session import get_database_session
from florabase.field_captures import api as field_captures_api
from florabase.field_captures import service as field_captures_service
from florabase.field_captures.exif_strip import strip_location_metadata
from florabase.field_captures.model import FieldCaptureDraft, FieldCaptureIdempotency
from florabase.field_captures.schemas import (
    FieldCaptureDraftAttachRequest,
    FieldCaptureDraftAttachResponse,
    FieldCaptureDraftCompleteNewRequest,
    FieldCaptureDraftCreate,
    FieldCaptureDraftListResponse,
    FieldCaptureDraftPhotoResponse,
    FieldCaptureDraftResponse,
    FieldCapturePosition,
    FieldCaptureRequest,
    FieldCaptureResponse,
)
from florabase.field_captures.service import (
    FieldCaptureError,
    _canonical_request_hash,
    _default_collector,
    _find_reusable_site,
    _next_default_site_name,
    _resolve_provenance_site,
    attach_field_capture_draft,
    attach_field_capture_draft_photo,
    attach_field_capture_photo,
    complete_field_capture_draft_as_new,
    create_field_capture,
    create_field_capture_draft,
    discard_field_capture_draft,
    effective_reuse_radius_m,
    get_field_capture_draft,
    haversine_metres,
    list_field_capture_drafts,
    record_location_header,
    validate_idempotency_key,
)
from florabase.main import app
from florabase.plants.service import PlantDomainConflictError, PlantReferenceNotFoundError
from florabase.quick_add.service import QuickAddError
from florabase.taxonomy.api import source_dependency
from florabase.taxonomy.service import TaxonomyConflictError, TaxonomyNotFoundError
from florabase.taxonomy.source import SourceUnavailableError


def _today_payload(**overrides: object) -> dict[str, object]:
    today = datetime.now(UTC).date()
    base: dict[str, object] = {
        "material": "seed_lot",
        "identity": {"new": {"scientific_name": "Iris pallida"}},
        "captured_on": {
            "precision": "day",
            "year": today.year,
            "month": today.month,
            "day": today.day,
        },
    }
    base.update(overrides)
    return base


def _make_jpeg_with_gps_and_orientation(orientation: int = 6) -> bytes:
    """Build a valid JPEG with EXIF Orientation + GPSInfo (0x8825) + APP1 XMP + APP13 IPTC."""
    img = Image.new("RGB", (32, 24), color=(34, 110, 62))
    exif = img.getexif()
    exif[0x0112] = orientation
    exif[0x010F] = "FieldCam"
    gps_ifd = exif.get_ifd(0x8825)
    gps_ifd[1] = "N"
    gps_ifd[2] = (45.0, 7.0, 30.0)
    gps_ifd[3] = "E"
    gps_ifd[4] = (7.0, 39.0, 15.0)
    buf = BytesIO()
    img.save(buf, format="JPEG", quality=90, exif=exif.tobytes())
    raw = buf.getvalue()
    xmp_body = (
        b"http://ns.adobe.com/xap/1.0/\x00"
        b'<x:xmpmeta><rdf:RDF exif:GPSLatitude="45,7.5N"/></x:xmpmeta>'
    )
    xmp_seg = b"\xff\xe1" + struct.pack(">H", len(xmp_body) + 2) + xmp_body
    iptc_body = b"Photoshop 3.0\x008BIM"
    iptc_seg = b"\xff\xed" + struct.pack(">H", len(iptc_body) + 2) + iptc_body
    return raw[:2] + xmp_seg + iptc_seg + raw[2:]


def _make_webp_with_exif_and_xmp() -> bytes:
    img = Image.new("RGB", (24, 24), color=(80, 120, 40))
    exif = img.getexif()
    gps_ifd = exif.get_ifd(0x8825)
    gps_ifd[1] = "N"
    gps_ifd[2] = (45.0, 0.0, 0.0)
    xmp = b'<x:xmpmeta exif:GPSLatitude="45,0N"/>'
    buf = BytesIO()
    img.save(buf, format="WEBP", lossless=True, exif=exif.tobytes(), xmp=xmp)
    return buf.getvalue()


def test_captured_on_required_and_day_precision() -> None:
    with pytest.raises(ValidationError):
        FieldCaptureRequest.model_validate(
            {"material": "plant", "identity": {"new": {"scientific_name": "Rosa canina"}}}
        )

    with pytest.raises(ValidationError, match="day precision"):
        FieldCaptureRequest.model_validate(
            _today_payload(captured_on={"precision": "month", "year": 2026, "month": 5})
        )


def test_captured_on_rejects_future_beyond_timezone_allowance() -> None:
    tomorrow = datetime.now(UTC).date() + timedelta(days=1)
    ok = FieldCaptureRequest.model_validate(
        _today_payload(
            captured_on={
                "precision": "day",
                "year": tomorrow.year,
                "month": tomorrow.month,
                "day": tomorrow.day,
            }
        )
    )
    assert ok.captured_on.day == tomorrow.day

    too_far = datetime.now(UTC).date() + timedelta(days=2)
    with pytest.raises(ValidationError, match="future"):
        FieldCaptureRequest.model_validate(
            _today_payload(
                captured_on={
                    "precision": "day",
                    "year": too_far.year,
                    "month": too_far.month,
                    "day": too_far.day,
                }
            )
        )


def test_position_text_normalization_and_material_validation() -> None:
    pos = FieldCapturePosition.model_validate(
        {"latitude": "45.000000", "longitude": "7.000000", "site_name": "  Alpine   meadow  "}
    )
    assert pos.site_name == "Alpine meadow"

    req = FieldCaptureRequest.model_validate(
        _today_payload(collector="  Jane   Doe ", notes="  Line 1\r\nLine 2  ")
    )
    assert req.collector == "Jane Doe"
    assert req.notes == "Line 1\nLine 2"

    with pytest.raises(ValidationError):
        FieldCapturePosition.model_validate({"latitude": "91.000000", "longitude": "7.000000"})

    with pytest.raises(ValidationError):
        FieldCapturePosition.model_validate({"latitude": "45.000000", "longitude": "181.000000"})

    with pytest.raises(ValidationError):
        FieldCapturePosition.model_validate(
            {"latitude": "45.000000", "longitude": "7.000000", "coordinate_accuracy_m": "-1"}
        )

    with pytest.raises(ValidationError, match="control characters"):
        FieldCaptureRequest.model_validate(_today_payload(collector="bad\x00name"))

    with pytest.raises(ValidationError, match="control characters"):
        FieldCaptureRequest.model_validate(_today_payload(notes="bad\x00note"))

    with pytest.raises(ValidationError, match="not both"):
        FieldCaptureRequest.model_validate(
            _today_payload(
                position={"latitude": "45.000000", "longitude": "7.000000"},
                provenance_site_id=str(uuid7()),
            )
        )

    with pytest.raises(ValidationError, match="material_type"):
        FieldCaptureRequest.model_validate(
            _today_payload(material="plant", material_type="stem_cutting")
        )

    with pytest.raises(ValidationError, match="quantity"):
        FieldCaptureRequest.model_validate(
            _today_payload(material="seed_lot", quantity={"value": 3, "is_approximate": False})
        )

    with pytest.raises(ValidationError, match="at least 1"):
        FieldCaptureRequest.model_validate(
            _today_payload(material="plant_group", quantity={"value": 0, "is_approximate": False})
        )


def test_idempotency_key_hash_collector_and_location_helpers() -> None:
    valid = "field-capture-key-0123456789abcdef"
    assert validate_idempotency_key(valid) == valid
    for bad in (None, "", "short", "has space in key 123456", "a" * 129, "bad/slash/key/12345"):
        with pytest.raises(FieldCaptureError) as exc_info:
            validate_idempotency_key(bad)
        assert exc_info.value.status == 422

    req1 = FieldCaptureRequest.model_validate(_today_payload(label="  Tag A  "))
    req2 = FieldCaptureRequest.model_validate(_today_payload(label="Tag A"))
    assert _canonical_request_hash(req1) == _canonical_request_hash(req2)

    actor = AuthenticatedActor(
        user_id=uuid7(),
        login_name="botanist",
        display_name="  Ada   Lovelace ",
        owner=True,
        session=MagicMock(),
    )
    assert _default_collector(actor) == "Ada Lovelace"

    rid = uuid7()
    assert record_location_header("seed_lot", rid) == f"/api/v1/seed-lots/{rid}"
    assert record_location_header("vegetative_lot", rid) == f"/api/v1/vegetative-lots/{rid}"
    assert record_location_header("plant", rid) == f"/api/v1/plants/{rid}"
    assert record_location_header("plant_group", rid) == f"/api/v1/plant-groups/{rid}"


def test_distance_and_reuse_radius_rules() -> None:
    assert effective_reuse_radius_m(None) == 0.0
    assert effective_reuse_radius_m(Decimal("0")) == 0.0
    assert effective_reuse_radius_m(Decimal("25.5")) == 25.5
    assert effective_reuse_radius_m(Decimal("250")) == 100.0

    # ~111.32 m per 0.001 degree of latitude.
    dist = haversine_metres(45.000000, 7.000000, 45.000100, 7.000000)
    assert 10.5 <= dist <= 11.7


def test_lossless_jpeg_gps_strip_preserves_pixels_and_orientation(tmp_path: Path) -> None:
    original = _make_jpeg_with_gps_and_orientation(orientation=6)
    stripped = strip_location_metadata(original, "image/jpeg")

    assert b"GPSLatitude" not in stripped
    assert b"http://ns.adobe.com/xap" not in stripped
    assert b"Photoshop 3.0" not in stripped

    # Scan data (from SOS marker FF DA onward up to EOI) is byte-identical: zero DCT re-encoding.
    orig_sos = original[original.index(b"\xff\xda") :]
    stripped_sos = stripped[stripped.index(b"\xff\xda") :]
    assert stripped_sos == orig_sos

    # N2: Minimal Orientation APP1 sits in-place before DQT (after SOI/APP0), not right before SOS.
    exif_pos = stripped.index(b"\xff\xe1")
    dqt_pos = stripped.index(b"\xff\xdb")
    assert exif_pos < dqt_pos

    with Image.open(BytesIO(original)) as img_orig, Image.open(BytesIO(stripped)) as img_clean:
        assert img_clean.tobytes() == img_orig.tobytes()
        clean_exif = img_clean.getexif()
        assert clean_exif.get(0x0112) == 6
        assert dict(clean_exif.get_ifd(0x8825)) == {}

    # Derivative thumbnail also carries zero EXIF/GPS.
    stored_path = tmp_path / "clean.jpg"
    stored_path.write_bytes(stripped)
    thumb = render_identity_cover_thumbnail(stored_path)
    with Image.open(BytesIO(thumb)) as thumb_img:
        assert dict(thumb_img.getexif()) == {}
        assert dict(thumb_img.getexif().get_ifd(0x8825)) == {}


def test_lossless_jpeg_drops_mpf_and_trailing_secondary_image() -> None:
    # Primary JPEG with no EXIF, plus an APP2 MPF segment and a trailing secondary JPEG with GPS.
    primary_img = Image.new("RGB", (24, 18), color=(40, 90, 50))
    primary_buf = BytesIO()
    primary_img.save(primary_buf, format="JPEG", quality=90)
    primary_jpeg = primary_buf.getvalue()

    mpf_payload = b"MPF\x00MM\x00*\x00\x00\x00\x08\x00\x00"
    mpf_seg = b"\xff\xe2" + struct.pack(">H", len(mpf_payload) + 2) + mpf_payload
    secondary_jpeg = _make_jpeg_with_gps_and_orientation(orientation=1)

    combined = primary_jpeg[:2] + mpf_seg + primary_jpeg[2:] + secondary_jpeg
    assert b"MPF\x00" in combined
    assert b"Exif\x00\x00" in combined

    stripped = strip_location_metadata(combined, "image/jpeg")
    assert b"MPF\x00" not in stripped
    assert b"Exif\x00\x00" not in stripped
    assert b"GPSLatitude" not in stripped
    assert stripped.endswith(b"\xff\xd9")
    assert len(stripped) == len(primary_jpeg)

    with Image.open(BytesIO(primary_jpeg)) as orig, Image.open(BytesIO(stripped)) as clean:
        assert clean.tobytes() == orig.tobytes()


def test_lossless_webp_and_png_location_strip() -> None:
    webp_raw = _make_webp_with_exif_and_xmp()
    assert b"EXIF" in webp_raw
    assert b"XMP " in webp_raw
    webp_clean = strip_location_metadata(webp_raw, "image/webp")
    assert b"EXIF" not in webp_clean
    assert b"XMP " not in webp_clean
    with Image.open(BytesIO(webp_raw)) as orig, Image.open(BytesIO(webp_clean)) as clean:
        assert clean.tobytes() == orig.tobytes()
        assert dict(clean.getexif()) == {}

    # Plain PNG without metadata chunks is returned byte-identical.
    img = Image.new("RGB", (16, 16), color=(10, 20, 30))
    plain_buf = BytesIO()
    img.save(plain_buf, format="PNG")
    plain_png = plain_buf.getvalue()
    assert strip_location_metadata(plain_png, "image/png") == plain_png

    # PNG with eXIf chunk is stripped cleanly and pixels stay identical.
    exif = img.getexif()
    exif.get_ifd(0x8825)[1] = "N"
    meta_buf = BytesIO()
    img.save(meta_buf, format="PNG", exif=exif.tobytes())
    meta_png = meta_buf.getvalue()
    assert b"eXIf" in meta_png
    clean_png = strip_location_metadata(meta_png, "image/png")
    assert b"eXIf" not in clean_png
    with Image.open(BytesIO(meta_png)) as orig_p, Image.open(BytesIO(clean_png)) as clean_p:
        assert clean_p.tobytes() == orig_p.tobytes()

    # Unknown media type passes through untouched.
    assert strip_location_metadata(b"raw", "application/octet-stream") == b"raw"


def test_attachment_storage_store_bytes(tmp_path: Path) -> None:
    storage = AttachmentStorage(tmp_path, max_bytes=1024 * 1024)
    img = Image.new("RGB", (8, 8), color=(0, 128, 0))
    buf = BytesIO()
    img.save(buf, format="PNG")
    stored = storage.store_bytes(
        buf.getvalue(), filename="leaf.png", claimed_media_type="image/png"
    )
    assert stored.media_type == "image/png"
    assert stored.path.is_file()

    with pytest.raises(AttachmentStorageError) as empty_err:
        storage.store_bytes(b"", filename="leaf.png", claimed_media_type="image/png")
    assert empty_err.value.code == "empty_attachment"

    with pytest.raises(AttachmentStorageError) as type_err:
        storage.store_bytes(b"abc", filename="leaf.gif", claimed_media_type="image/gif")
    assert type_err.value.code == "unsupported_media_type"

    tiny = AttachmentStorage(tmp_path, max_bytes=4)
    with pytest.raises(AttachmentStorageError) as big_err:
        tiny.store_bytes(buf.getvalue(), filename="leaf.png", claimed_media_type="image/png")
    assert big_err.value.code == "attachment_too_large"


def test_field_captures_api_routing_and_error_mapping(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    actor = AuthenticatedActor(
        user_id=uuid7(),
        login_name="owner",
        display_name="Owner",
        owner=True,
        session=MagicMock(),
    )
    storage = AttachmentStorage(tmp_path)
    app.dependency_overrides[require_csrf] = lambda: actor
    app.dependency_overrides[get_database_session] = lambda: MagicMock()
    app.dependency_overrides[source_dependency] = lambda: MagicMock()
    app.dependency_overrides[get_attachment_storage] = lambda: storage

    capture_id = uuid7()
    record_id = uuid7()
    sample = FieldCaptureResponse(
        capture_id=capture_id,
        record_kind="plant",
        record_id=record_id,
        identity_id=uuid7(),
        identity_display_label="Iris pallida",
        identity_created=True,
        wfo_linked=False,
        provenance_site_id=None,
        provenance_site_name=None,
        provenance_site_created=False,
        acquisition_id=uuid7(),
        accession_number=None,
        replayed=True,
    )

    try:
        with TestClient(app) as client:
            monkeypatch.setattr(field_captures_api, "create_field_capture", lambda *a, **kw: sample)
            res = client.post(
                "/api/v1/field-captures",
                json=_today_payload(),
                headers={"Idempotency-Key": "unit-test-key-0123456789"},
            )
            assert res.status_code == 201
            assert res.headers["location"] == f"/api/v1/plants/{record_id}"
            assert res.headers["idempotency-replayed"] == "true"
            assert res.json()["replayed"] is True

            error_cases: list[tuple[Exception, int]] = [
                (FieldCaptureError(409, "idempotency_key_conflict", "conflict"), 409),
                (QuickAddError(422, "wfo_name_mismatch", "mismatch"), 422),
                (PlantReferenceNotFoundError("location_not_found", "missing"), 404),
                (PlantDomainConflictError("conflict", "conflict"), 409),
                (SourceUnavailableError("down"), 503),
                (TaxonomyNotFoundError("missing"), 404),
                (TaxonomyConflictError("conflict"), 409),
            ]
            for exc, expected_status in error_cases:

                def _raise(*_a: Any, _exc: Exception = exc, **_kw: Any) -> Any:
                    raise _exc

                monkeypatch.setattr(field_captures_api, "create_field_capture", _raise)
                err_res = client.post(
                    "/api/v1/field-captures",
                    json=_today_payload(),
                    headers={"Idempotency-Key": "unit-test-key-0123456789"},
                )
                assert err_res.status_code == expected_status

            now = datetime.now(UTC)
            photo_resp = LocalPhotoResponse(
                id=uuid7(),
                attachment_id=uuid7(),
                media_asset_id=uuid7(),
                display_order=0,
                original_filename="a.jpg",
                media_type="image/jpeg",
                caption=None,
                attribution=None,
                deletion_pending=False,
                content_url="/api/v1/attachments/x/content",
                created_at=now,
                updated_at=now,
            )

            async def _ok_photo(*_a: Any, **_kw: Any) -> LocalPhotoResponse:
                return photo_resp

            monkeypatch.setattr(field_captures_api, "attach_field_capture_photo", _ok_photo)
            p_res = client.post(
                f"/api/v1/field-captures/{capture_id}/photo",
                files={"file": ("a.jpg", b"\xff\xd8\xff\xd9", "image/jpeg")},
            )
            assert p_res.status_code == 201

            for p_exc, p_status in (
                (FieldCaptureError(410, "capture_record_gone", "gone"), 410),
                (AttachmentStorageError("invalid_image", "bad"), 422),
                (CollectionPhotoError("photo_target_not_found", "missing"), 409),
            ):

                async def _fail_photo(*_a: Any, _exc: Exception = p_exc, **_kw: Any) -> Any:
                    raise _exc

                monkeypatch.setattr(field_captures_api, "attach_field_capture_photo", _fail_photo)
                pf_res = client.post(
                    f"/api/v1/field-captures/{capture_id}/photo",
                    files={"file": ("a.jpg", b"\xff\xd8\xff\xd9", "image/jpeg")},
                )
                assert pf_res.status_code == p_status
    finally:
        for dep in (require_csrf, get_database_session, source_dependency, get_attachment_storage):
            app.dependency_overrides.pop(dep, None)


def test_export_registry_and_native_cors_allow_idempotency_key() -> None:
    assert "field_capture_idempotency" in EXCLUDED
    assert "Idempotency-Key" in NATIVE_APP_ALLOW_HEADERS


def test_site_reuse_and_default_name_service_unit(monkeypatch: pytest.MonkeyPatch) -> None:
    db = MagicMock()
    db.scalars.return_value = ["field site 2026-12-05", "field site 2026-12-05 #2"]
    assert _next_default_site_name(db, "2026-12-05") == "Field site 2026-12-05 #3"

    db.scalars.return_value = []
    assert _next_default_site_name(db, "2026-12-05") == "Field site 2026-12-05"

    # Manual position (accuracy=None) uses exact match lookup.
    exact_site = MagicMock(id=uuid7(), latitude=Decimal("45.000000"), longitude=Decimal("7.000000"))
    db.scalar.return_value = exact_site
    pos_manual = FieldCapturePosition(latitude=Decimal("45.000000"), longitude=Decimal("7.000000"))
    assert _find_reusable_site(db, pos_manual) is exact_site

    # reuse_nearby_site=False skips lookup.
    pos_no_reuse = FieldCapturePosition(
        latitude=Decimal("45.000000"), longitude=Decimal("7.000000"), reuse_nearby_site=False
    )
    assert _find_reusable_site(db, pos_no_reuse) is None

    # GPS position picks nearest site within radius.
    near = MagicMock(id=uuid7(), latitude=Decimal("45.000050"), longitude=Decimal("7.000000"))
    far = MagicMock(id=uuid7(), latitude=Decimal("45.005000"), longitude=Decimal("7.000000"))
    db.scalars.return_value = [far, near]
    pos_gps = FieldCapturePosition(
        latitude=Decimal("45.000000"),
        longitude=Decimal("7.000000"),
        coordinate_accuracy_m=Decimal("20.000"),
    )
    assert _find_reusable_site(db, pos_gps) is near

    # Missing explicit provenance_site_id raises 404.
    monkeypatch.setattr(field_captures_service, "get_provenance_site", lambda _db, _id: None)
    req_missing_site = FieldCaptureRequest.model_validate(
        _today_payload(provenance_site_id=str(uuid7()))
    )
    with pytest.raises(FieldCaptureError) as exc_info:
        _resolve_provenance_site(db, req_missing_site, "2026-12-05")
    assert exc_info.value.status == 404


def test_create_field_capture_unit_all_materials_replay_and_conflict(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    actor = AuthenticatedActor(
        user_id=uuid7(),
        login_name="owner",
        display_name="Owner Name",
        owner=True,
        session=MagicMock(),
    )
    source = MagicMock()
    identity = MagicMock(id=uuid7(), scientific_name="Iris pallida", cultivar_name=None)
    resolved = MagicMock(identity=identity, created=True, wfo_linked=False)
    monkeypatch.setattr(field_captures_service, "resolve_identity", lambda *_a: resolved)

    site = SimpleNamespace(id=uuid7(), name="Field site 2026-12-05")
    monkeypatch.setattr(
        field_captures_service, "_resolve_provenance_site", lambda *_a: (site, True)
    )

    acq = MagicMock(id=uuid7(), accession_number="2026-0001")

    def _fake_attach(_db: Any, _kind: Any, record: Any, **_kw: Any) -> None:
        record.acquisition_id = acq.id

    monkeypatch.setattr(acquisitions_service, "attach_on_create", _fake_attach)

    for material, extra in (
        ("seed_lot", {}),
        (
            "vegetative_lot",
            {"material_type": "stem_cutting", "quantity": {"value": 2, "is_approximate": False}},
        ),
        ("plant", {}),
        ("plant_group", {"quantity": {"value": 3, "is_approximate": True}}),
    ):
        db = MagicMock()
        db.scalar.return_value = None
        db.scalars.return_value = []
        db.get.return_value = acq
        fake_rec = MagicMock(id=uuid7(), acquisition_id=None)
        for fn_name in ("create_seed_lot", "create_lot", "create_plant", "create_plant_group"):
            monkeypatch.setattr(field_captures_service, fn_name, lambda *_a, _r=fake_rec, **_kw: _r)

        payload = FieldCaptureRequest.model_validate(_today_payload(material=material, **extra))
        result = create_field_capture(
            db,
            payload,
            idempotency_key="unit-service-key-0123456789",
            actor=actor,
            source=source,
        )
        assert result.record_kind == material
        assert result.replayed is False
        assert result.accession_number == "2026-0001"

    # Replay & conflict branches.
    payload = FieldCaptureRequest.model_validate(_today_payload())
    req_hash = _canonical_request_hash(payload)
    now = datetime.now(UTC)
    existing_ledger = FieldCaptureIdempotency(
        id=uuid7(),
        user_id=actor.user_id,
        idempotency_key="unit-service-key-0123456789",
        request_hash=req_hash,
        response_status=201,
        response_body=FieldCaptureResponse(
            capture_id=uuid7(),
            record_kind="seed_lot",
            record_id=uuid7(),
            identity_id=identity.id,
            identity_display_label="Iris pallida",
            identity_created=True,
            wfo_linked=False,
            provenance_site_id=site.id,
            provenance_site_name=site.name,
            provenance_site_created=True,
            acquisition_id=acq.id,
            accession_number="2026-0001",
            replayed=False,
        ).model_dump(mode="json"),
        record_kind="seed_lot",
        record_id=uuid7(),
        created_at=now,
        expires_at=now + timedelta(days=90),
    )
    db_replay = MagicMock()
    db_replay.scalar.return_value = existing_ledger
    replayed = create_field_capture(
        db_replay,
        payload,
        idempotency_key="unit-service-key-0123456789",
        actor=actor,
        source=source,
    )
    assert replayed.replayed is True

    different_payload = FieldCaptureRequest.model_validate(_today_payload(notes="changed"))
    with pytest.raises(FieldCaptureError) as conflict:
        create_field_capture(
            db_replay,
            different_payload,
            idempotency_key="unit-service-key-0123456789",
            actor=actor,
            source=source,
        )
    assert conflict.value.status == 409


@pytest.mark.anyio
async def test_attach_field_capture_photo_unit_branches(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from starlette.datastructures import Headers

    actor = AuthenticatedActor(
        user_id=uuid7(),
        login_name="owner",
        display_name="Owner",
        owner=True,
        session=MagicMock(),
    )
    storage = AttachmentStorage(tmp_path)
    jpeg = _make_jpeg_with_gps_and_orientation(orientation=6)

    def _upload(data: bytes) -> UploadFile:
        return UploadFile(
            file=BytesIO(data),
            filename="wild.jpg",
            headers=Headers({"content-type": "image/jpeg"}),
        )

    # 404 when capture not found.
    db_missing = MagicMock()
    db_missing.scalar.return_value = None
    with pytest.raises(FieldCaptureError) as not_found:
        await attach_field_capture_photo(
            db_missing, storage, capture_id=uuid7(), actor=actor, upload=_upload(jpeg)
        )
    assert not_found.value.status == 404

    # 404 when ledger row is a draft-create row (record_kind == 'draft').
    now = datetime.now(UTC)
    draft_ledger = FieldCaptureIdempotency(
        id=uuid7(),
        user_id=actor.user_id,
        idempotency_key="draft-ledger-key-0123456789",
        request_hash="0" * 64,
        response_status=201,
        response_body={},
        record_kind="draft",
        record_id=uuid7(),
        created_at=now,
        expires_at=now + timedelta(days=90),
    )
    db_draft_row = MagicMock()
    db_draft_row.scalar.return_value = draft_ledger
    with pytest.raises(FieldCaptureError) as draft_not_found:
        await attach_field_capture_photo(
            db_draft_row, storage, capture_id=draft_ledger.id, actor=actor, upload=_upload(jpeg)
        )
    assert draft_not_found.value.status == 404
    assert draft_not_found.value.code == "field_capture_not_found"

    # 410 when target record deleted.
    row = FieldCaptureIdempotency(
        id=uuid7(),
        user_id=actor.user_id,
        idempotency_key="photo-unit-key-0123456789",
        request_hash="0" * 64,
        response_status=201,
        response_body={},
        record_kind="plant",
        record_id=uuid7(),
        created_at=now,
        expires_at=now + timedelta(days=90),
    )
    db_gone = MagicMock()
    db_gone.scalar.return_value = row
    db_gone.get.return_value = None
    with pytest.raises(FieldCaptureError) as gone:
        await attach_field_capture_photo(
            db_gone, storage, capture_id=row.id, actor=actor, upload=_upload(jpeg)
        )
    assert gone.value.status == 410
    assert gone.value.code == "capture_record_gone"

    # Happy path + replay + 409 conflict.
    from florabase.collection_photos.model import LocalCollectionPhoto

    db_ok = MagicMock()
    db_ok.scalar.return_value = row
    db_ok.get.return_value = MagicMock()
    fake_link = LocalCollectionPhoto(
        id=uuid7(),
        media_asset_id=uuid7(),
        display_order=0,
        plant_id=row.record_id,
        created_at=now,
        updated_at=now,
    )
    monkeypatch.setattr(field_captures_service, "next_order", lambda *_a: 0)
    monkeypatch.setattr(field_captures_service, "create_link", lambda *_a, **_kw: fake_link)
    monkeypatch.setattr(field_captures_service, "set_primary", lambda *_a, **_kw: MagicMock())

    resp1 = await attach_field_capture_photo(
        db_ok, storage, capture_id=row.id, actor=actor, upload=_upload(jpeg)
    )
    assert resp1.id == fake_link.id

    resp2 = await attach_field_capture_photo(
        db_ok, storage, capture_id=row.id, actor=actor, upload=_upload(jpeg)
    )
    assert resp2.id == resp1.id

    with pytest.raises(FieldCaptureError) as photo_conflict:
        await attach_field_capture_photo(
            db_ok,
            storage,
            capture_id=row.id,
            actor=actor,
            upload=_upload(_make_jpeg_with_gps_and_orientation(orientation=1)),
        )
    assert photo_conflict.value.status == 409


def test_draft_schemas_and_data_export_registry() -> None:
    today = datetime.now(UTC).date()
    day_payload = {"precision": "day", "year": today.year, "month": today.month, "day": today.day}

    draft = FieldCaptureDraftCreate.model_validate(
        {
            "captured_on": day_payload,
            "position": {"latitude": "45.123456", "longitude": "7.654321"},
            "notes": "  Ridge\tline\n",
        }
    )
    assert draft.notes == "Ridge\tline"

    with pytest.raises(ValidationError):
        FieldCaptureDraftCreate.model_validate(
            {
                "captured_on": {"precision": "month", "year": today.year, "month": today.month},
            }
        )

    with pytest.raises(ValidationError):
        FieldCaptureDraftCreate.model_validate(
            {
                "captured_on": day_payload,
                "position": {"latitude": "45.0"},
            }
        )

    complete = FieldCaptureDraftCompleteNewRequest.model_validate(
        {
            "material": "plant",
            "identity": {"new": {"scientific_name": "Iris pallida"}},
        }
    )
    assert complete.captured_on is None
    assert complete.position is None

    for target_type in (
        "seed_lot",
        "sowing",
        "plant",
        "plant_group",
        "event",
        "harvest",
        "supplier",
        "vegetative_lot",
        "propagation_attempt",
    ):
        attach = FieldCaptureDraftAttachRequest.model_validate(
            {"target_type": target_type, "target_id": str(uuid7())}
        )
        assert attach.target_type == target_type

    with pytest.raises(ValidationError):
        FieldCaptureDraftAttachRequest.model_validate(
            {"target_type": "order", "target_id": str(uuid7())}
        )

    drafts_export = next(entry for entry in TABLES if entry.table == "field_capture_drafts")
    assert "created_by_user_id" in drafts_export.dropped


def test_draft_api_routing_and_error_mapping(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    actor = AuthenticatedActor(
        user_id=uuid7(),
        login_name="owner",
        display_name="Owner",
        owner=True,
        session=MagicMock(),
    )
    storage = AttachmentStorage(tmp_path)
    app.dependency_overrides[require_csrf] = lambda: actor
    app.dependency_overrides[require_authenticated_actor] = lambda: actor
    app.dependency_overrides[get_database_session] = lambda: MagicMock()
    app.dependency_overrides[source_dependency] = lambda: MagicMock()
    app.dependency_overrides[get_attachment_storage] = lambda: storage

    now = datetime.now(UTC)
    today = now.date()
    draft_id = uuid7()
    record_id = uuid7()
    sample_draft = FieldCaptureDraftResponse(
        id=draft_id,
        status="open",
        captured_on={
            "precision": "day",
            "year": today.year,
            "month": today.month,
            "day": today.day,
        },
        latitude=Decimal("45.100000"),
        longitude=Decimal("7.100000"),
        coordinate_accuracy_m=Decimal("10.000"),
        notes="Note",
        photo_attachment_id=None,
        thumbnail_url=None,
        content_url=None,
        completed_record_kind=None,
        completed_record_id=None,
        replayed=True,
        created_at=now,
        updated_at=now,
    )
    draft_photo = FieldCaptureDraftPhotoResponse(
        draft_id=draft_id,
        attachment_id=uuid7(),
        media_asset_id=uuid7(),
        original_filename="d.jpg",
        media_type="image/jpeg",
        thumbnail_url="/api/v1/media-assets/x/thumbnail",
        content_url="/api/v1/attachments/y/content",
    )
    capture_resp = FieldCaptureResponse(
        capture_id=uuid7(),
        record_kind="plant",
        record_id=record_id,
        identity_id=uuid7(),
        identity_display_label="Iris pallida",
        identity_created=True,
        wfo_linked=False,
        provenance_site_id=None,
        provenance_site_name=None,
        provenance_site_created=False,
        acquisition_id=uuid7(),
        accession_number=None,
        replayed=True,
    )
    local_photo = LocalPhotoResponse(
        id=uuid7(),
        attachment_id=uuid7(),
        media_asset_id=uuid7(),
        display_order=0,
        original_filename="d.jpg",
        media_type="image/jpeg",
        caption=None,
        attribution=None,
        deletion_pending=False,
        content_url="/api/v1/attachments/y/content",
        created_at=now,
        updated_at=now,
    )

    try:
        with TestClient(app) as client:
            monkeypatch.setattr(
                field_captures_api, "create_field_capture_draft", lambda *a, **kw: sample_draft
            )
            r_post = client.post(
                "/api/v1/field-captures/drafts",
                json={"captured_on": _today_payload()["captured_on"]},
                headers={"Idempotency-Key": "unit-draft-key-0123456789"},
            )
            assert r_post.status_code == 201
            assert r_post.headers["idempotency-replayed"] == "true"

            def _raise_conflict(*_a: Any, **_kw: Any) -> Any:
                raise FieldCaptureError(409, "idempotency_key_conflict", "conflict")

            monkeypatch.setattr(field_captures_api, "create_field_capture_draft", _raise_conflict)
            assert (
                client.post(
                    "/api/v1/field-captures/drafts",
                    json={"captured_on": _today_payload()["captured_on"]},
                ).status_code
                == 409
            )

            monkeypatch.setattr(
                field_captures_api,
                "list_field_capture_drafts",
                lambda *a, **kw: FieldCaptureDraftListResponse(items=[sample_draft], total=1),
            )
            assert client.get("/api/v1/field-captures/drafts").json()["total"] == 1

            monkeypatch.setattr(
                field_captures_api, "get_field_capture_draft", lambda *a, **kw: sample_draft
            )
            assert client.get(f"/api/v1/field-captures/drafts/{draft_id}").status_code == 200

            def _raise_not_found(*_a: Any, **_kw: Any) -> Any:
                raise FieldCaptureError(404, "field_capture_draft_not_found", "missing")

            monkeypatch.setattr(field_captures_api, "get_field_capture_draft", _raise_not_found)
            assert client.get(f"/api/v1/field-captures/drafts/{draft_id}").status_code == 404

            async def _ok_draft_photo(*_a: Any, **_kw: Any) -> FieldCaptureDraftPhotoResponse:
                return draft_photo

            monkeypatch.setattr(
                field_captures_api, "attach_field_capture_draft_photo", _ok_draft_photo
            )
            assert (
                client.post(
                    f"/api/v1/field-captures/drafts/{draft_id}/photo",
                    files={"file": ("d.jpg", b"\xff\xd8\xff\xd9", "image/jpeg")},
                ).status_code
                == 201
            )

            async def _bad_draft_photo(*_a: Any, **_kw: Any) -> Any:
                raise AttachmentStorageError("invalid_image", "bad")

            monkeypatch.setattr(
                field_captures_api, "attach_field_capture_draft_photo", _bad_draft_photo
            )
            assert (
                client.post(
                    f"/api/v1/field-captures/drafts/{draft_id}/photo",
                    files={"file": ("d.jpg", b"bad", "image/jpeg")},
                ).status_code
                == 422
            )

            monkeypatch.setattr(
                field_captures_api,
                "complete_field_capture_draft_as_new",
                lambda *a, **kw: capture_resp,
            )
            r_comp = client.post(
                f"/api/v1/field-captures/drafts/{draft_id}/complete-new",
                json={
                    "material": "plant",
                    "identity": {"new": {"scientific_name": "Iris pallida"}},
                },
                headers={"Idempotency-Key": "unit-complete-key-0123456789"},
            )
            assert r_comp.status_code == 201
            assert r_comp.headers["location"] == f"/api/v1/plants/{record_id}"

            monkeypatch.setattr(
                field_captures_api,
                "attach_field_capture_draft",
                lambda *a, **kw: FieldCaptureDraftAttachResponse(
                    draft_id=draft_id,
                    status="completed",
                    target_type="plant",
                    target_id=record_id,
                    photo=local_photo,
                    is_primary=True,
                ),
            )
            assert (
                client.post(
                    f"/api/v1/field-captures/drafts/{draft_id}/attach",
                    json={"target_type": "plant", "target_id": str(record_id)},
                ).status_code
                == 200
            )
            monkeypatch.setattr(
                field_captures_api,
                "attach_field_capture_draft",
                lambda *a, **kw: (_ for _ in ()).throw(
                    CollectionPhotoError("photo_target_not_found", "missing")
                ),
            )
            assert (
                client.post(
                    f"/api/v1/field-captures/drafts/{draft_id}/attach",
                    json={"target_type": "plant", "target_id": str(record_id)},
                ).status_code
                == 409
            )

            monkeypatch.setattr(
                field_captures_api,
                "discard_field_capture_draft",
                lambda *a, **kw: sample_draft.model_copy(update={"status": "discarded"}),
            )
            assert (
                client.post(
                    f"/api/v1/field-captures/drafts/{draft_id}/discard",
                    json={},
                ).status_code
                == 200
            )
            monkeypatch.setattr(field_captures_api, "discard_field_capture_draft", _raise_conflict)
            assert (
                client.post(
                    f"/api/v1/field-captures/drafts/{draft_id}/discard",
                    json={},
                ).status_code
                == 409
            )
    finally:
        for dep in (
            require_csrf,
            require_authenticated_actor,
            get_database_session,
            source_dependency,
            get_attachment_storage,
        ):
            app.dependency_overrides.pop(dep, None)


@pytest.mark.anyio
async def test_draft_service_unit_branches(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from starlette.datastructures import Headers

    from florabase.attachments.model import Attachment, AttachmentState
    from florabase.collection_photos.model import LocalCollectionPhoto, MediaAsset

    actor = AuthenticatedActor(
        user_id=uuid7(),
        login_name="owner",
        display_name="Owner",
        owner=True,
        session=MagicMock(),
    )
    storage = AttachmentStorage(tmp_path)
    today = datetime.now(UTC).date()
    day = {"precision": "day", "year": today.year, "month": today.month, "day": today.day}

    # Create draft + replay.
    db = MagicMock()
    db.scalar.return_value = None
    db.scalars.return_value = []
    draft_payload = FieldCaptureDraftCreate.model_validate(
        {
            "captured_on": day,
            "position": {"latitude": "45.100000", "longitude": "7.100000"},
            "notes": "Slope",
        }
    )
    created = create_field_capture_draft(
        db, draft_payload, idempotency_key="draft-unit-key-0123456789", actor=actor
    )
    assert created.status == "open"
    assert created.replayed is False

    now = datetime.now(UTC)
    existing_ledger = FieldCaptureIdempotency(
        id=uuid7(),
        user_id=actor.user_id,
        idempotency_key="draft-unit-key-0123456789",
        request_hash=field_captures_service._scoped_request_hash("draft-create", draft_payload),
        response_status=201,
        response_body=created.model_dump(mode="json"),
        record_kind="draft",
        record_id=created.id,
        created_at=now,
        expires_at=now + timedelta(days=90),
    )
    db.scalar.return_value = existing_ledger
    replayed = create_field_capture_draft(
        db, draft_payload, idempotency_key="draft-unit-key-0123456789", actor=actor
    )
    assert replayed.replayed is True

    # Draft photo upload, idempotent replay, conflict, not-open.
    jpeg = _make_jpeg_with_gps_and_orientation(orientation=6)

    def _upload(data: bytes) -> UploadFile:
        return UploadFile(
            file=BytesIO(data),
            filename="draft.jpg",
            headers=Headers({"content-type": "image/jpeg"}),
        )

    draft_row = FieldCaptureDraft(
        id=uuid7(),
        created_by_user_id=actor.user_id,
        captured_on_precision="day",
        captured_on_year=today.year,
        captured_on_month=today.month,
        captured_on_day=today.day,
        latitude=Decimal("45.100000"),
        longitude=Decimal("7.100000"),
        status="open",
        created_at=now,
        updated_at=now,
    )
    db_photo = MagicMock()
    db_photo.scalar.side_effect = [draft_row, existing_ledger]
    uploaded = await attach_field_capture_draft_photo(
        db_photo, storage, draft_id=draft_row.id, actor=actor, upload=_upload(jpeg)
    )
    assert draft_row.photo_attachment_id == uploaded.attachment_id

    closed_draft = FieldCaptureDraft(
        id=uuid7(),
        created_by_user_id=actor.user_id,
        captured_on_precision="day",
        captured_on_year=today.year,
        captured_on_month=today.month,
        captured_on_day=today.day,
        status="completed",
        created_at=now,
        updated_at=now,
    )
    db_closed = MagicMock()
    db_closed.scalar.return_value = closed_draft
    with pytest.raises(FieldCaptureError) as err_not_open:
        await attach_field_capture_draft_photo(
            db_closed, storage, draft_id=closed_draft.id, actor=actor, upload=_upload(jpeg)
        )
    assert err_not_open.value.status == 409

    # List & get draft.
    att = Attachment(
        id=uploaded.attachment_id,
        storage_key="objects/aa/" + "0" * 32,
        original_filename="draft.jpg",
        media_type="image/jpeg",
        byte_size=len(jpeg),
        sha256="a" * 64,
        state=AttachmentState.ACTIVE,
    )
    asset = MediaAsset(
        id=uploaded.media_asset_id, kind="local", attachment_id=att.id, state="active"
    )
    db_list = MagicMock()
    db_list.execute.return_value.all.return_value = [(draft_row, att, asset)]
    listed = list_field_capture_drafts(db_list, actor=actor)
    assert listed.total == 1
    assert listed.items[0].thumbnail_url == f"/api/v1/media-assets/{asset.id}/thumbnail"

    db_get = MagicMock()
    db_get.scalar.side_effect = [draft_row, asset]
    db_get.get.return_value = att
    fetched = get_field_capture_draft(db_get, draft_id=draft_row.id, actor=actor)
    assert fetched.id == draft_row.id

    # complete-new unit branch.
    record = SimpleNamespace(id=uuid7())
    comp_resp = FieldCaptureResponse(
        capture_id=uuid7(),
        record_kind="plant",
        record_id=record.id,
        identity_id=uuid7(),
        identity_display_label="Rosa canina",
        identity_created=True,
        wfo_linked=False,
        provenance_site_id=None,
        provenance_site_name=None,
        provenance_site_created=False,
        acquisition_id=uuid7(),
        accession_number=None,
        replayed=False,
    )
    fake_link = LocalCollectionPhoto(
        id=uuid7(),
        media_asset_id=asset.id,
        display_order=0,
        plant_id=record.id,
        created_at=now,
        updated_at=now,
    )
    monkeypatch.setattr(
        field_captures_service, "_execute_field_capture", lambda *_a, **_kw: (comp_resp, record)
    )
    monkeypatch.setattr(field_captures_service, "next_order", lambda *_a: 0)
    monkeypatch.setattr(field_captures_service, "create_link", lambda *_a, **_kw: fake_link)
    monkeypatch.setattr(field_captures_service, "set_primary", lambda *_a, **_kw: MagicMock())

    db_comp = MagicMock()
    db_comp.scalars.return_value = []
    db_comp.scalar.side_effect = [None, draft_row, asset]
    comp_payload = FieldCaptureDraftCompleteNewRequest.model_validate(
        {"material": "plant", "identity": {"new": {"scientific_name": "Rosa canina"}}}
    )
    completed = complete_field_capture_draft_as_new(
        db_comp,
        storage,
        draft_id=draft_row.id,
        payload=comp_payload,
        idempotency_key="unit-comp-draft-0123456789",
        actor=actor,
        source=MagicMock(),
    )
    assert completed.record_id == record.id
    assert draft_row.status == "completed"

    # attach error when draft has no photo + happy attach + discard cleanup.
    draft_no_photo = FieldCaptureDraft(
        id=uuid7(),
        created_by_user_id=actor.user_id,
        captured_on_precision="day",
        captured_on_year=today.year,
        captured_on_month=today.month,
        captured_on_day=today.day,
        status="open",
        photo_attachment_id=None,
        created_at=now,
        updated_at=now,
    )
    db_no_photo = MagicMock()
    db_no_photo.scalar.return_value = draft_no_photo
    with pytest.raises(FieldCaptureError) as err_no_photo:
        attach_field_capture_draft(
            db_no_photo,
            storage,
            draft_id=draft_no_photo.id,
            payload=FieldCaptureDraftAttachRequest.model_validate(
                {"target_type": "plant", "target_id": str(uuid7())}
            ),
            actor=actor,
        )
    assert err_no_photo.value.code == "draft_has_no_photo"

    draft_attach = FieldCaptureDraft(
        id=uuid7(),
        created_by_user_id=actor.user_id,
        captured_on_precision="day",
        captured_on_year=today.year,
        captured_on_month=today.month,
        captured_on_day=today.day,
        status="open",
        photo_attachment_id=att.id,
        created_at=now,
        updated_at=now,
    )
    monkeypatch.setattr(field_captures_service, "lock_target", lambda *_a: None)
    db_att = MagicMock()
    db_att.scalar.side_effect = [draft_attach, att, asset, None]
    attached = attach_field_capture_draft(
        db_att,
        storage,
        draft_id=draft_attach.id,
        payload=FieldCaptureDraftAttachRequest.model_validate(
            {"target_type": "plant", "target_id": str(record.id)}
        ),
        actor=actor,
    )
    assert attached.is_primary is True
    assert draft_attach.status == "completed"

    draft_discard = FieldCaptureDraft(
        id=uuid7(),
        created_by_user_id=actor.user_id,
        captured_on_precision="day",
        captured_on_year=today.year,
        captured_on_month=today.month,
        captured_on_day=today.day,
        status="open",
        photo_attachment_id=att.id,
        created_at=now,
        updated_at=now,
    )
    monkeypatch.setattr(field_captures_service, "attachment_has_photo", lambda *_a: False)
    monkeypatch.setattr(field_captures_service, "delete_thumbnail", lambda *_a: None)
    db_disc = MagicMock()
    db_disc.scalar.side_effect = [draft_discard, 0, 0, asset, att]
    discarded = discard_field_capture_draft(
        db_disc, storage, draft_id=draft_discard.id, actor=actor
    )
    assert discarded.status == "discarded"
    assert discarded.photo_attachment_id is None
