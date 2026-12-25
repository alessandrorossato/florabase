from datetime import UTC, date, datetime
from uuid import uuid7

import pytest
from sqlalchemy import Connection, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

import florabase.main  # noqa: F401
from florabase.botanical_identities.model import (
    BotanicalIdentity,
    BotanicalIdentityReconciliation,
)
from florabase.botanical_identities.reconciliation import merge_duplicate_identity
from florabase.botanical_identities.schemas import DuplicateIdentityMergeWrite
from florabase.botanical_identities.service import (
    BotanicalIdentityCoverReferencedError,
    BotanicalIdentityReferencedError,
    delete_botanical_identity,
    inspect_botanical_identity_usage,
)
from florabase.botanical_profiles.model import (
    BotanicalProfile,
    BotanicalProfileFieldApplication,
    BotanicalProfileFieldAttribution,
)
from florabase.collection_photos.model import BotanicalIdentityCoverImage, MediaAsset
from florabase.crosses.model import ExternalParent
from florabase.cuttings.model import VegetativeLot
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.external_botany.model import ExternalTaxonLink
from florabase.identifications.model import Identification
from florabase.native_range_enrichment.model import (
    NativeRangeApplication,
    NativeRangeProposal,
    WcvpLink,
)
from florabase.plants.model import Plant, PlantGroup
from florabase.schedule.model import ScheduledActivity
from florabase.seed_lots.model import SeedLot
from florabase.taxonomy.model import WfoLink

pytestmark = pytest.mark.integration


def _session(connection: Connection) -> Session:
    return Session(bind=connection, join_transaction_mode="create_savepoint")


def _new_identity(
    database: Session, scientific_name: str, cultivar_name: str | None = None
) -> BotanicalIdentity:
    now = datetime.now(UTC)
    row = BotanicalIdentity(
        id=uuid7(),
        scientific_name=scientific_name,
        cultivar_name=cultivar_name,
        created_at=now,
        updated_at=now,
    )
    database.add(row)
    database.flush()
    return row


def _attach_enrichment_evidence(database: Session, identity: BotanicalIdentity) -> None:
    now = datetime.now(UTC)
    profile = BotanicalProfile(botanical_identity_id=identity.id, description="Annual herb")
    database.add(profile)
    database.flush()

    proposal = NativeRangeProposal(
        id=uuid7(),
        identity_id=identity.id,
        created_at=now,
        evidence={"format_version": "1", "source": "wcvp", "version": "16"},
    )
    database.add(proposal)
    database.flush()

    nr_app = NativeRangeApplication(
        proposal_id=proposal.id,
        identity_id=identity.id,
        applied_at=now,
        evidence={"source": "wcvp", "version": "16"},
    )
    database.add(nr_app)

    pf_app = BotanicalProfileFieldApplication(
        id=uuid7(),
        botanical_identity_id=identity.id,
        field="description",
        provider="wcvp",
        source_record_id="12345",
        source_version="16",
        retrieved_at=now,
        applied_at=now,
        applied_value_hash="a" * 64,
        action="apply",
        licence_label="CC BY 3.0",
        licence_url="https://creativecommons.org/licenses/by/3.0/",
        attribution_text="WCVP v16",
    )
    database.add(pf_app)
    database.flush()

    database.add(
        BotanicalProfileFieldAttribution(
            botanical_identity_id=identity.id,
            field="description",
            application_id=pf_app.id,
            modified=False,
            updated_at=now,
        )
    )
    database.add(
        EnrichmentSourceState(
            identity_id=identity.id,
            source_key="wcvp",
            status="linked",
            checked_at=now,
        )
    )
    database.add(
        WfoLink(
            identity_id=identity.id,
            external_id="wfo-0000511076",
            version=uuid7(),
            confirmed_at=now,
            evidence={"method": "auto"},
        )
    )
    database.add(
        WcvpLink(
            identity_id=identity.id,
            external_id="2609551",
            version=uuid7(),
            confirmed_at=now,
            source={"version": "16", "checksum": "abc"},
            taxon={
                "external_id": "2609551",
                "name": identity.scientific_name,
                "status": "Accepted",
            },
            identity_snapshot={"scientific_name": identity.scientific_name},
        )
    )
    database.add(
        ExternalTaxonLink(
            identity_scientific_name=identity.scientific_name,
            id=uuid7(),
            botanical_identity_id=identity.id,
            provider="gbif",
            external_id="3152707",
            scientific_name=identity.scientific_name,
            taxonomic_status="ACCEPTED",
            linked_at=now,
            last_refreshed_at=now,
            last_refresh_attempt_at=now,
        )
    )
    database.flush()


def test_enrichment_only_identity_auto_purges_and_preserves_trigger_guards(
    database_connection: Connection,
) -> None:
    database = _session(database_connection)
    victim = _new_identity(database, "Abelmoschus esculentus L. 'Okra Burgundy'")
    bystander = _new_identity(database, "Abelmoschus esculentus", "Okra Burgundy")
    _attach_enrichment_evidence(database, victim)
    _attach_enrichment_evidence(database, bystander)

    # Trigger still blocks direct UPDATE and unscoped/mismatched DELETE.
    with pytest.raises(DBAPIError), database.begin_nested():
        database.execute(
            text("DELETE FROM native_range_applications WHERE identity_id = :id"),
            {"id": str(victim.id)},
        )
    with database.begin_nested():
        database.execute(
            text("SELECT set_config('florabase.allow_identity_evidence_purge', :id, true)"),
            {"id": str(bystander.id)},
        )
        with pytest.raises(DBAPIError), database.begin_nested():
            database.execute(
                text("DELETE FROM native_range_applications WHERE identity_id = :id"),
                {"id": str(victim.id)},
            )
    with database.begin_nested():
        database.execute(
            text("SELECT set_config('florabase.allow_identity_evidence_purge', :id, true)"),
            {"id": str(victim.id)},
        )
        with pytest.raises(DBAPIError), database.begin_nested():
            database.execute(
                text(
                    "UPDATE native_range_applications "
                    "SET applied_at = now() WHERE identity_id = :id"
                ),
                {"id": str(victim.id)},
            )
        with pytest.raises(DBAPIError), database.begin_nested():
            database.execute(
                text(
                    "UPDATE botanical_profile_field_applications "
                    "SET attribution_text = 'tampered' WHERE botanical_identity_id = :id"
                ),
                {"id": str(victim.id)},
            )
        database.execute(
            text("SELECT set_config('florabase.allow_identity_evidence_purge', '', true)")
        )

    usage = inspect_botanical_identity_usage(database, victim.id)
    assert usage.can_delete is True
    assert usage.can_delete_if_cover_removed is False
    assert [g.kind for g in usage.groups] == ["enrichment_evidence"]
    assert usage.groups[0].category == "enrichment"
    assert usage.groups[0].disposition == "auto_purge"
    assert usage.groups[0].count == 6
    assert [c.id for c in usage.merge_candidates] == [bystander.id]
    assert usage.merge_candidates[0].match_rank == "exact_name_and_cultivar"

    delete_botanical_identity(database, victim)

    # GUC is cleared immediately after purge.
    guc_val = database.scalar(
        text("SELECT current_setting('florabase.allow_identity_evidence_purge', true)")
    )
    assert guc_val == ""

    assert database.get(BotanicalIdentity, victim.id) is None
    # Bystander provenance is completely untouched.
    assert (
        database.scalar(
            select(NativeRangeApplication.proposal_id).where(
                NativeRangeApplication.identity_id == bystander.id
            )
        )
        is not None
    )
    assert (
        database.scalar(
            select(BotanicalProfileFieldApplication.id).where(
                BotanicalProfileFieldApplication.botanical_identity_id == bystander.id
            )
        )
        is not None
    )


def test_cover_image_blocks_by_default_and_removes_atomically_when_opted_in(
    database_connection: Connection,
) -> None:
    database = _session(database_connection)
    now = datetime.now(UTC)
    identity = _new_identity(database, "Salvia divinorum")
    asset = MediaAsset(
        id=uuid7(),
        kind="external",
        state="active",
        image_url="https://example.org/salvia.jpg",
        source_url="https://example.org/salvia",
        attribution="Test Photographer",
        created_at=now,
        updated_at=now,
    )
    database.add(asset)
    database.flush()
    database.add(
        BotanicalIdentityCoverImage(
            id=uuid7(),
            botanical_identity_id=identity.id,
            source_mode="external",
            media_asset_id=asset.id,
            created_at=now,
            updated_at=now,
        )
    )
    database.flush()

    usage = inspect_botanical_identity_usage(database, identity.id)
    assert usage.can_delete is False
    assert usage.can_delete_if_cover_removed is True
    assert [(g.kind, g.category, g.disposition, g.count) for g in usage.groups] == [
        ("cover_image", "media", "remove_on_confirm", 1)
    ]

    with pytest.raises(BotanicalIdentityCoverReferencedError) as exc:
        delete_botanical_identity(database, identity, remove_cover=False)
    assert [(b.kind, b.category, b.count) for b in exc.value.blockers] == [
        ("cover_image", "media", 1)
    ]

    delete_botanical_identity(database, identity, remove_cover=True)
    assert database.get(BotanicalIdentity, identity.id) is None
    # MediaAsset stays in the library.
    assert database.get(MediaAsset, asset.id) is not None


def test_collection_blockers_including_external_parents_and_merge_repoint(
    database_connection: Connection,
) -> None:
    database = _session(database_connection)
    now = datetime.now(UTC)
    identity = _new_identity(database, "Capsicum annuum")
    survivor = _new_identity(database, "Capsicum baccatum")

    # Discarded seed lot still blocks because FK is RESTRICT.
    seed_lot = SeedLot(
        id=uuid7(),
        botanical_identity_id=identity.id,
        label="Old lot",
        lifecycle="discarded",
        created_at=now,
        updated_at=now,
    )
    plant = Plant(
        id=uuid7(),
        botanical_identity_id=identity.id,
        label="Plant 1",
        direct_origin_kind="unknown",
        created_at=now,
        updated_at=now,
    )
    group = PlantGroup(
        id=uuid7(),
        botanical_identity_id=identity.id,
        label="Tray 1",
        direct_origin_kind="unknown",
        quantity_value=3,
        quantity_is_approximate=False,
        created_at=now,
        updated_at=now,
    )
    cutting = VegetativeLot(
        id=uuid7(),
        botanical_identity_id=identity.id,
        label="Cut 1",
        material_type="stem_cutting",
        source_kind="unknown",
        created_at=now,
        updated_at=now,
    )
    activity = ScheduledActivity(
        id=uuid7(),
        activity_kind="inspect",
        title="Inspect peppers",
        due_on=date(2026, 12, 25),
        botanical_identity_id=identity.id,
        created_at=now,
        updated_at=now,
    )
    ext_parent = ExternalParent(
        id=uuid7(),
        name="Donor A",
        botanical_identity_id=identity.id,
        created_at=now,
        updated_at=now,
    )
    database.add_all([seed_lot, plant, group, cutting, activity, ext_parent])
    database.flush()

    ident_row = Identification(
        id=uuid7(),
        plant_id=plant.id,
        botanical_identity_id=identity.id,
        basis="morphology",
        created_at=now,
    )
    database.add(ident_row)
    database.flush()

    usage = inspect_botanical_identity_usage(database, identity.id)
    assert usage.can_delete is False
    kinds = {g.kind: g for g in usage.groups}
    assert set(kinds) == {
        "seed_lots",
        "plants",
        "plant_groups",
        "vegetative_lots",
        "identifications",
        "scheduled_activities",
        "external_parents",
    }
    assert kinds["external_parents"].items[0].display_label == "Donor A"
    assert kinds["external_parents"].items[0].link_path == "#/crosses"
    assert kinds["identifications"].items[0].link_path == f"#/plants/{plant.id}"

    with pytest.raises(BotanicalIdentityReferencedError) as exc:
        delete_botanical_identity(database, identity)
    assert {b.kind for b in exc.value.blockers} == set(kinds)

    # Merge repoints ExternalParent along with all other collection records (R4a).
    merge_duplicate_identity(
        database,
        identity.id,
        DuplicateIdentityMergeWrite(
            survivor_identity_id=survivor.id,
            duplicate_updated_at=identity.updated_at,
            survivor_updated_at=survivor.updated_at,
        ),
    )
    database.refresh(ext_parent)
    assert ext_parent.botanical_identity_id == survivor.id

    rec = database.scalar(
        select(BotanicalIdentityReconciliation).where(
            BotanicalIdentityReconciliation.duplicate_identity_id == identity.id
        )
    )
    assert rec is not None
    repointed = rec.evidence["repointed_records"]
    assert isinstance(repointed, dict)
    assert repointed["external_parent_ids"] == [str(ext_parent.id)]

    # Both tombstone and survivor remain blocked by history rows (R2).
    tombstone_usage = inspect_botanical_identity_usage(database, identity.id)
    assert tombstone_usage.can_delete is False
    assert tombstone_usage.can_merge is False
    assert tombstone_usage.merged_into is not None
    assert tombstone_usage.merged_into.id == survivor.id
    tombstone_kinds = {g.kind for g in tombstone_usage.groups}
    assert {"merged_into", "reconciliation_history", "historical_names_origin"}.issubset(
        tombstone_kinds
    )
    with pytest.raises(BotanicalIdentityReferencedError):
        delete_botanical_identity(database, identity)

    survivor_usage = inspect_botanical_identity_usage(database, survivor.id)
    assert "merged_identities" in {g.kind for g in survivor_usage.groups}


def test_usage_caps_items_at_50_with_truncated_flag(database_connection: Connection) -> None:
    database = _session(database_connection)
    now = datetime.now(UTC)
    identity = _new_identity(database, "Solanum lycopersicum")
    database.add_all(
        [
            SeedLot(
                id=uuid7(),
                botanical_identity_id=identity.id,
                label=f"Lot {i}",
                created_at=now,
                updated_at=now,
            )
            for i in range(53)
        ]
    )
    database.flush()

    usage = inspect_botanical_identity_usage(database, identity.id)
    seed_group = next(g for g in usage.groups if g.kind == "seed_lots")
    assert seed_group.count == 53
    assert len(seed_group.items) == 50
    assert seed_group.truncated is True
