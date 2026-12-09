"""Unit tests for WCVP v2 index columns, upgrade path, profile hashing, and source helpers."""

from __future__ import annotations

import hashlib
import sqlite3
from pathlib import Path

import pytest

from florabase.botanical_profiles.enrichment import wcvp_source_url
from florabase.botanical_profiles.service import hash_profile_text
from florabase.core.config import ReferencesSetupMode, Settings
from florabase.native_range_enrichment import snapshot as wcvp_snapshot
from florabase.native_range_enrichment.snapshot import (
    NAMES_FIELDS,
    build_index,
    check_destination,
)
from florabase.native_range_enrichment.source import (
    LEGACY_SCHEMA_V1,
    SCHEMA,
    Release,
    SourceMetadata,
    SourcePreparingError,
    SourceUnavailableError,
    WcvpSource,
    WcvpVersion,
    is_legacy_v1_index_for_release,
    reviewed_release,
)
from florabase.reference_setup.state import (
    get_runtime_status,
    is_index_ready,
    managed_wcvp_v16_path,
    mark_index_preparing,
    reset_runtime_state,
)
from florabase.reference_setup.worker import provision_index

TEST_TIMESTAMP = "2026-12-05T10:00:00+00:00"


def _row(
    external_id: str,
    name: str,
    *,
    status: str = "Accepted",
    accepted_id: str | None = None,
    powo_id: str = "",
    geographic_area: str = "",
    lifeform_description: str = "",
    climate_description: str = "",
) -> dict[str, str]:
    return dict.fromkeys(NAMES_FIELDS, "") | {
        "plant_name_id": external_id,
        "taxon_name": name,
        "taxon_authors": "Thunb.",
        "taxon_rank": "Species",
        "taxon_status": status,
        "accepted_plant_name_id": accepted_id if accepted_id is not None else external_id,
        "powo_id": powo_id,
        "reviewed": "N",
        "geographic_area": geographic_area,
        "lifeform_description": lifeform_description,
        "climate_description": climate_description,
    }


def _build_legacy_v1_index(
    destination: Path,
    version: WcvpVersion = "16",
    *,
    with_seal: bool = False,
    retrieved_at: str = TEST_TIMESTAMP,
) -> SourceMetadata:
    destination.parent.mkdir(parents=True, exist_ok=True)
    metadata = SourceMetadata.for_release(version, retrieved_at)
    with sqlite3.connect(destination) as conn:
        conn.executescript(
            "CREATE TABLE metadata(payload TEXT NOT NULL);"
            "CREATE TABLE taxa(external_id TEXT PRIMARY KEY, name TEXT NOT NULL, "
            "authorship TEXT NOT NULL,rank TEXT NOT NULL, status TEXT NOT NULL, "
            "accepted_id TEXT NOT NULL, powo_id TEXT NOT NULL,reviewed TEXT NOT NULL, "
            "search_name TEXT NOT NULL COLLATE NOCASE);"
            "CREATE TABLE distributions(locality_id TEXT PRIMARY KEY, "
            "external_id TEXT NOT NULL, payload TEXT NOT NULL);"
        )
        conn.execute("INSERT INTO metadata VALUES (?)", (metadata.model_dump_json(),))
        conn.execute(
            "INSERT INTO taxa VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "2616153",
                "Acer palmatum",
                "Thunb.",
                "Species",
                "Accepted",
                "2616153",
                "927504-1",
                "N",
                "acer palmatum",
            ),
        )
        conn.executescript(
            "CREATE INDEX taxa_search ON taxa(search_name, external_id);"
            "CREATE INDEX distribution_taxon ON distributions(external_id, locality_id);"
        )
    if with_seal:
        with destination.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        seal = destination.with_suffix(".sha256")
        seal.write_text(digest + "\n", encoding="ascii")
        seal.chmod(0o600)
    return metadata


def test_wcvp_v2_index_stores_profile_columns_and_resolves_synonyms(tmp_path: Path) -> None:
    path = tmp_path / "wcvp-v16.sqlite"
    build_index(
        path,
        [
            _row(
                "2616153",
                "Acer palmatum",
                powo_id="927504-1",
                geographic_area="SW. Korea, C. & S. Japan",
                lifeform_description="tree",
                climate_description="temperate",
            ),
            _row(
                "9990001",
                "Acer polymorphum",
                status="Synonym",
                accepted_id="2616153",
                powo_id="9990001-1",
                geographic_area="",
                lifeform_description="",
                climate_description="",
            ),
            _row(
                "2640812",
                "Annona cherimola",
                powo_id="927235-1",
                geographic_area="",
                lifeform_description="",
                climate_description="",
            ),
            _row(
                "9990002",
                "Broken synonym",
                status="Synonym",
                accepted_id="8888888",
            ),
        ],
        [],
        SourceMetadata.for_release("16", TEST_TIMESTAMP),
    )

    with sqlite3.connect(path) as conn:
        actual_schema = set(conn.execute("SELECT type, name, tbl_name, sql FROM sqlite_schema"))
    assert actual_schema == SCHEMA
    assert actual_schema != LEGACY_SCHEMA_V1

    source = WcvpSource(path, "16")
    # Existing Taxon model remains unchanged so Postgres wcvp_links.taxon stays non-stale.
    taxon = source.taxon("2616153")
    assert set(taxon.model_dump(mode="json")) == {
        "external_id",
        "name",
        "authorship",
        "rank",
        "status",
        "accepted_id",
        "accepted_name",
        "powo_id",
        "reviewed",
    }

    metadata, accepted_facts = source.profile_facts("2616153")
    assert metadata.version == "16"
    assert accepted_facts.resolved_via_synonym is False
    assert accepted_facts.resolved_external_id == "2616153"
    assert accepted_facts.geographic_area == "SW. Korea, C. & S. Japan"
    assert accepted_facts.lifeform_description == "tree"
    assert accepted_facts.climate_description == "temperate"

    _, syn_facts = source.profile_facts("9990001")
    assert syn_facts.resolved_via_synonym is True
    assert syn_facts.external_id == "9990001"
    assert syn_facts.resolved_external_id == "2616153"
    assert syn_facts.resolved_name == "Acer palmatum"
    assert syn_facts.resolved_powo_id == "927504-1"
    assert syn_facts.geographic_area == "SW. Korea, C. & S. Japan"
    assert syn_facts.lifeform_description == "tree"
    assert syn_facts.climate_description == "temperate"

    _, empty_facts = source.profile_facts("2640812")
    assert empty_facts.geographic_area == ""
    assert empty_facts.lifeform_description == ""
    assert empty_facts.climate_description == ""

    with pytest.raises(SourceUnavailableError):
        source.profile_facts("9990002")


def test_legacy_v1_index_upgrade_path_for_auto_preparing_and_manual_cli(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    reset_runtime_state()
    state_dir = tmp_path / "reference"
    v16_path = managed_wcvp_v16_path(state_dir)
    _build_legacy_v1_index(v16_path, "16", with_seal=True)

    assert is_legacy_v1_index_for_release(v16_path, "16") is True
    assert is_legacy_v1_index_for_release(v16_path, "15") is False
    assert is_index_ready("wcvp_v16", v16_path, require_seal=True) is False

    settings_auto = Settings(
        database_url="postgresql+psycopg://u:p@203.0.113.10:5432/florabase",
        references_setup=ReferencesSetupMode.AUTO,
        references_state_dir=state_dir,
        wcvp_v16_snapshot_path=None,
        wfo_snapshot_path=None,
    )
    settings_off = Settings(
        database_url="postgresql+psycopg://u:p@203.0.113.10:5432/florabase",
        references_setup=ReferencesSetupMode.OFF,
        references_state_dir=state_dir,
        wcvp_v16_snapshot_path=None,
        wfo_snapshot_path=None,
    )

    # In OFF mode, legacy index reports unavailable (not preparing).
    assert get_runtime_status(settings_off).wcvp_v16.state == "off"
    assert get_runtime_status(settings_off).wcvp_v16.available is False
    with pytest.raises(SourceUnavailableError) as exc_info:
        WcvpSource.from_settings(settings_off, "16").metadata()
    assert not isinstance(exc_info.value, SourcePreparingError)

    # In AUTO mode while worker is rebuilding, legacy index raises SourcePreparingError.
    mark_index_preparing("wcvp_v16")
    try:
        assert get_runtime_status(settings_auto).wcvp_v16.state == "preparing"
        with pytest.raises(SourcePreparingError):
            WcvpSource.from_settings(settings_auto, "16").metadata()
    finally:
        reset_runtime_state()

    # Worker replaces legacy v1 bundle atomically with a sealed v2 index and carries over
    # retrieved_at so existing confirmed links keep matching byte-identical metadata (B1).
    legacy_before = SourceMetadata.for_release("16", TEST_TIMESTAMP)
    captured_retrieved_at: list[str | None] = []

    def _fake_download(
        destination: Path,
        version: WcvpVersion = "16",
        *,
        staging_dir: Path | None = None,
        max_seconds: float = 60.0,
        retrieved_at: str | None = None,
    ) -> None:
        del staging_dir, max_seconds
        captured_retrieved_at.append(retrieved_at)
        assert retrieved_at == TEST_TIMESTAMP
        build_index(
            destination,
            [
                _row(
                    "2616153",
                    "Acer palmatum",
                    powo_id="927504-1",
                    geographic_area="SW. Korea, C. & S. Japan",
                    lifeform_description="tree",
                    climate_description="temperate",
                )
            ],
            [],
            SourceMetadata.for_release(version, retrieved_at),
        )

    monkeypatch.setattr(wcvp_snapshot, "download", _fake_download)
    outcome = provision_index("wcvp_v16", state_dir, required_bytes=0)
    assert outcome.status == "ready"
    assert captured_retrieved_at == [TEST_TIMESTAMP]
    assert is_index_ready("wcvp_v16", v16_path, require_seal=True) is True
    after_meta, facts = WcvpSource.from_settings(settings_auto, "16").profile_facts("2616153")
    assert after_meta.model_dump() == legacy_before.model_dump()
    assert facts.geographic_area == "SW. Korea, C. & S. Japan"


@pytest.mark.parametrize("version", ["15", "16"])
def test_check_destination_allows_in_place_legacy_v1_upgrade_for_same_release_only(
    tmp_path: Path, version: WcvpVersion
) -> None:
    path = tmp_path / f"wcvp-{version}.sqlite"
    _build_legacy_v1_index(path, version)
    meta_same = SourceMetadata.for_release(version, TEST_TIMESTAMP)
    other: WcvpVersion = "15" if version == "16" else "16"
    meta_other = SourceMetadata.for_release(other, TEST_TIMESTAMP)

    # Same release legacy v1 -> allowed to overwrite in place.
    check_destination(path, meta_same)
    build_index(
        path,
        [_row("2616153", "Acer palmatum", geographic_area="SW. Korea, C. & S. Japan")],
        [],
        meta_same,
    )
    assert WcvpSource(path, version).profile_facts("2616153")[1].geographic_area == (
        "SW. Korea, C. & S. Japan"
    )

    # Cross-release legacy v1 -> refused.
    legacy_other = tmp_path / f"legacy-{other}.sqlite"
    _build_legacy_v1_index(legacy_other, other)
    with pytest.raises(ValueError, match="Refusing to overwrite"):
        check_destination(legacy_other, meta_same)

    # Unknown SQLite file -> refused.
    unknown = tmp_path / "unknown.sqlite"
    with sqlite3.connect(unknown) as conn:
        conn.execute("CREATE TABLE other(id INT)")
    with pytest.raises(ValueError, match="Refusing to overwrite"):
        check_destination(unknown, meta_other)


def _make_synthetic_wcvp_zip(
    tmp_path: Path,
    version: WcvpVersion,
    *,
    geographic_area: str = "SW. Korea, C. & S. Japan",
    lifeform: str = "tree",
    climate: str = "temperate",
) -> tuple[Path, Release]:
    import hashlib
    from zipfile import ZipFile

    from florabase.native_range_enrichment.snapshot import DISTRIBUTION_FIELDS
    from florabase.native_range_enrichment.source import Release

    name_row = _row(
        "2616153",
        "Acer palmatum",
        powo_id="927504-1",
        geographic_area=geographic_area,
        lifeform_description=lifeform,
        climate_description=climate,
    )
    names_csv = (
        "|".join(NAMES_FIELDS) + "\n" + "|".join(name_row[field] for field in NAMES_FIELDS) + "\n"
    ).encode("utf-8")
    dist_csv = ("|".join(DISTRIBUTION_FIELDS) + "\n").encode("utf-8")
    readme_bytes = b"synthetic readme"

    archive_path = tmp_path / f"wcvp-{version}.zip"
    with ZipFile(archive_path, "w") as zf:
        zf.writestr("README_WCVP.xlsx", readme_bytes)
        zf.writestr("wcvp_names.csv", names_csv)
        zf.writestr("wcvp_distribution.csv", dist_csv)

    with archive_path.open("rb") as stream:
        checksum = hashlib.file_digest(stream, "sha256").hexdigest()

    base = reviewed_release(version)
    patched = Release(
        version=base.version,
        archive_url=base.archive_url,
        checksum=checksum,
        citation=base.citation,
        member_sizes=(len(readme_bytes), len(names_csv), len(dist_csv)),
        license=base.license,
        doi_url=base.doi_url,
    )
    return archive_path, patched


@pytest.mark.parametrize("version", ["15", "16"])
def test_cli_in_place_legacy_v1_upgrade_preserves_retrieved_at_for_v15_and_v16(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    version: WcvpVersion,
) -> None:
    """F3 + B1: CLI overwrite of a legacy-v1 v15 or v16 index keeps metadata.retrieved_at."""
    import sys
    from types import MappingProxyType

    from florabase.native_range_enrichment import source as wcvp_source_mod

    archive_path, patched_release = _make_synthetic_wcvp_zip(tmp_path, version)
    monkeypatch.setattr(
        wcvp_source_mod,
        "RELEASES",
        MappingProxyType({**wcvp_source_mod.RELEASES, version: patched_release}),
    )

    original_retrieved_at = "2026-01-15T09:30:00+00:00"
    destination = tmp_path / f"wcvp-cli-{version}.sqlite"
    v1_meta = _build_legacy_v1_index(destination, version, retrieved_at=original_retrieved_at)

    # CLI --archive without --retrieved-at succeeds for legacy-v1 in-place upgrade and preserves
    # the original retrieved_at so metadata.model_dump() is byte-identical.
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "snapshot",
            str(destination),
            "--version",
            version,
            "--archive",
            str(archive_path),
        ],
    )
    wcvp_snapshot.main()

    rebuilt_meta, facts = WcvpSource(destination, version).profile_facts("2616153")
    assert rebuilt_meta.model_dump() == v1_meta.model_dump()
    assert rebuilt_meta.retrieved_at == original_retrieved_at
    assert facts.geographic_area == "SW. Korea, C. & S. Japan"

    # Unreadable legacy file falls back to now() in download().
    corrupt = tmp_path / f"corrupt-{version}.sqlite"
    corrupt.write_bytes(b"not a sqlite file")
    assert wcvp_source_mod.read_legacy_v1_metadata(corrupt, version) is None


def test_profile_text_hashing_and_source_url_helpers() -> None:
    assert hash_profile_text(None) is None
    assert hash_profile_text("   \r\n\t ") is None
    h1 = hash_profile_text("  SW. Korea,\r\n C. & S. Japan  ")
    h2 = hash_profile_text("SW. Korea,\n C. & S. Japan")
    assert h1 == h2
    assert h1 is not None
    assert len(h1) == 64

    with pytest.raises(ValueError, match="control characters"):
        hash_profile_text("bad\x00text")

    assert wcvp_source_url("927504-1", reviewed_release("16")) == (
        "https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:927504-1"
    )
    assert wcvp_source_url("", reviewed_release("16")) == "https://doi.org/10.34885/egs6-cp24"
    assert wcvp_source_url("  ", reviewed_release("15")) == "https://doi.org/10.34885/rvc3-4d77"


def test_sync_and_copy_profile_field_attributions_unit() -> None:
    from datetime import UTC, datetime
    from unittest.mock import MagicMock
    from uuid import uuid7

    from florabase.botanical_profiles.model import (
        BotanicalProfileFieldApplication,
        BotanicalProfileFieldAttribution,
    )
    from florabase.botanical_profiles.service import (
        VerbatimAttributionClearError,
        copy_profile_field_attributions_for_merge,
        get_profile_attributions,
        sync_profile_field_attributions,
    )

    identity_id = uuid7()
    app_id = uuid7()
    now = datetime.now(UTC)
    orig_hash = hash_profile_text("SW. Korea, C. & S. Japan")
    assert orig_hash is not None

    app = BotanicalProfileFieldApplication(
        id=app_id,
        botanical_identity_id=identity_id,
        field="origin_distribution",
        provider="wcvp",
        source_record_id="2616153",
        source_version="16",
        source_checksum="d" * 64,
        retrieved_at=now,
        applied_at=now,
        applied_value_hash=orig_hash,
        previous_value_hash=None,
        action="apply",
        licence_label="CC BY 3.0",
        licence_url="https://creativecommons.org/licenses/by/3.0/",
        attribution_text="WCVP citation",
        source_url="https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:927504-1",
        language=None,
    )
    attr = BotanicalProfileFieldAttribution(
        botanical_identity_id=identity_id,
        field="origin_distribution",
        application_id=app_id,
        modified=False,
        updated_at=now,
    )

    db = MagicMock()
    db.execute.return_value.all.return_value = [(attr, app)]
    mapped = get_profile_attributions(db, identity_id)
    assert mapped["origin_distribution"].provider == "wcvp"
    assert mapped["origin_distribution"].modified is False

    # Manual edit flips modified -> True.
    sync_profile_field_attributions(
        db,
        identity_id,
        {
            "description": None,
            "origin_distribution": "Edited text",
            "cultivation": None,
            "uses": None,
            "warnings": None,
        },
        now=now,
    )
    assert attr.modified is True

    # Reverting flips modified -> False.
    sync_profile_field_attributions(
        db,
        identity_id,
        {
            "description": None,
            "origin_distribution": "SW. Korea, C. & S. Japan",
            "cultivation": None,
            "uses": None,
            "warnings": None,
        },
        now=now,
    )
    assert attr.modified is False

    # Verbatim clear raises VerbatimAttributionClearError.
    with pytest.raises(VerbatimAttributionClearError):
        sync_profile_field_attributions(
            db,
            identity_id,
            {
                "description": None,
                "origin_distribution": "SW. Korea, C. & S. Japan",
                "cultivation": None,
                "uses": None,
                "warnings": None,
            },
            clear_attribution_fields=["origin_distribution"],
            now=now,
        )

    # Clear with rewritten text deletes attribution row.
    sync_profile_field_attributions(
        db,
        identity_id,
        {
            "description": None,
            "origin_distribution": "My own wording",
            "cultivation": None,
            "uses": None,
            "warnings": None,
        },
        clear_attribution_fields=["origin_distribution"],
        now=now,
    )
    db.delete.assert_called_once_with(attr)

    # Field set to None deletes attribution row.
    db.delete.reset_mock()
    sync_profile_field_attributions(
        db,
        identity_id,
        {
            "description": None,
            "origin_distribution": None,
            "cultivation": None,
            "uses": None,
            "warnings": None,
        },
        now=now,
    )
    db.delete.assert_called_once_with(attr)

    # Merge copy adds attribution for survivor when absent.
    dup_id, surv_id = uuid7(), uuid7()
    merge_db = MagicMock()
    merge_db.scalars.return_value = [attr]
    merge_db.get.return_value = None
    copy_profile_field_attributions_for_merge(
        merge_db, dup_id, surv_id, ["origin_distribution"], now=now
    )
    merge_db.add.assert_called_once()
    copy_profile_field_attributions_for_merge(merge_db, dup_id, surv_id, [], now=now)


def test_enrichment_preview_apply_and_api_error_mapping_unit(tmp_path: Path) -> None:
    from datetime import UTC, datetime
    from unittest.mock import MagicMock, patch
    from uuid import uuid7

    from fastapi import HTTPException, Response

    from florabase.auth.dependencies import AuthenticatedActor
    from florabase.botanical_identities.model import BotanicalIdentity
    from florabase.botanical_profiles import api as profile_api
    from florabase.botanical_profiles.enrichment import (
        ProfileEnrichmentConflictError,
        ProfileEnrichmentUnavailableError,
        apply_profile_field_enrichment,
        apply_wcvp_origin_distribution_if_empty,
        preview_wcvp_enrichment,
    )
    from florabase.botanical_profiles.model import BotanicalProfile
    from florabase.botanical_profiles.schemas import (
        BotanicalProfilePut,
        ProfileFieldApplyRequest,
    )
    from florabase.botanical_profiles.service import (
        BotanicalIdentityNotFoundError,
        VerbatimAttributionClearError,
    )
    from florabase.native_range_enrichment.model import WcvpLink
    from florabase.native_range_enrichment.service import identity_snapshot

    wcvp_path = tmp_path / "wcvp-v16.sqlite"
    meta = SourceMetadata.for_release("16", TEST_TIMESTAMP)
    build_index(
        wcvp_path,
        [
            _row(
                "2616153",
                "Acer palmatum",
                powo_id="927504-1",
                geographic_area="SW. Korea, C. & S. Japan",
                lifeform_description="tree",
                climate_description="temperate",
            ),
            _row("2640812", "Annona cherimola", powo_id="927235-1", geographic_area=""),
        ],
        [],
        meta,
    )
    src = WcvpSource(wcvp_path, "16")
    missing_src = WcvpSource(tmp_path / "missing.sqlite", "16")
    settings = Settings(
        database_url="postgresql+psycopg://u:p@203.0.113.10:5432/florabase",
        wcvp_v16_snapshot_path=wcvp_path,
        wcvp_v16_require_seal=False,
    )

    ident_id = uuid7()
    now = datetime.now(UTC)
    identity = BotanicalIdentity(
        id=ident_id, scientific_name="Acer palmatum", created_at=now, updated_at=now
    )
    link = WcvpLink(
        identity_id=ident_id,
        version=uuid7(),
        external_id="2616153",
        taxon={},
        source=meta.model_dump(mode="json"),
        identity_snapshot=identity_snapshot(identity),
        confirmed_at=now,
    )

    # Preview missing identity raises BotanicalIdentityNotFoundError.
    db_missing = MagicMock()
    db_missing.get.return_value = None
    with pytest.raises(BotanicalIdentityNotFoundError):
        preview_wcvp_enrichment(db_missing, ident_id, settings, source_override=src)

    # Preview unlinked + unavailable / available.
    db_unlinked = MagicMock()
    db_unlinked.get.side_effect = [identity, None]
    unlinked_res = preview_wcvp_enrichment(
        db_unlinked, ident_id, settings, source_override=missing_src
    )
    assert unlinked_res.available is False
    assert unlinked_res.linked is False

    db_unlinked_ok = MagicMock()
    db_unlinked_ok.get.side_effect = [identity, None]
    unlinked_ok = preview_wcvp_enrichment(db_unlinked_ok, ident_id, settings, source_override=src)
    assert unlinked_ok.available is True
    assert unlinked_ok.linked is False

    # Preview linked + unavailable.
    db_unavail = MagicMock()
    db_unavail.get.side_effect = [identity, link]
    res_unavail = preview_wcvp_enrichment(
        db_unavail, ident_id, settings, source_override=missing_src
    )
    assert res_unavail.available is False
    assert res_unavail.linked is True

    # Preview linked + available with empty profile.
    db_prev = MagicMock()
    db_prev.get.side_effect = [identity, link, None]
    db_prev.execute.return_value.all.return_value = []
    res_prev = preview_wcvp_enrichment(db_prev, ident_id, settings, source_override=src)
    assert res_prev.available is True
    assert res_prev.traits is not None
    assert res_prev.traits.lifeform_description == "tree"
    assert res_prev.origin_distribution is not None
    assert res_prev.origin_distribution.action_required == "apply"

    # Apply validation guards.
    with pytest.raises(ProfileEnrichmentConflictError):
        apply_profile_field_enrichment(
            MagicMock(),
            ident_id,
            ProfileFieldApplyRequest(
                field="description",
                provider="wcvp",
                action="apply",
                expected_current_hash=None,
                expected_link_version=link.version,
                expected_source_record_id="2616153",
                expected_source_checksum=meta.checksum,
            ),
            settings,
            actor_user_id=None,
            source_override=src,
        )

    db_apply_no_id = MagicMock()
    db_apply_no_id.scalar.return_value = None
    with pytest.raises(BotanicalIdentityNotFoundError):
        apply_profile_field_enrichment(
            db_apply_no_id,
            ident_id,
            ProfileFieldApplyRequest(
                field="origin_distribution",
                provider="wcvp",
                action="apply",
                expected_current_hash=None,
                expected_link_version=link.version,
                expected_source_record_id="2616153",
                expected_source_checksum=meta.checksum,
            ),
            settings,
            actor_user_id=None,
            source_override=src,
        )

    db_apply_stale_link = MagicMock()
    db_apply_stale_link.scalar.side_effect = [identity, None]
    db_apply_stale_link.get.return_value = link
    with pytest.raises(ProfileEnrichmentConflictError):
        apply_profile_field_enrichment(
            db_apply_stale_link,
            ident_id,
            ProfileFieldApplyRequest(
                field="origin_distribution",
                provider="wcvp",
                action="apply",
                expected_current_hash=None,
                expected_link_version=uuid7(),
                expected_source_record_id="2616153",
                expected_source_checksum=meta.checksum,
            ),
            settings,
            actor_user_id=None,
            source_override=src,
        )

    db_apply_unavail = MagicMock()
    db_apply_unavail.scalar.side_effect = [identity, None]
    db_apply_unavail.get.return_value = link
    with pytest.raises(ProfileEnrichmentUnavailableError):
        apply_profile_field_enrichment(
            db_apply_unavail,
            ident_id,
            ProfileFieldApplyRequest(
                field="origin_distribution",
                provider="wcvp",
                action="apply",
                expected_current_hash=None,
                expected_link_version=link.version,
                expected_source_record_id="2616153",
                expected_source_checksum=meta.checksum,
            ),
            settings,
            actor_user_id=None,
            source_override=missing_src,
        )

    # Empty-only helper guards.
    db_empty_guard = MagicMock()
    db_empty_guard.scalar.return_value = None
    assert (
        apply_wcvp_origin_distribution_if_empty(db_empty_guard, ident_id, src, actor_user_id=None)
        == "failed"
    )

    db_non_empty = MagicMock()
    db_non_empty.scalar.side_effect = [
        identity,
        BotanicalProfile(botanical_identity_id=ident_id, origin_distribution="Already set"),
    ]
    assert (
        apply_wcvp_origin_distribution_if_empty(db_non_empty, ident_id, src, actor_user_id=None)
        == "skipped_non_empty"
    )

    # API error mapping for PUT 422 verbatim clear, GET enrichment 404, POST apply 404/409/503.
    actor = MagicMock(spec=AuthenticatedActor)
    actor.owner = True
    actor.user_id = uuid7()
    db_api = MagicMock()
    with (
        patch.object(
            profile_api,
            "put_botanical_profile",
            side_effect=VerbatimAttributionClearError("origin_distribution"),
        ),
        pytest.raises(HTTPException) as exc_422,
    ):
        profile_api.put(
            ident_id, BotanicalProfilePut(origin_distribution="x"), Response(), actor, db_api
        )
    assert exc_422.value.status_code == 422

    with (
        patch.object(
            profile_api, "preview_wcvp_enrichment", side_effect=BotanicalIdentityNotFoundError()
        ),
        pytest.raises(HTTPException) as exc_404,
    ):
        profile_api.read_wcvp_enrichment(ident_id, actor, db_api, settings)
    assert exc_404.value.status_code == 404

    req = ProfileFieldApplyRequest(
        field="origin_distribution",
        provider="wcvp",
        action="apply",
        expected_current_hash=None,
        expected_link_version=link.version,
        expected_source_record_id="2616153",
        expected_source_checksum=meta.checksum,
    )
    for err, expected_status in (
        (BotanicalIdentityNotFoundError(), 404),
        (ProfileEnrichmentUnavailableError("preparing", preparing=True), 503),
        (ProfileEnrichmentConflictError("stale"), 409),
    ):
        with (
            patch.object(profile_api, "apply_profile_field_enrichment", side_effect=err),
            pytest.raises(HTTPException) as caught,
        ):
            profile_api.apply_enrichment(ident_id, req, actor, db_api, settings)
        assert caught.value.status_code == expected_status


def test_enrichment_apply_replace_and_empty_fill_success_paths_unit(tmp_path: Path) -> None:
    """Covers the write path, Replace guards, and empty-only fill outcomes without PostgreSQL."""
    from datetime import UTC, datetime
    from unittest.mock import MagicMock, patch
    from uuid import uuid7

    from florabase.botanical_identities.model import BotanicalIdentity
    from florabase.botanical_profiles import enrichment as enrichment_mod
    from florabase.botanical_profiles.enrichment import (
        ProfileEnrichmentConflictError,
        apply_profile_field_enrichment,
        apply_wcvp_origin_distribution_if_empty,
    )
    from florabase.botanical_profiles.model import (
        BotanicalProfile,
        BotanicalProfileFieldAttribution,
    )
    from florabase.botanical_profiles.schemas import ProfileFieldApplyRequest
    from florabase.native_range_enrichment.model import WcvpLink
    from florabase.native_range_enrichment.service import identity_snapshot

    wcvp_path = tmp_path / "wcvp-v16.sqlite"
    meta = SourceMetadata.for_release("16", TEST_TIMESTAMP)
    build_index(
        wcvp_path,
        [
            _row("2616153", "Acer palmatum", powo_id="927504-1", geographic_area="Japan"),
            _row("2640812", "Annona cherimola", powo_id="927235-1", geographic_area=""),
        ],
        [],
        meta,
    )
    src = WcvpSource(wcvp_path, "16")
    settings = Settings(
        database_url="postgresql+psycopg://u:p@203.0.113.10:5432/florabase",
        wcvp_v16_snapshot_path=wcvp_path,
        wcvp_v16_require_seal=False,
    )
    ident_id = uuid7()
    now = datetime.now(UTC)
    identity = BotanicalIdentity(
        id=ident_id, scientific_name="Acer palmatum", created_at=now, updated_at=now
    )

    def make_link(
        external_id: str = "2616153", source: dict[str, object] | None = None
    ) -> WcvpLink:
        return WcvpLink(
            identity_id=ident_id,
            version=uuid7(),
            external_id=external_id,
            taxon={},
            source=meta.model_dump(mode="json") if source is None else source,
            identity_snapshot=identity_snapshot(identity),
            confirmed_at=now,
        )

    def request(
        link: WcvpLink, action: str, current_hash: str | None, record: str = "2616153"
    ) -> ProfileFieldApplyRequest:
        return ProfileFieldApplyRequest.model_validate(
            {
                "field": "origin_distribution",
                "provider": "wcvp",
                "action": action,
                "expected_current_hash": current_hash,
                "expected_link_version": link.version,
                "expected_source_record_id": record,
                "expected_source_checksum": meta.checksum,
            }
        )

    def db_for(link: WcvpLink, profile: BotanicalProfile | None, attr: object = None) -> MagicMock:
        db = MagicMock()
        db.scalar.side_effect = [identity, profile]

        def get(model: object, key: object, **_: object) -> object:
            if model is WcvpLink:
                return link
            if model is BotanicalProfileFieldAttribution:
                return attr
            if model is BotanicalProfile:
                return BotanicalProfile(botanical_identity_id=ident_id)
            return None

        db.get.side_effect = get
        db.execute.return_value.all.return_value = []
        return db

    existing_text = "Somewhere else"
    existing_hash = hash_profile_text(existing_text)

    # The response wrapper is mocked: these cases exercise the write path, not serialisation.
    with (
        patch.object(enrichment_mod, "build_profile_response", return_value=MagicMock()),
        patch.object(enrichment_mod, "ProfileFieldApplyResponse", MagicMock()),
    ):
        # Apply onto an existing empty profile row creates a fresh attribution.
        link = make_link()
        empty_profile = BotanicalProfile(botanical_identity_id=ident_id, origin_distribution=None)
        db = db_for(link, empty_profile)
        apply_profile_field_enrichment(
            db,
            ident_id,
            request(link, "apply", None),
            settings,
            actor_user_id=None,
            source_override=src,
        )
        assert empty_profile.origin_distribution == "Japan"
        assert any(
            isinstance(call.args[0], BotanicalProfileFieldAttribution)
            for call in db.add.call_args_list
        )

        # Apply with no profile row upserts it.
        link = make_link()
        db = db_for(link, None)
        apply_profile_field_enrichment(
            db,
            ident_id,
            request(link, "apply", None),
            settings,
            actor_user_id=None,
            source_override=src,
        )
        assert db.execute.called

        # Replace updates an existing attribution in place and clears ``modified``.
        link = make_link()
        attr = BotanicalProfileFieldAttribution(
            botanical_identity_id=ident_id,
            field="origin_distribution",
            application_id=uuid7(),
            modified=True,
            updated_at=now,
        )
        filled = BotanicalProfile(botanical_identity_id=ident_id, origin_distribution=existing_text)
        db = db_for(link, filled, attr)
        apply_profile_field_enrichment(
            db,
            ident_id,
            request(link, "replace", existing_hash),
            settings,
            actor_user_id=None,
            source_override=src,
        )
        assert filled.origin_distribution == "Japan"
        assert attr.modified is False

    # Conflict guards: stale snapshot, wrong record, stale hash, apply vs replace, empty source.
    guard_cases: list[tuple[WcvpLink, BotanicalProfile | None, str, str | None, str]] = [
        (make_link(source={"stale": True}), None, "apply", None, "2616153"),
        (make_link(), None, "apply", None, "9999999"),
        (make_link(), None, "apply", "0" * 64, "2616153"),
        (
            make_link(),
            BotanicalProfile(botanical_identity_id=ident_id, origin_distribution=existing_text),
            "apply",
            existing_hash,
            "2616153",
        ),
        (make_link(), None, "replace", None, "2616153"),
        (make_link("2640812"), None, "apply", None, "2640812"),
    ]
    for link, profile, action, current, record in guard_cases:
        with pytest.raises(ProfileEnrichmentConflictError):
            apply_profile_field_enrichment(
                db_for(link, profile),
                ident_id,
                request(link, action, current, record),
                settings,
                actor_user_id=None,
                source_override=src,
            )

    # Linked identity whose snapshot no longer matches.
    stale_identity_link = make_link()
    stale_identity_link.identity_snapshot = {"scientific_name": "Other"}
    with pytest.raises(ProfileEnrichmentConflictError):
        apply_profile_field_enrichment(
            db_for(stale_identity_link, None),
            ident_id,
            request(stale_identity_link, "apply", None),
            settings,
            actor_user_id=None,
            source_override=src,
        )

    # Empty-only fill outcomes.
    assert (
        apply_wcvp_origin_distribution_if_empty(
            db_for(make_link(), None), ident_id, src, actor_user_id=None
        )
        == "applied"
    )
    assert (
        apply_wcvp_origin_distribution_if_empty(
            db_for(make_link("2640812"), None), ident_id, src, actor_user_id=None
        )
        == "not_available"
    )
    assert (
        apply_wcvp_origin_distribution_if_empty(
            db_for(make_link(source={"stale": True}), None), ident_id, src, actor_user_id=None
        )
        == "failed"
    )
    assert (
        apply_wcvp_origin_distribution_if_empty(
            db_for(stale_identity_link, None), ident_id, src, actor_user_id=None
        )
        == "failed"
    )
    assert (
        apply_wcvp_origin_distribution_if_empty(
            db_for(make_link(), None),
            ident_id,
            WcvpSource(tmp_path / "missing.sqlite", "16"),
            actor_user_id=None,
        )
        == "failed"
    )
