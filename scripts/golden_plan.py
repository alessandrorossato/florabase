"""TEST-DATA-003 golden dataset plan: pure, seeded and stdlib only; performs no database access."""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import sys
from collections import Counter
from collections.abc import Callable
from datetime import date, timedelta
from pathlib import Path
from typing import Any

MANIFEST = Path(__file__).resolve().parent / "fixtures" / "golden" / "scenarios.json"
COVERAGE = MANIFEST.parent / "COVERAGE.md"
NOTE = "Synthetic golden test dataset; invented long names and no real botanical evidence."
Payload = dict[str, Any]


class PlanError(RuntimeError):
    pass


def load_manifest() -> dict[str, Any]:
    manifest: dict[str, Any] = json.loads(MANIFEST.read_text())
    return manifest


def ref(key: str) -> dict[str, str]:
    return {"$ref": key}


def day(value: date) -> dict[str, int | str]:
    return {"precision": "day", "year": value.year, "month": value.month, "day": value.day}


def month(year_value: int, value: int) -> dict[str, int | str]:
    return {"precision": "month", "year": year_value, "month": value}


def year(value: int) -> dict[str, int | str]:
    return {"precision": "year", "year": value}


def seeds(value: int | str, *, approximate: bool = False) -> Payload:
    return {"kind": "seed_count", "value": str(value), "is_approximate": approximate}


def weight(value: str, unit: str, *, approximate: bool = False) -> Payload:
    return {"kind": "weight", "value": value, "unit": unit, "is_approximate": approximate}


def items(value: int | str, *, approximate: bool = False) -> Payload:
    return {"kind": "item_count", "value": str(value), "is_approximate": approximate}


def group_count(value: int, *, approximate: bool = False) -> Payload:
    return {"value": value, "is_approximate": approximate}


def cutting_qty(value: int, *, approximate: bool = False) -> Payload:
    return {"value": value, "is_approximate": approximate}


class Scenario:
    """Nodes of one scenario; its RNG is independent, so adding a scenario shifts no other."""

    def __init__(self, identifier: str, seed: int, anchor: date, volume: int) -> None:
        self.id = identifier
        self.random = random.Random(f"{seed}:{identifier}")
        self.anchor = anchor
        self.volume = volume
        self.nodes: list[Payload] = []

    def key(self, kind: str, local: str) -> str:
        return f"{kind}:{self.id}/{local}"

    def add(self, kind: str, local: str, payload: Payload, *, record: str | None = None) -> str:
        """`record` names the model prefix when an operation differs from what it creates."""
        key = self.key(record or kind, local)
        self.nodes.append({"key": key, "kind": kind, "scenario": self.id, "payload": payload})
        return key

    def relative(self, days: int) -> str:
        return (self.anchor + timedelta(days=days)).isoformat()


SCENARIOS: dict[str, Callable[[Scenario], None]] = {}


def scenario(identifier: str) -> Callable[[Callable[[Scenario], None]], Callable[[Scenario], None]]:
    def register(function: Callable[[Scenario], None]) -> Callable[[Scenario], None]:
        SCENARIOS[identifier] = function
        return function

    return register


# Shared synthetic reference records; every later scenario may depend on these stable keys.
BASE_OWNER = "owner:base-reference/owner"
BASE_SYNTHOFLORA = "identity:base-reference/synthoflora"
BASE_XYLOBRYON = "identity:base-reference/xylobryon"
BASE_PSEUDOCARPA = "identity:base-reference/pseudocarpa"
BASE_FICTIPHYLUM = "identity:base-reference/fictiphylum"
BASE_SUPPLIER = "supplier:base-reference/primary-nursery"
BASE_ROOT_LOC = "location:base-reference/root"
BASE_SHELF = "location:base-reference/seed-vault"
BASE_BENCH = "location:base-reference/propagation-bench"
BASE_PLACE = "place:base-reference/locality"
BASE_SITE = "site:base-reference/mapped"

# Fabricated WFO taxonomy hierarchy over invented synthetic taxa (zero real WFO release rows).
WFO_ROOT, WFO_CODE = "wfo-4100001250", "wfo-9971000003"
WFO_NAMES: tuple[tuple[str, str, str, str | None], ...] = (
    (WFO_ROOT, "Plantae", "kingdom", WFO_CODE),
    ("wfo-7000000110", "Synthofloraceae", "family", WFO_ROOT),
    ("wfo-7000000120", "Xylobryaceae", "family", WFO_ROOT),
    ("wfo-7000000130", "Pseudocarpaceae", "family", WFO_ROOT),
    ("wfo-4000000111", "Synthoflora", "genus", "wfo-7000000110"),
    ("wfo-4000000121", "Xylobryon", "genus", "wfo-7000000120"),
    ("wfo-4000000131", "Pseudocarpa", "genus", "wfo-7000000130"),
    ("wfo-5000000131", "Pseudocarpa sect. Hyperboreales", "section", "wfo-4000000131"),
    ("wfo-0000001101", "Synthoflora longipetala", "species", "wfo-4000000111"),
    ("wfo-0000001102", "Xylobryon quadrifoliolatum", "species", "wfo-4000000121"),
    ("wfo-0000001103", "Pseudocarpa hyperborea", "species", "wfo-5000000131"),
    ("wfo-0000001201", "Vetustiflora longipetala", "species", None),
    ("wfo-0000001202", "Paleobryon quadrifoliolatum", "species", None),
    ("wfo-0000001301", "Incertanomen unplacedensis", "species", None),
)
WFO_SYNONYMS = {
    "wfo-0000001201": "wfo-0000001101",
    "wfo-0000001202": "wfo-0000001102",
}


ALL_SCOPES = [
    "plants",
    "sowings",
    "seed_lots",
    "harvest_inventory",
    "vegetative_lots",
    "propagation_attempts",
]


def wcvp_name(
    identifier: str,
    name: str,
    *,
    status: str = "Accepted",
    accepted: str | None = None,
    geographic_area: str = "",
    lifeform: str = "",
    climate: str = "",
) -> Payload:
    return {
        "plant_name_id": identifier,
        "powo_id": f"urn:lsid:ipni.org:names:990{identifier}-1",
        "taxon_name": name,
        "taxon_authors": "Synth. & Test.",
        "taxon_rank": "Species",
        "taxon_status": status,
        "accepted_plant_name_id": accepted or identifier,
        "geographic_area": geographic_area,
        "lifeform_description": lifeform,
        "climate_description": climate,
    }


def wcvp_rows(identifier: str, cases: tuple[tuple[str, str, str, str], ...]) -> list[Payload]:
    return [
        {
            "plant_locality_id": f"{identifier}-{index}",
            "plant_name_id": identifier,
            "area_code_l3": code,
            "introduced": introduced,
            "extinct": extinct,
            "location_doubtful": doubtful,
        }
        for index, (code, introduced, extinct, doubtful) in enumerate(cases)
    ]


@scenario("base-reference")
def base_reference(s: Scenario) -> None:
    s.add(
        "owner",
        "owner",
        {"login_name": "golden-owner", "display_name": "Golden Synthetic Owner"},
    )
    s.add(
        "settings",
        "defaults",
        {
            "accession_template": "SYN-{year}-{seq:04}",
            "default_currency": "EUR",
            "growing_season_months": [3, 4, 5, 6, 7, 8, 9, 10],
            "schedule_done_records_journal": True,
        },
        record="op",
    )
    for local, name, cultivar, common in (
        (
            "synthoflora",
            "Synthoflora longipetala",
            "Grandiflora Superelongata Testing Selection",
            "Golden — Long-Petaled Synthoflora (Synthetic Reference)",
        ),
        (
            "xylobryon",
            "Xylobryon quadrifoliolatum",
            None,
            "Golden — Four-Leaved Woody Xylobryon",
        ),
        (
            "pseudocarpa",
            "Pseudocarpa hyperborea",
            "Subarctic Montane Provenance Form",
            "Golden — Hyperborean False-Fruit Shrub",
        ),
        (
            "fictiphylum",
            "Fictiphylum microcarpon",
            None,
            "Golden — Micro-Fruited Fictiphylum — Échantillon d'hiver",
        ),
    ):
        s.add(
            "identity",
            local,
            {"scientific_name": name, "cultivar_name": cultivar, "common_name": common},
        )
    place = s.add(
        "place",
        "locality",
        {
            "name": "Golden Synthetic Upper Alpine Testing Ridge Locality",
            "parent_id": ref("country:IT"),
            "place_type": "locality",
        },
    )
    s.add(
        "supplier",
        "primary-nursery",
        {
            "name": "Golden — Consolidated Synthetic Botanical Propagators & Seed Collective Ltd.",
            "kind": "seller",
            "geographic_place_id": ref(place),
            "website": "https://synthetic-nursery.example.invalid/catalog",
            "notes": NOTE,
        },
    )
    root = s.add(
        "location",
        "root",
        {
            "name": "Golden — Main Synthetic Botanical Research Glasshouse Complex",
            "parent_id": None,
        },
    )
    s.add(
        "location",
        "seed-vault",
        {
            "name": "Golden — Cold-Stratification Dry Seed Archive Vault Shelf 01",
            "parent_id": ref(root),
        },
    )
    s.add(
        "location",
        "propagation-bench",
        {
            "name": "Golden — Heated Mist Propagation & Overwintering Bench North-East",
            "parent_id": ref(root),
            "usage_scopes": ALL_SCOPES,
        },
    )
    s.add(
        "site",
        "mapped",
        {
            "name": "Golden — Fabricated Reference Alpine Outcrop Station Alpha-01",
            "geographic_place_id": ref(place),
            "latitude": "45.100000",
            "longitude": "11.200000",
            "coordinate_accuracy_m": "25",
            "notes": NOTE,
        },
    )


@scenario("identities-and-boundaries")
def identities_and_boundaries(s: Scenario) -> None:
    s.add(
        "identity",
        "sparse",
        {"scientific_name": "Nomenclatura perlongissima-verificata"},
    )
    hybrid = s.add(
        "identity",
        "hybrid-unicode",
        {
            "scientific_name": "Aureliopsis × grandidentata",
            "cultivar_name": "Étoile d'Or — 植物試験標本",
            "common_name": "Golden — Hybrid Aureliopsis — 植物試験標本 — Prüfmuster Überhang",
        },
    )
    long_cultivar = s.add(
        "identity",
        "long-cultivar",
        {
            "scientific_name": "Vexillaria longicaudata",
            "cultivar_name": (
                "Extraordinarily Long Synthetic Cultivar Designation For UI Wrapping "
                "And Card Overflow Verification Narrow Viewport No 01"
            ),
            "common_name": "Golden — Vexillaria — عينة نباتية طويلة جدا للاختبار",
        },
    )
    s.add(
        "identity",
        "sibling-cultivar",
        {
            "scientific_name": "Vexillaria longicaudata",
            "cultivar_name": "Compacta Variegata Second Sister Cultivar",
            "common_name": "Golden — Sister Cultivar of Vexillaria longicaudata",
        },
    )
    corrected = s.add(
        "identity",
        "corrected-taxon",
        {
            "scientific_name": "Obsoletiflora temporalis",
            "common_name": "Golden — Renamed Synthetic Species Specimen",
        },
    )
    s.add(
        "correct_name",
        "accepted-correction",
        {
            "identity_id": ref(corrected),
            "scientific_name": "Testobotanica chrysanthoides",
            "accepted_authorship": "Synth. & Verif.",
            "source_provider": "operator",
            "notes": (
                "Synthetic monograph revision transferring Obsoletiflora temporalis "
                "into Testobotanica chrysanthoides with retained former name."
            ),
        },
        record="op",
    )
    s.add(
        "identity_notes",
        "synthoflora-notes",
        {
            "identity_id": ref(BASE_SYNTHOFLORA),
            "text": (
                "Synthetic cultivation & verification dossier for Synthoflora longipetala.\n\n"
                "- Cold stratification: 6 weeks at 4 °C in damp perlite.\n"
                "- Unicode check: Échantillon d'hiver / 植物試験 / عينة نباتية.\n"
                f"- {NOTE}"
            ),
            "expected_updated_at": None,
        },
        record="op",
    )
    s.add(
        "identity_notes",
        "hybrid-notes",
        {
            "identity_id": ref(hybrid),
            "text": "Synthetic hybrid notes confirming sterile pollen and vigorous clonal rooting.",
            "expected_updated_at": None,
        },
        record="op",
    )
    # Give the long-cultivar identity a rich manually-authored profile + custom native range.
    s.add(
        "profile",
        "long-cultivar",
        {
            "identity_id": ref(long_cultivar),
            "description": (
                f"{NOTE} Evergreen synthetic shrub with dramatically elongated bracts "
                "used to test multiline profile layout, truncation, and RTL rendering."
            ),
            "origin_distribution": "Fabricated trans-meridian synthetic test range.",
            "cultivation": "Bright filtered light, gritty synthetic mineral substrate, moderate water.",
            "uses": "UI layout, search, export and offline-pack verification fixture.",
            "warnings": "Synthetic warning text for testing cautionary callout rendering.",
        },
    )
    s.add(
        "range",
        "long-cultivar-it",
        {"identity_id": ref(long_cultivar), "place_id": ref("country:IT")},
    )
    s.add(
        "range",
        "long-cultivar-custom",
        {"identity_id": ref(long_cultivar), "place_id": ref(BASE_PLACE)},
    )


@scenario("taxonomy-enrichment-and-articles")
def taxonomy_enrichment_and_articles(s: Scenario) -> None:
    s.add(
        "taxonomy_source",
        "wfo-index",
        {
            "retrieved_at": f"{s.anchor.isoformat()}T00:00:00+00:00",
            "names": [
                {"ID": key, "scientificName": name, "authorship": "Synth.", "rank": rank}
                for key, name, rank, _ in WFO_NAMES
            ],
            "concepts": [
                {"ID": key, "nameID": key, "parentID": parent}
                for key, _, _, parent in WFO_NAMES
                if parent
            ],
            "synonyms": [
                {"ID": f"{name}-2026-06", "nameID": name, "taxonID": accepted}
                for name, accepted in WFO_SYNONYMS.items()
            ],
        },
        record="op",
    )
    mixed_wcvp = (
        ("BOL", "0", "0", "0"),
        ("PER", "0", "0", "0"),
        ("ITA", "0", "0", "0"),
        ("CZE", "0", "0", "0"),
        ("BUL", "1", "0", "0"),
        ("HUN", "0", "1", "0"),
        ("THA", "0", "0", "1"),
        ("XXX", "0", "0", "0"),
    )
    for version in ("15", "16"):
        s.add(
            "wcvp_source",
            f"wcvp-index-{version}",
            {
                "version": version,
                "retrieved_at": f"{s.anchor.isoformat()}T00:00:00+00:00",
                "names": [
                    wcvp_name(
                        "2001",
                        "Synthoflora longipetala",
                        geographic_area="Bolivia, Peru, Italy to Czechia (Synthetic WCVP)",
                        lifeform="subshrub",
                        climate="temperate",
                    ),
                    wcvp_name(
                        "2002",
                        "Xylobryon quadrifoliolatum",
                        geographic_area="Uruguay to Paraguay (Synthetic WCVP)",
                        lifeform="shrub",
                        climate="subtropical",
                    ),
                    wcvp_name(
                        "2003",
                        "Pseudocarpa hyperborea",
                        geographic_area="Oman to Vietnam (Synthetic WCVP v16)",
                        lifeform="perennial",
                        climate="montane",
                    ),
                    wcvp_name(
                        "2004",
                        "Vetustiflora longipetala",
                        status="Synonym",
                        accepted="2001",
                    ),
                ],
                "rows": (
                    wcvp_rows("2001", mixed_wcvp)
                    + wcvp_rows("2002", (("URU", "0", "0", "0"), ("PAR", "0", "0", "0")))
                    + wcvp_rows("2003", (("OMA", "0", "0", "0"), ("VIE", "0", "0", "0")))
                ),
            },
            record="op",
        )
    synonym_id = s.add(
        "identity",
        "synonym-vetustiflora",
        {
            "scientific_name": "Vetustiflora longipetala",
            "common_name": "Golden — Former Synonym Vetustiflora",
        },
    )
    stale_id = s.add(
        "identity",
        "stale-wfo",
        {
            "scientific_name": "Synthoflora longipetala",
            "cultivar_name": "Stale After Rename Verification",
        },
    )
    relinked_id = s.add(
        "identity",
        "relinked-wfo",
        {
            "scientific_name": "Synthoflora longipetala",
            "cultivar_name": "Relinked Version Rotation Verification",
        },
    )
    # Represent these identities so they appear in the taxonomy tree.
    for local, identity in (
        ("synonym", synonym_id),
        ("stale", stale_id),
        ("relinked", relinked_id),
    ):
        s.add(
            "seed",
            f"tax-{local}",
            {
                "botanical_identity_id": ref(identity),
                "label": f"Golden — Taxonomy Representation Lot ({local})",
            },
        )
    for local, identity, taxon in (
        ("synthoflora", BASE_SYNTHOFLORA, "wfo-0000001101"),
        ("xylobryon", BASE_XYLOBRYON, "wfo-0000001102"),
        ("pseudocarpa", BASE_PSEUDOCARPA, "wfo-0000001103"),
        ("synonym", synonym_id, "wfo-0000001201"),
        ("stale", stale_id, "wfo-0000001101"),
        ("relinked-first", relinked_id, "wfo-0000001202"),
        ("relinked", relinked_id, "wfo-0000001101"),
    ):
        s.add("wfo_link", local, {"identity_id": ref(identity), "source_taxon_id": taxon})
    s.add(
        "identity_update",
        "make-stale",
        {
            "identity_id": ref(stale_id),
            "scientific_name": "Synthoflora longipetala var. mutata-post-confirm",
        },
        record="op",
    )
    s.add(
        "refused",
        "wfo-unplaced",
        {
            "kind": "wfo_link",
            "error": "TaxonomyConflictError",
            "payload": {
                "identity_id": ref(BASE_FICTIPHYLUM),
                "source_taxon_id": "wfo-0000001301",
            },
        },
        record="op",
    )
    # WCVP links, proposals, native-range application, and profile-field provenance attribution.
    s.add(
        "profile",
        "synthoflora-base",
        {"identity_id": ref(BASE_SYNTHOFLORA), "description": NOTE},
    )
    s.add(
        "range",
        "synthoflora-prior-it",
        {"identity_id": ref(BASE_SYNTHOFLORA), "place_id": ref("country:IT")},
    )
    s.add(
        "wcvp_link",
        "synthoflora",
        {"identity_id": ref(BASE_SYNTHOFLORA), "external_id": "2001", "version": "15"},
    )
    s.add(
        "wcvp_link",
        "xylobryon",
        {"identity_id": ref(BASE_XYLOBRYON), "external_id": "2002", "version": "15"},
    )
    s.add(
        "wcvp_link",
        "pseudocarpa",
        {"identity_id": ref(BASE_PSEUDOCARPA), "external_id": "2003", "version": "16"},
    )
    prop_applied = s.add(
        "wcvp_propose",
        "synthoflora",
        {"identity_id": ref(BASE_SYNTHOFLORA), "version": "15"},
        record="proposal",
    )
    s.add(
        "wcvp_apply",
        "synthoflora",
        {
            "identity_id": ref(BASE_SYNTHOFLORA),
            "proposal_id": ref(prop_applied),
            "selected_place_ids": [ref("country:BO"), ref("country:PE")],
        },
        record="application",
    )
    s.add(
        "wcvp_propose",
        "xylobryon-open",
        {"identity_id": ref(BASE_XYLOBRYON), "version": "15"},
        record="proposal",
    )
    s.add(
        "profile_field_apply",
        "synthoflora-origin",
        {
            "identity_id": ref(BASE_SYNTHOFLORA),
            "version": "15",
            "field": "origin_distribution",
            "action": "apply",
        },
        record="op",
    )
    # Offline GBIF external taxon links (accepted + refreshed + synonym + failed refresh).
    s.add(
        "taxon_link",
        "synthoflora-gbif",
        {
            "identity_id": ref(BASE_SYNTHOFLORA),
            "external_id": "99000101",
            "scientific_name": "Synthoflora longipetala Synth.",
            "canonical_name": "Synthoflora longipetala",
            "authorship": "Synth.",
            "family": "Synthofloraceae",
            "genus": "Synthoflora",
        },
        record="taxon",
    )
    s.add(
        "taxon_refresh",
        "synthoflora-gbif-refresh",
        {
            "identity_id": ref(BASE_SYNTHOFLORA),
            "external_id": "99000101",
            "scientific_name": "Synthoflora longipetala Synth. & Test.",
            "canonical_name": "Synthoflora longipetala",
            "authorship": "Synth. & Test.",
            "family": "Synthofloraceae",
            "genus": "Synthoflora",
        },
        record="op",
    )
    s.add(
        "taxon_link",
        "synonym-gbif",
        {
            "identity_id": ref(synonym_id),
            "external_id": "99000201",
            "scientific_name": "Vetustiflora longipetala Old.",
            "canonical_name": "Vetustiflora longipetala",
            "authorship": "Old.",
            "family": "Synthofloraceae",
            "genus": "Vetustiflora",
            "status": "SYNONYM",
            "accepted": {
                "key": "99000101",
                "name": "Synthoflora longipetala Synth. & Test.",
                "canonicalName": "Synthoflora longipetala",
                "rank": "SPECIES",
                "status": "ACCEPTED",
            },
        },
        record="taxon",
    )
    # Synthetic offline occurrence density grid for the confirmed GBIF link.
    s.add(
        "occurrence_grid",
        "synthoflora-grid",
        {
            "provider": "gbif",
            "external_taxon_id": "99000101",
            "taxon_scientific_name": "Synthoflora longipetala",
            "points": [
                (45.10, 11.20),
                (45.12, 11.24),
                (46.05, 11.12),
                (-16.50, -68.15),
                (-13.52, -71.97),
            ],
        },
        record="op",
    )
    # Enrichment source states (WFO linked, WCVP linked, GBIF linked, Wikidata linked, Wikipedia linked).
    for local, identity, key, status, reason_code, reason, details in (
        (
            "wfo-linked",
            BASE_SYNTHOFLORA,
            "wfo",
            "linked",
            None,
            None,
            {"wfo_id": "wfo-0000001101"},
        ),
        (
            "wcvp-linked",
            BASE_SYNTHOFLORA,
            "wcvp",
            "linked",
            None,
            None,
            {"external_id": "2001", "version": "15"},
        ),
        (
            "gbif-linked",
            BASE_SYNTHOFLORA,
            "gbif",
            "linked",
            None,
            None,
            {"external_id": "99000101"},
        ),
        (
            "wikidata-linked",
            BASE_SYNTHOFLORA,
            "wikidata",
            "linked",
            None,
            None,
            {
                "qid": "Q99000101",
                "scientific_name": "Synthoflora longipetala",
                "sitelinks": {"en": "Synthoflora longipetala"},
            },
        ),
        (
            "wfo-not-found",
            BASE_FICTIPHYLUM,
            "wfo",
            "not_found",
            "wfo_not_found",
            "No synthetic WFO record matched Fictiphylum microcarpon.",
            None,
        ),
    ):
        s.add(
            "enrichment_state",
            local,
            {
                "identity_id": ref(identity),
                "source_key": key,
                "status": status,
                "reason_code": reason_code,
                "reason": reason,
                "details": details,
            },
            record="op",
        )
    # Offline synthetic Wikipedia articles (species_articles, identity_articles, taxon_articles, taxon_summaries).
    s.add(
        "species_article",
        "synthoflora-en",
        {
            "identity_id": ref(BASE_SYNTHOFLORA),
            "scientific_name": "Synthoflora longipetala",
            "wikidata_item": "Q99000101",
            "language": "en",
            "page_id": 99000101,
            "title": "Synthoflora longipetala",
            "revision_id": 123456789,
            "source_url": "https://en.wikipedia.example.invalid/wiki/Synthoflora_longipetala",
            "lead": (
                "Synthoflora longipetala is a synthetic reference species created exclusively "
                "for Florabase automated testing and branch UAT verification."
            ),
            "sections": [
                {
                    "heading": "Description",
                    "level": 2,
                    "text": "Elongated synthetic petals and deeply veined foliage for UI testing.",
                },
                {
                    "heading": "Cultivation",
                    "level": 2,
                    "text": "Thrives in deterministic PostgreSQL environments with zero network.",
                },
            ],
        },
        record="op",
    )
    s.add(
        "taxon_article",
        "family-synthofloraceae",
        {
            "wfo_id": "wfo-7000000110",
            "scientific_name": "Synthofloraceae",
            "language": "en",
            "page_id": 99000010,
            "title": "Synthofloraceae",
            "revision_id": 123456700,
            "source_url": "https://en.wikipedia.example.invalid/wiki/Synthofloraceae",
            "lead": "Synthofloraceae is a synthetic botanical test family used in Florabase Golden.",
            "sections": [
                {
                    "heading": "Taxonomy",
                    "level": 2,
                    "text": "Contains the synthetic genus Synthoflora for taxonomy explorer checks.",
                }
            ],
            "summary_text": (
                "Synthofloraceae is a synthetic botanical family populated for offline taxon "
                "drawer and export verification."
            ),
        },
        record="op",
    )


@scenario("locations-and-geography")
def locations_and_geography(s: Scenario) -> None:
    wing = s.add(
        "location",
        "west-wing",
        {
            "name": "Golden — West Climatized Experimental Conservatory Wing",
            "parent_id": ref(BASE_ROOT_LOC),
            "usage_scopes": ALL_SCOPES,
        },
    )
    bay = s.add(
        "location",
        "bay-04",
        {
            "name": "Golden — Bay 04 High-Humidity Subtropical Mist Enclosure",
            "parent_id": ref(wing),
            "usage_scopes": ALL_SCOPES,
        },
    )
    rack = s.add(
        "location",
        "rack-c",
        {
            "name": "Golden — Upper Stainless Rack C-12 Near South Glazing",
            "parent_id": ref(bay),
            "usage_scopes": ALL_SCOPES,
        },
    )
    s.add(
        "location",
        "tray-deep",
        {
            "name": "Golden — Deep Nested Propagator Tray Level 5 Overflow-Check",
            "parent_id": ref(rack),
        },
    )
    s.add(
        "location",
        "seed-drawer",
        {
            "name": "Golden — Scope-Limited Seed-Only Cold Archive Drawer A-07",
            "parent_id": ref(BASE_SHELF),
            "usage_scopes": ["seed_lots"],
        },
    )
    s.add(
        "location",
        "unused-root",
        {
            "name": "Golden — Unused Off-Site Cold Frame Root Enclosure",
            "parent_id": None,
        },
    )
    retired_loc = s.add(
        "location",
        "retired-frame",
        {
            "name": "Golden — Decommissioned Timber Cold Frame (Retired)",
            "parent_id": ref(BASE_ROOT_LOC),
        },
    )
    historical_plant = s.add(
        "plant",
        "retired-loc-dead",
        {
            "botanical_identity_id": ref(BASE_FICTIPHYLUM),
            "label": "Golden — Historical Plant Remaining In Retired Frame",
            "location_id": ref(retired_loc),
            "collection_entry_date": day(date(2025, 4, 1)),
        },
    )
    s.add(
        "event",
        "retired-loc-death",
        {
            "plant_id": ref(historical_plant),
            "kind": "death",
            "occurred_on": day(date(2025, 11, 12)),
            "notes": "Synthetic winter freeze before retiring the timber cold frame.",
        },
    )
    s.add("retire_location", "retire-frame", {"location_id": ref(retired_loc)}, record="op")
    # Custom places nested under canonical countries, including a retired custom place.
    jp_place = s.add(
        "place",
        "jp-subalpine",
        {
            "name": "Golden — Synthetic Honshu Subalpine Volcanic Terrace",
            "parent_id": ref("country:JP"),
            "place_type": "other_named_area",
        },
    )
    retired_place = s.add(
        "place",
        "retired-cl",
        {
            "name": "Golden — Retired Synthetic Patagonian Coastal Ridge",
            "parent_id": ref("country:CL"),
            "place_type": "locality",
        },
    )
    s.add(
        "site",
        "pole",
        {
            "name": "Golden — Fabricated North Pole Boundary Station",
            "geographic_place_id": ref(jp_place),
            "latitude": "90.000000",
            "longitude": "0.000000",
            "coordinate_accuracy_m": "100",
            "notes": NOTE,
        },
    )
    s.add(
        "site",
        "antimeridian",
        {
            "name": "Golden — Fabricated Antimeridian Edge Station",
            "geographic_place_id": ref(retired_place),
            "latitude": "-41.250000",
            "longitude": "-180.000000",
            "coordinate_accuracy_m": "50",
            "notes": NOTE,
        },
    )
    s.add(
        "site",
        "null-island",
        {
            "name": "Golden — Fabricated Null Island Origin Station",
            "geographic_place_id": ref(BASE_PLACE),
            "latitude": "0.000000",
            "longitude": "0.000000",
            "notes": NOTE,
        },
    )
    s.add(
        "site",
        "no-coords",
        {
            "name": "Golden — Coordinate-Less Historical Herbarium Locality",
            "geographic_place_id": ref(BASE_PLACE),
            "notes": "Synthetic site deliberately without latitude or longitude.",
        },
    )
    s.add("retire_place", "retire-cl", {"place_id": ref(retired_place)}, record="op")


@scenario("suppliers-orders-and-acquisitions")
def suppliers_orders_and_acquisitions(s: Scenario) -> None:
    exchange = s.add(
        "supplier",
        "exchange-society",
        {
            "name": "Golden — International Synthetic Seed Exchange & Index Seminum Society",
            "kind": "exchange",
            "geographic_place_id": ref("country:DE"),
            "notes": NOTE,
        },
    )
    garden = s.add(
        "supplier",
        "botanical-garden",
        {
            "name": "Golden — University Synthetic Botanical Nursery & Living Archive",
            "kind": "nursery",
            "geographic_place_id": ref("country:JP"),
            "notes": NOTE,
        },
    )
    s.add(
        "supplier",
        "supermarket-source",
        {
            "name": "Golden — Synthetic Alpine Regional Produce & Seed Market",
            "kind": "supermarket",
            "geographic_place_id": ref("country:IT"),
            "notes": NOTE,
        },
    )
    s.add(
        "supplier",
        "individual-grower",
        {
            "name": "Golden — Dr. Aurelia Verificata-Longsurname (Private Breeder)",
            "kind": "person",
            "geographic_place_id": ref("country:FR"),
            "notes": NOTE,
        },
    )
    s.add(
        "supplier",
        "other-source",
        {
            "name": "Golden — Municipal Synthetic Arboretum Surplus Distribution",
            "kind": "other",
            "notes": NOTE,
        },
    )
    retired = s.add(
        "supplier",
        "closed-nursery",
        {
            "name": "Golden — Closed-Down Historical Alpine Seed House (Retired)",
            "kind": "seller",
            "notes": NOTE,
        },
    )
    # Orders across currencies, shipping cost, partial dates, zero/high/missing prices, empty & unknown supplier.
    order_eur = s.add(
        "order",
        "eur-with-shipping",
        {
            "supplier_id": ref(BASE_SUPPLIER),
            "order_reference": "SYN-ORD-2026-0001-LONG-REF",
            "ordered_on": day(date(2026, 2, 14)),
            "currency": "EUR",
            "total_price": "84.50",
            "shipping_cost": "12.90",
            "notes": "Synthetic spring order with explicit shipping cost.",
        },
    )
    s.add(
        "order",
        "exchange-zero",
        {
            "supplier_id": ref(exchange),
            "order_reference": "SYN-EXCH-2026-ZERO",
            "ordered_on": month(2026, 3),
            "currency": "EUR",
            "total_price": "0.00",
            "shipping_cost": "0.00",
            "notes": "Zero-cost seed exchange dispatch.",
        },
    )
    s.add(
        "order",
        "jpy-high-price",
        {
            "supplier_id": ref(garden),
            "order_reference": "SYN-JP-2025-HIGH",
            "ordered_on": year(2025),
            "currency": "JPY",
            "total_price": "185000",
            "shipping_cost": "4200",
            "notes": "Synthetic high-value international botanical garden transfer.",
        },
    )
    s.add(
        "order",
        "unknown-supplier-empty",
        {
            "supplier_id": None,
            "order_reference": "SYN-UNK-EMPTY-004",
            "ordered_on": day(date(2026, 1, 20)),
            "notes": "Order with unknown supplier, missing price, and zero linked packets.",
        },
    )
    s.add(
        "order",
        "retired-supplier-order",
        {
            "supplier_id": ref(retired),
            "order_reference": "SYN-RET-2024-099",
            "ordered_on": day(date(2024, 11, 5)),
            "currency": "USD",
            "total_price": "42.00",
            "notes": "Historical order retained after supplier retirement.",
        },
    )
    s.add("retire_supplier", "retire-closed", {"supplier_id": ref(retired)}, record="op")
    s.add(
        "refused",
        "order-at-retired-supplier",
        {
            "kind": "order",
            "error": "OrderError",
            "payload": {
                "supplier_id": ref(retired),
                "order_reference": "SYN-REFUSED-RET",
                "ordered_on": day(date(2026, 5, 1)),
            },
        },
        record="op",
    )
    # Acquisitions: auto-allocated sequence numbers (populates accession_sequences), manual override,
    # all 4 ITF2 provenance types (W, Z, G, U), multi-material bundle + empty unlinked acquisition.
    acq_wild = s.add(
        "acquisition",
        "wild-expedition",
        {
            "provenance_type": "W",
            "received_on": day(date(2026, 4, 10)),
            "collector": "Dr. Synthetica Montanari-Verificata",
            "collector_number": "SMV-2026-0410-A",
            "permit_reference": "SYN-PERMIT-ALP-2026-8841",
            "notes": "Synthetic wild-collected alpine bundle auto-allocated via SYN-{year}-{seq:04}.",
        },
    )
    acq_ex_wild = s.add(
        "acquisition",
        "grown-from-wild",
        {
            "provenance_type": "Z",
            "received_on": month(2026, 5),
            "collector": "Synthetic Index Seminum Committee",
            "collector_number": "SISC-Z-2026-19",
            "notes": "Second-generation material grown from wild-origin synthetic stock.",
        },
    )
    acq_garden = s.add(
        "acquisition",
        "nursery-bundle",
        {
            "accession_number": "MANUAL-SYN-2026-OVERRIDE",
            "provenance_type": "G",
            "received_on": day(date(2026, 2, 18)),
            "collector": "Consolidated Synthetic Propagators",
            "notes": "Manual accession override linking mixed seed, plant and cutting arrivals.",
        },
    )
    s.add(
        "acquisition",
        "empty-unknown",
        {
            "provenance_type": "U",
            "received_on": year(2026),
            "notes": "Unlinked acquisition with unknown provenance (covers empty-acquisition UI/pack).",
        },
    )
    # Link initial seed & plant material directly to these acquisitions + orders.
    wild_seed = s.add(
        "seed",
        "wild-bundle-seed",
        {
            "botanical_identity_id": ref(BASE_PSEUDOCARPA),
            "label": "Golden — Wild-Collected Alpine Pseudocarpa Seed Packet",
            "source_kind": "self_collected",
            "acquisition_date": day(date(2026, 4, 10)),
            "quantity": seeds(120),
            "location_id": ref(BASE_SHELF),
            "provenance_site_id": ref(BASE_SITE),
            "acquisition_id": ref(acq_wild),
        },
    )
    s.add(
        "seed",
        "nursery-order-seed-1",
        {
            "botanical_identity_id": ref(BASE_SYNTHOFLORA),
            "label": "Golden — Order Packet 01 Synthoflora Longipetala Batch",
            "source_kind": "purchased",
            "supplier_id": ref(BASE_SUPPLIER),
            "order_id": ref(order_eur),
            "acquisition_date": day(date(2026, 2, 18)),
            "quantity": seeds(200),
            "location_id": ref(BASE_SHELF),
            "acquisition_id": ref(acq_garden),
        },
    )
    s.add(
        "seed",
        "nursery-order-seed-2",
        {
            "botanical_identity_id": ref(BASE_XYLOBRYON),
            "label": "Golden — Order Packet 02 Xylobryon Quadrifoliolatum Batch",
            "source_kind": "purchased",
            "supplier_id": ref(BASE_SUPPLIER),
            "order_id": ref(order_eur),
            "acquisition_date": day(date(2026, 2, 18)),
            "quantity": weight("1.75", "g"),
            "location_id": ref(BASE_SHELF),
            "acquisition_id": ref(acq_ex_wild),
        },
    )
    # Direct purchased plant linked to the nursery bundle acquisition (multi-kind acquisition).
    s.add(
        "plant",
        "nursery-direct-plant",
        {
            "botanical_identity_id": ref(BASE_SYNTHOFLORA),
            "label": "Golden — Direct Purchased Mother Specimen Synthoflora-01",
            "direct_origin_kind": "purchased",
            "supplier_id": ref(BASE_SUPPLIER),
            "collection_entry_date": day(date(2026, 2, 18)),
            "location_id": ref(BASE_BENCH),
            "acquisition_id": ref(acq_garden),
        },
    )
    # Keep a reference check that wild_seed exists and is linked.
    _ = wild_seed


@scenario("seed-lots-and-sowings")
def seed_lots_and_sowings(s: Scenario) -> None:
    drawer = "location:locations-and-geography/seed-drawer"
    unknown = s.add(
        "seed",
        "unknown-qty",
        {
            "botanical_identity_id": ref(BASE_SYNTHOFLORA),
            "label": "Golden — Seed Lot Unknown Quantity No Location",
            "source_kind": "purchased",
            "acquisition_date": year(2025),
            "notes": "Purchase outside an order, unknown quantity, no storage location.",
        },
    )
    approx = s.add(
        "seed",
        "approx-qty",
        {
            "botanical_identity_id": ref(BASE_XYLOBRYON),
            "label": "Golden — Seed Lot Approximate Count With Expired Viability",
            "source_kind": "gift_exchange",
            "acquisition_date": month(2024, 10),
            "quantity": seeds(45, approximate=True),
            "expected_viability_until": day(date(2025, 12, 31)),
            "location_id": ref(drawer),
        },
    )
    mg_lot = s.add(
        "seed",
        "milligram-dust",
        {
            "botanical_identity_id": ref(BASE_FICTIPHYLUM),
            "label": "Golden — Fine Dust Seed Lot Measured In Milligrams",
            "source_kind": "purchased",
            "acquisition_date": day(date(2026, 1, 12)),
            "quantity": weight("250", "mg"),
            "location_id": ref(drawer),
        },
    )
    s.add(
        "seed",
        "discarded-lot",
        {
            "botanical_identity_id": ref(BASE_PSEUDOCARPA),
            "label": "Golden — Seed Lot Discarded After Mold Check",
            "lifecycle": "discarded",
            "quantity": seeds(18),
            "location_id": ref(BASE_SHELF),
        },
    )
    s.add(
        "seed",
        "lost-lot",
        {
            "botanical_identity_id": ref(BASE_SYNTHOFLORA),
            "label": "Golden — Seed Lot Lost During Winter Bench Reorganization",
            "lifecycle": "lost",
            "notes": "Stored until synthetic inventory audit.",
        },
    )
    exact_source = s.add(
        "seed",
        "exact-transition-source",
        {
            "botanical_identity_id": ref(BASE_SYNTHOFLORA),
            "label": "Golden — Exact 100-Seed Lot For Partial And Reversed Sowings",
            "source_kind": "self_collected",
            "acquisition_date": day(date(2026, 3, 1)),
            "quantity": seeds(100),
            "location_id": ref(BASE_SHELF),
        },
    )
    use_all_source = s.add(
        "seed",
        "use-all-source",
        {
            "botanical_identity_id": ref(BASE_XYLOBRYON),
            "label": "Golden — Exact 25-Seed Lot Exhausted By Use-All Sowing",
            "source_kind": "self_collected",
            "acquisition_date": day(date(2026, 3, 2)),
            "quantity": seeds(25),
            "location_id": ref(BASE_SHELF),
        },
    )
    # Partial transition, reversed transition restoring stock, and use-all transition exhausting stock.
    sowing_partial = s.add(
        "sow_transition",
        "partial",
        {
            "seed_lot_id": ref(exact_source),
            "source_adjustment": {"mode": "partial"},
            "sowing": {
                "label": "Golden — Partial 30-Seed Sowing With Germination Curve",
                "sowing_date": day(date(2026, 4, 1)),
                "quantity": seeds(30),
                "location_id": ref(BASE_BENCH),
                "pretreatment": "42 days cold moist stratification at 4 C",
                "substrate": "50% pumice, 30% coir, 20% sharp grit",
                "method_container": "7x7 cm deep square propagation pot",
                "temperature_min_c": "-2.0",
                "temperature_max_c": "18.5",
                "germinated_count": 21,
            },
        },
        record="sowing",
    )
    sowing_reversed = s.add(
        "sow_transition",
        "to-reverse",
        {
            "seed_lot_id": ref(exact_source),
            "source_adjustment": {"mode": "partial"},
            "sowing": {
                "label": "Golden — Reversed Sowing Restoring 15 Seeds To Packet",
                "sowing_date": day(date(2026, 4, 5)),
                "quantity": seeds(15),
                "location_id": ref(BASE_BENCH),
            },
        },
        record="sowing",
    )
    s.add(
        "propagation_reverse",
        "reverse-sowing",
        {"result_type": "sowing", "result_id": ref(sowing_reversed)},
        record="op",
    )
    sowing_use_all = s.add(
        "sow_transition",
        "use-all",
        {
            "seed_lot_id": ref(use_all_source),
            "source_adjustment": {"mode": "use_all"},
            "sowing": {
                "label": "Golden — Use-All Sowing Exhausting Xylobryon Packet",
                "sowing_date": day(date(2026, 4, 10)),
                "quantity": seeds(25),
                "location_id": ref(BASE_BENCH),
                "germinated_count": 14,
            },
        },
        record="sowing",
    )
    # Dated germination observations + refused observation-before-sowing + refused over-sowing.
    s.add(
        "observation",
        "germ-day-14",
        {
            "sowing_id": ref(sowing_partial),
            "observed_on": "2026-04-15",
            "newly_germinated_count": 9,
        },
    )
    s.add(
        "observation",
        "germ-day-28",
        {
            "sowing_id": ref(sowing_partial),
            "observed_on": "2026-04-29",
            "newly_germinated_count": 12,
        },
    )
    s.add(
        "refused",
        "obs-before-sowing",
        {
            "kind": "observation",
            "error": "GerminationConflictError",
            "payload": {
                "sowing_id": ref(sowing_partial),
                "observed_on": "2026-03-20",
                "newly_germinated_count": 2,
            },
        },
        record="op",
    )
    s.add(
        "refused",
        "over-sow-exact",
        {
            "kind": "sow_transition",
            "error": "PropagationConflictError",
            "payload": {
                "seed_lot_id": ref(exact_source),
                "source_adjustment": {"mode": "partial"},
                "sowing": {
                    "label": "Golden — Refused Over-Sowing",
                    "sowing_date": day(date(2026, 5, 1)),
                    "quantity": seeds(500),
                },
            },
        },
        record="op",
    )
    # Additional sowing outcomes: unknown germination, zero/failed, abandoned, approx-over-sown, equal temps.
    s.add(
        "sowing",
        "unknown-germ",
        {
            "seed_lot_id": ref(unknown),
            "label": "Golden — Active Sowing With Unknown Germination",
            "sowing_date": month(2026, 6),
            "location_id": ref(BASE_BENCH),
            "temperature_min_c": "20.0",
            "temperature_max_c": "20.0",
        },
    )
    s.add(
        "sowing",
        "zero-failed",
        {
            "seed_lot_id": ref(approx),
            "label": "Golden — Failed Sowing With Zero Germination",
            "sowing_date": year(2026),
            "lifecycle": "failed",
            "germinated_count": 0,
            "notes": "Expired viability synthetic test lot produced zero seedlings.",
        },
    )
    s.add(
        "sowing",
        "abandoned-germinated-over-approx",
        {
            "seed_lot_id": ref(mg_lot),
            "label": "Golden — Abandoned Sowing With Approximate Quantity Exceeded",
            "sowing_date": day(date(2026, 3, 15)),
            "quantity": seeds(10, approximate=True),
            "germinated_count": 13,
            "lifecycle": "abandoned",
            "notes": "Approximate packet yielded more seedlings than estimated before abandonment.",
        },
    )
    # Establish a Plant and a PlantGroup from sowings.
    s.add(
        "plant_from_sowing",
        "seedling-01",
        {
            "sowing_id": ref(sowing_partial),
            "plant": {
                "botanical_identity_id": ref(BASE_SYNTHOFLORA),
                "label": "Golden — Potted Individual Seedling From Partial Sowing",
                "collection_entry_date": day(date(2026, 6, 1)),
                "location_id": ref(BASE_BENCH),
            },
            "resulting_sowing_lifecycle": "active",
        },
        record="plant",
    )
    s.add(
        "group_from_sowing",
        "seedling-tray",
        {
            "sowing_id": ref(sowing_use_all),
            "plant_group": {
                "botanical_identity_id": ref(BASE_XYLOBRYON),
                "label": "Golden — Community Tray Of 12 Xylobryon Seedlings",
                "collection_entry_date": day(date(2026, 6, 10)),
                "quantity": group_count(12),
                "location_id": ref(BASE_BENCH),
            },
            "resulting_sowing_lifecycle": "completed",
        },
        record="group",
    )


@scenario("cuttings-and-vegetative-propagation")
def cuttings_and_vegetative_propagation(s: Scenario) -> None:
    mother = "plant:suppliers-orders-and-acquisitions/nursery-direct-plant"
    acq_garden = "acquisition:suppliers-orders-and-acquisitions/nursery-bundle"
    acq_wild = "acquisition:suppliers-orders-and-acquisitions/wild-expedition"
    bay = "location:locations-and-geography/bay-04"

    # 1. Active cutting lot taken from mother plant (2-generation cutting ancestry!).
    stem_lot = s.add(
        "cutting_lot",
        "stem-from-mother",
        {
            "botanical_identity_id": ref(BASE_SYNTHOFLORA),
            "source_kind": "collection_produced",
            "mother_plant_id": ref(mother),
            "material_type": "stem_cutting",
            "label": "Golden — Semi-Hardwood Stem Cuttings From Mother Specimen Synthoflora-01",
            "taken_on": day(date(2026, 5, 10)),
            "initial_quantity": cutting_qty(12),
            "location_id": ref(bay),
            "notes": "Taken cleanly from vigorous lateral shoots for clonal lineage tests.",
        },
    )
    # 2. Cutting lot received via nursery acquisition bundle (leaf cuttings).
    leaf_lot = s.add(
        "cutting_lot",
        "leaf-purchased",
        {
            "botanical_identity_id": ref(BASE_FICTIPHYLUM),
            "material_type": "leaf_cutting",
            "source_kind": "purchased",
            "supplier_id": ref(BASE_SUPPLIER),
            "acquisition_id": ref(acq_garden),
            "label": "Golden — Purchased Leaf-Cutting Bundle Of Fictiphylum Microcarpon",
            "taken_on": day(date(2026, 2, 18)),
            "initial_quantity": cutting_qty(8, approximate=True),
            "location_id": ref(BASE_BENCH),
        },
    )
    # 3. Wild-collected root-cutting lot linked to wild acquisition.
    rhizome_lot = s.add(
        "cutting_lot",
        "wild-rhizome",
        {
            "botanical_identity_id": ref(BASE_PSEUDOCARPA),
            "material_type": "root_cutting",
            "source_kind": "self_collected",
            "provenance_site_id": ref(BASE_SITE),
            "acquisition_id": ref(acq_wild),
            "label": "Golden — Wild-Collected Alpine Pseudocarpa Root Cutting Segments",
            "taken_on": day(date(2026, 4, 10)),
            "initial_quantity": cutting_qty(4),
            "location_id": ref(BASE_BENCH),
        },
    )
    # 4. Discarded root-cutting lot (lifecycle coverage).
    discarded_lot = s.add(
        "cutting_lot",
        "root-discarded",
        {
            "botanical_identity_id": ref(BASE_XYLOBRYON),
            "material_type": "root_cutting",
            "source_kind": "gift_exchange",
            "label": "Golden — Root Cuttings Discarded After Dehydration",
            "taken_on": month(2026, 3),
            "initial_quantity": cutting_qty(6),
            "location_id": ref(BASE_BENCH),
        },
    )
    s.add(
        "cutting_lot_update",
        "discard-root-lot",
        {
            "lot_id": ref(discarded_lot),
            "lifecycle": "discarded",
            "quantity": cutting_qty(6),
        },
        record="op",
    )
    # 5. Lost stem-cutting lot (lifecycle coverage).
    lost_lot = s.add(
        "cutting_lot",
        "division-lost",
        {
            "botanical_identity_id": ref(BASE_FICTIPHYLUM),
            "material_type": "stem_cutting",
            "source_kind": "other",
            "source_detail": "Synthetic bench swap",
            "label": "Golden — Stem Cutting Lot Misplaced During Bench Move",
            "taken_on": year(2026),
            "initial_quantity": cutting_qty(3),
            "location_id": ref(BASE_BENCH),
        },
    )
    s.add(
        "cutting_lot_update",
        "mark-division-lost",
        {
            "lot_id": ref(lost_lot),
            "lifecycle": "lost",
            "quantity": cutting_qty(3),
        },
        record="op",
    )
    # Propagation attempts across stages and outcomes + multiple rooting observations.
    attempt_rooted = s.add(
        "cutting_attempt",
        "stem-mist-rooted",
        {
            "lot_id": ref(stem_lot),
            "source_adjustment": {"mode": "partial"},
            "propagation_attempt": {
                "label": "Golden — Mist Dome Semi-Hardwood Stem Batch",
                "started_on": day(date(2026, 5, 11)),
                "quantity": cutting_qty(6),
                "substrate": "60% perlite, 40% coarse peat-free bark",
                "hormone_treatment": "0.3% IBA synthetic rooting gel",
                "environment": "intermittent mist dome (85% RH)",
                "temperature_min_c": "21.0",
                "temperature_max_c": "24.0",
                "location_id": ref(bay),
                "notes": "Primary clonal propagation batch for establishing individual plant.",
            },
        },
    )
    s.add(
        "cutting_observation",
        "stem-obs-callus",
        {
            "attempt_id": ref(attempt_rooted),
            "observed_on": day(date(2026, 5, 25)),
            "stage": "callus",
            "rooted_count": 2,
            "notes": "Firm white synthetic callus on all 6 cuttings; 2 showing primary roots.",
        },
    )
    s.add(
        "cutting_observation",
        "stem-obs-rooted",
        {
            "attempt_id": ref(attempt_rooted),
            "observed_on": day(date(2026, 6, 12)),
            "stage": "rooted",
            "rooted_count": 5,
            "notes": "5 of 6 well-rooted and ready for potting up.",
        },
    )
    clone_plant = s.add(
        "cutting_establish",
        "clonal-offspring",
        {
            "attempt_id": ref(attempt_rooted),
            "label": "Golden — Clonal Offspring Plant Propagated From Synthoflora-01",
            "collection_entry_date": day(date(2026, 6, 18)),
            "location_id": ref(BASE_BENCH),
            "resulting_attempt_lifecycle": "completed",
        },
        record="plant",
    )
    # Second generation cutting taken from the clonal offspring!
    s.add(
        "cutting_lot",
        "gen2-from-clone",
        {
            "botanical_identity_id": ref(BASE_SYNTHOFLORA),
            "source_kind": "collection_produced",
            "mother_plant_id": ref(clone_plant),
            "material_type": "stem_cutting",
            "label": "Golden — Second-Generation Tip Cuttings From Clonal Offspring",
            "taken_on": day(date(2026, 8, 2)),
            "initial_quantity": cutting_qty(4),
            "location_id": ref(bay),
        },
    )
    # Failed attempt on leaf cuttings.
    attempt_failed = s.add(
        "cutting_attempt",
        "leaf-failed",
        {
            "lot_id": ref(leaf_lot),
            "source_adjustment": {
                "mode": "partial",
                "resulting_quantity": cutting_qty(4, approximate=True),
            },
            "propagation_attempt": {
                "label": "Golden — Leaf Cutting Vermiculite Trial",
                "started_on": day(date(2026, 3, 4)),
                "quantity": cutting_qty(4),
                "substrate": "fine vermiculite",
                "location_id": ref(BASE_BENCH),
            },
        },
    )
    s.add(
        "cutting_observation",
        "leaf-obs-zero",
        {
            "attempt_id": ref(attempt_failed),
            "observed_on": day(date(2026, 3, 28)),
            "stage": "loss",
            "rooted_count": 0,
            "notes": "No adventitious buds formed; petiole bases softened.",
        },
    )
    s.add(
        "cutting_fail",
        "fail-leaf-attempt",
        {"attempt_id": ref(attempt_failed)},
        record="op",
    )
    # Rooted attempt on wild root cuttings exhausting lot + establishing a PlantGroup.
    attempt_rhizome = s.add(
        "cutting_attempt",
        "rhizome-division",
        {
            "lot_id": ref(rhizome_lot),
            "source_adjustment": {"mode": "use_all"},
            "propagation_attempt": {
                "label": "Golden — Alpine Root Cutting Cold-Frame Batch",
                "started_on": day(date(2026, 4, 15)),
                "quantity": cutting_qty(4),
                "substrate": "alpine gritty loam",
                "location_id": ref(BASE_BENCH),
            },
        },
    )
    s.add(
        "cutting_observation",
        "rhizome-obs-rooted",
        {
            "attempt_id": ref(attempt_rhizome),
            "observed_on": day(date(2026, 5, 20)),
            "stage": "rooted",
            "rooted_count": 4,
            "notes": "All four root segments pushing fresh synthetic shoots.",
        },
    )
    s.add(
        "cutting_establish_group",
        "rhizome-group",
        {
            "attempt_id": ref(attempt_rhizome),
            "label": "Golden — Established Alpine Pseudocarpa Clonal Group",
            "collection_entry_date": day(date(2026, 6, 5)),
            "quantity": cutting_qty(4),
            "location_id": ref(BASE_BENCH),
            "resulting_attempt_lifecycle": "completed",
        },
        record="group",
    )
    # Active in-progress second batch from stem_lot (leaves 2 remaining in lot).
    s.add(
        "cutting_attempt",
        "stem-active-layering",
        {
            "lot_id": ref(stem_lot),
            "source_adjustment": {"mode": "partial"},
            "propagation_attempt": {
                "label": "Golden — Active Sphagnum Wrap Propagation Batch",
                "started_on": day(date(2026, 8, 12)),
                "quantity": cutting_qty(4),
                "substrate": "moist sphagnum wrap",
                "location_id": ref(bay),
            },
        },
    )


@scenario("plants-groups-and-identifications")
def plants_groups_and_identifications(s: Scenario) -> None:
    tray = "group:seed-lots-and-sowings/seedling-tray"
    hybrid = "identity:identities-and-boundaries/hybrid-unicode"
    long_cv = "identity:identities-and-boundaries/long-cultivar"
    sibling_cv = "identity:identities-and-boundaries/sibling-cultivar"

    # Unlabelled active plant + active long-named plant + terminal lifecycles (dead, lost, discarded, transferred).
    s.add(
        "plant",
        "unlabelled",
        {
            "botanical_identity_id": ref(BASE_FICTIPHYLUM),
            "label": None,
            "collection_entry_date": month(2026, 2),
            "location_id": ref(BASE_BENCH),
        },
    )
    reid_plant = s.add(
        "plant",
        "reidentified-specimen",
        {
            "botanical_identity_id": ref(long_cv),
            "label": "Golden — Re-Identified Long-Cultivar Specimen With Provisional History",
            "collection_entry_date": day(date(2025, 5, 14)),
            "location_id": ref(BASE_BENCH),
        },
    )
    s.add(
        "reidentify",
        "plant-cf-reid",
        {
            "target_kind": "plant",
            "target_id": ref(reid_plant),
            "botanical_identity_id": ref(sibling_cv),
            "qualifier": "cf",
            "basis": "flowers",
            "determined_by": "Dr. Synthetica Taxonomica",
            "determined_on": day(date(2026, 6, 22)),
            "verification_level": 2,
            "remarks": "Synthetic corolla lobe proportions match sibling cultivar pending fruiting.",
        },
        record="identification",
    )
    # Re-identify a cutting lot too (multi-kind identification history).
    s.add(
        "reidentify",
        "cutting-aff-reid",
        {
            "target_kind": "vegetative_lot",
            "target_id": ref("cutting_lot:cuttings-and-vegetative-propagation/leaf-purchased"),
            "botanical_identity_id": ref(hybrid),
            "qualifier": "aff",
            "basis": "morphology",
            "determined_by": "Golden Curator",
            "determined_on": day(date(2026, 7, 1)),
            "verification_level": 1,
            "remarks": "Variegated leaf venation suggests affinity with Aureliopsis × grandidentata.",
        },
        record="identification",
    )
    dead_plant = s.add(
        "plant",
        "dead-specimen",
        {
            "botanical_identity_id": ref(BASE_PSEUDOCARPA),
            "label": "Golden — Deceased Specimen (Terminal Death Event)",
            "collection_entry_date": day(date(2025, 3, 1)),
            "location_id": ref(BASE_BENCH),
        },
    )
    s.add(
        "event",
        "dead-specimen-end",
        {
            "plant_id": ref(dead_plant),
            "kind": "death",
            "occurred_on": day(date(2026, 1, 15)),
            "notes": "Terminal death event for lifecycle & refusal coverage.",
        },
    )
    s.add(
        "refused",
        "transfer-after-death",
        {
            "kind": "transfer",
            "error": "EventDomainConflictError",
            "payload": {
                "target_type": "plant",
                "target_id": ref(dead_plant),
                "occurred_on": day(date(2026, 2, 1)),
                "recipient": "Synthetic Refused Recipient",
            },
        },
        record="op",
    )
    lost_plant = s.add(
        "plant",
        "lost-specimen",
        {
            "botanical_identity_id": ref(BASE_XYLOBRYON),
            "label": "Golden — Lost Specimen (Terminal Loss Event)",
            "collection_entry_date": year(2025),
            "location_id": ref(BASE_BENCH),
        },
    )
    s.add(
        "event",
        "lost-specimen-end",
        {
            "plant_id": ref(lost_plant),
            "kind": "loss",
            "occurred_on": day(date(2026, 2, 10)),
            "notes": "Could not be located during synthetic glasshouse census.",
        },
    )
    discarded_plant = s.add(
        "plant",
        "discarded-specimen",
        {
            "botanical_identity_id": ref(BASE_FICTIPHYLUM),
            "label": "Golden — Discarded Specimen (Terminal Discarded Event)",
            "collection_entry_date": day(date(2025, 8, 20)),
            "location_id": ref(BASE_BENCH),
        },
    )
    s.add(
        "event",
        "discarded-specimen-end",
        {
            "plant_id": ref(discarded_plant),
            "kind": "discarded",
            "occurred_on": day(date(2026, 3, 1)),
            "notes": "Culled to keep bench space for primary test clones.",
        },
    )
    transferred_plant = s.add(
        "plant",
        "transferred-specimen",
        {
            "botanical_identity_id": ref(BASE_SYNTHOFLORA),
            "label": "Golden — Transferred Specimen (Outward Gift)",
            "collection_entry_date": day(date(2025, 6, 15)),
            "location_id": ref(BASE_BENCH),
        },
    )
    s.add(
        "transfer",
        "transfer-specimen",
        {
            "target_type": "plant",
            "target_id": ref(transferred_plant),
            "occurred_on": day(date(2026, 5, 22)),
            "recipient": "Golden — Partner Synthetic Conservatory",
            "notes": "Transferred outward in healthy state.",
        },
        record="event",
    )
    # PlantGroups: extraction + reintegration + approximate/unknown/zero quantities + transferred group.
    extracted = s.add(
        "extract",
        "extracted-from-tray",
        {
            "plant_group_id": ref(tray),
            "label": "Golden — Extracted Individual Later Reintegrated Into Tray",
            "collection_entry_date": day(date(2026, 7, 1)),
            "location_id": ref(BASE_BENCH),
        },
        record="plant",
    )
    s.add(
        "reintegrate",
        "reintegrate-extracted",
        {
            "plant_id": ref(extracted),
            "occurred_on": day(date(2026, 7, 12)),
            "notes": "Returned to seedling tray after synthetic isolation check.",
        },
        record="event",
    )
    approx_group = s.add(
        "group",
        "approx-group",
        {
            "botanical_identity_id": ref(hybrid),
            "label": "Golden — Approximate Count Hybrid Group (Transferred)",
            "quantity": group_count(16, approximate=True),
            "collection_entry_date": month(2026, 4),
            "location_id": ref(BASE_BENCH),
        },
    )
    s.add(
        "transfer",
        "transfer-group",
        {
            "target_type": "plant_group",
            "target_id": ref(approx_group),
            "occurred_on": day(date(2026, 8, 1)),
            "recipient": "Golden — Municipal Synthetic Arboretum",
            "notes": "Group transferred intact.",
        },
        record="event",
    )
    s.add(
        "group",
        "unknown-qty-group",
        {
            "botanical_identity_id": ref(BASE_FICTIPHYLUM),
            "label": "Golden — Unknown Quantity Moss-Mat Colony Group",
            "quantity": None,
            "collection_entry_date": year(2026),
            "location_id": ref(BASE_BENCH),
        },
    )


@scenario("crosses-and-external-parents")
def crosses_and_external_parents(s: Scenario) -> None:
    mother = "plant:suppliers-orders-and-acquisitions/nursery-direct-plant"
    seedling = "plant:seed-lots-and-sowings/seedling-01"
    tray = "group:seed-lots-and-sowings/seedling-tray"
    hybrid = "identity:identities-and-boundaries/hybrid-unicode"

    ext_linked = s.add(
        "external_parent",
        "botanical-pollen",
        {
            "name": "Golden — External Pollen Donor #01 (Synthetic Alpine Arboretum Line)",
            "botanical_identity_id": ref(BASE_SYNTHOFLORA),
            "notes": "Fresh pollen mailed in silica vials from partner synthetic collection.",
        },
    )
    ext_unlinked = s.add(
        "external_parent",
        "mystery-donor",
        {
            "name": "Golden — Unclassified External Breeding Line X-9900 (Long Name Test)",
            "notes": "Unlinked external donor with deliberately long descriptive title.",
        },
    )
    # 1. Collection-to-collection cross (pollinated).
    s.add(
        "cross",
        "plant-x-plant",
        {
            "code": "SYN-X-2026-01",
            "seed_parent": {"kind": "plant", "id": ref(mother)},
            "pollen": {"kind": "plant", "id": ref(seedling)},
            "occurred_on": day(date(2026, 6, 15)),
            "status": "pollinated",
            "notes": "Controlled hand-pollination between mother specimen and F1 seedling.",
        },
    )
    # 2. Plant × external parent (set).
    s.add(
        "cross",
        "plant-x-external-set",
        {
            "code": "SYN-X-2026-02",
            "seed_parent": {"kind": "plant", "id": ref(mother)},
            "pollen": {"kind": "external", "external_parent_id": ref(ext_unlinked)},
            "occurred_on": day(date(2026, 6, 20)),
            "status": "set",
            "notes": "Capsules swelling cleanly; awaiting autumn maturity.",
        },
    )
    # 3. PlantGroup × self/open (failed).
    s.add(
        "cross",
        "group-x-open-failed",
        {
            "code": "SYN-X-2026-03",
            "seed_parent": {"kind": "plant_group", "id": ref(tray)},
            "pollen": {"kind": "open"},
            "occurred_on": month(2026, 5),
            "status": "failed",
            "notes": "Open pollination trial aborted after late hailstorm.",
        },
    )
    # 4. Successful cross harvested into a linked F1 SeedLot (auto-transitions cross to 'harvested'!).
    harvested_cross = s.add(
        "cross",
        "harvested-f1",
        {
            "code": "SYN-X-2026-04-F1",
            "seed_parent": {"kind": "plant", "id": ref(mother)},
            "pollen": {"kind": "external", "external_parent_id": ref(ext_linked)},
            "occurred_on": day(date(2026, 5, 2)),
            "status": "set",
            "notes": "Produced plump synthetic F1 seed batch.",
        },
    )
    f1_seed = s.add(
        "seed",
        "f1-cross-seed",
        {
            "botanical_identity_id": ref(hybrid),
            "label": "Golden — F1 Seed Lot Harvested From Cross SYN-X-2026-04-F1",
            "source_kind": "collection_produced",
            "producer_plant_id": ref(mother),
            "cross_id": ref(harvested_cross),
            "acquisition_date": day(date(2026, 8, 15)),
            "quantity": seeds(48),
            "location_id": ref(BASE_SHELF),
        },
    )
    s.add(
        "sowing",
        "f1-cross-sowing",
        {
            "seed_lot_id": ref(f1_seed),
            "label": "Golden — F1 Hybrid Evaluation Sowing Batch",
            "sowing_date": day(date(2026, 8, 25)),
            "quantity": seeds(20),
            "germinated_count": 11,
            "location_id": ref(BASE_BENCH),
        },
    )


@scenario("harvests-and-stored-material")
def harvests_and_stored_material(s: Scenario) -> None:
    mother = "plant:suppliers-orders-and-acquisitions/nursery-direct-plant"
    tray = "group:seed-lots-and-sowings/seedling-tray"
    # 1. Seed harvest from Plant with inventory, partial disposition, conversion, and reversal.
    h_seed = s.add(
        "harvest",
        "mother-seed-harvest",
        {
            "plant_id": ref(mother),
            "occurred_on": day(date(2026, 7, 20)),
            "notes": "Clean synthetic capsule harvest from mother specimen.",
            "items": [
                {
                    "material_kind": "seed",
                    "description": "Cleaned Synthoflora capsules",
                    "quantity": items(160),
                }
            ],
        },
    )
    inv_seed = s.add(
        "inventory",
        "mother-seed-inv",
        {
            "item_id": ref("item:" + h_seed),
            "state": "active",
            "quantity": items(160),
            "location_id": ref(BASE_SHELF),
        },
    )
    s.add(
        "disposition",
        "seed-given-away",
        {
            "inventory_id": ref(inv_seed),
            "kind": "gifted",
            "mode": "partial",
            "occurred_on": day(date(2026, 7, 25)),
            "quantity": items(40),
            "notes": "Shared with synthetic seed exchange.",
        },
    )
    # Active seed-lot conversion + second conversion that is reversed (covers reversed_at!).
    s.add(
        "conversion",
        "active-conversion",
        {
            "inventory_id": ref(inv_seed),
            "mode": "partial",
            "botanical_identity_id": ref(BASE_SYNTHOFLORA),
            "label": "Golden — Collection-Produced Seed Lot Converted From Harvest",
            "quantity": seeds(60),
            "location_id": ref(BASE_SHELF),
        },
    )
    rev_conv = s.add(
        "conversion",
        "reversed-conversion",
        {
            "inventory_id": ref(inv_seed),
            "mode": "partial",
            "botanical_identity_id": ref(BASE_SYNTHOFLORA),
            "label": "Golden — Reversed Conversion Seed Lot",
            "quantity": seeds(30),
            "location_id": ref(BASE_SHELF),
        },
    )
    s.add(
        "conversion_reverse",
        "reverse-conversion",
        {"conversion_id": ref(rev_conv)},
        record="op",
    )
    s.add(
        "refused",
        "over-limit-disposition",
        {
            "kind": "disposition",
            "error": "EventDomainConflictError",
            "payload": {
                "inventory_id": ref(inv_seed),
                "kind": "discarded",
                "mode": "partial",
                "occurred_on": day(date(2026, 8, 1)),
                "quantity": items(9999),
            },
        },
        record="op",
    )
    # 2. Fruit weight harvest from PlantGroup depleted via consumed + processed dispositions.
    h_fruit = s.add(
        "harvest",
        "tray-fruit-harvest",
        {
            "plant_group_id": ref(tray),
            "occurred_on": day(date(2026, 8, 10)),
            "items": [
                {
                    "material_kind": "fruit",
                    "description": "Synthetic berries weighed fresh",
                    "quantity": weight("450", "g"),
                }
            ],
        },
    )
    inv_fruit = s.add(
        "inventory",
        "tray-fruit-inv",
        {
            "item_id": ref("item:" + h_fruit),
            "state": "active",
            "quantity": weight("450", "g"),
            "location_id": ref(BASE_BENCH),
        },
    )
    s.add(
        "disposition",
        "fruit-consumed",
        {
            "inventory_id": ref(inv_fruit),
            "kind": "consumed",
            "mode": "partial",
            "occurred_on": day(date(2026, 8, 11)),
            "quantity": weight("200", "g"),
        },
    )
    s.add(
        "disposition",
        "fruit-sold-rest",
        {
            "inventory_id": ref(inv_fruit),
            "kind": "processed",
            "mode": "use_all",
            "occurred_on": day(date(2026, 8, 12)),
        },
    )
    # 3. Untracked other harvest item.
    s.add(
        "harvest",
        "untracked-foliage",
        {
            "plant_id": ref(mother),
            "occurred_on": month(2026, 6),
            "items": [
                {
                    "material_kind": "other",
                    "description": "Synthetic herbarium voucher twigs (untracked)",
                    "quantity": items(3),
                }
            ],
        },
    )


@scenario("journal-measurements-and-moves")
def journal_measurements_and_moves(s: Scenario) -> None:
    mother = "plant:suppliers-orders-and-acquisitions/nursery-direct-plant"
    seedling = "plant:seed-lots-and-sowings/seedling-01"
    tray = "group:seed-lots-and-sowings/seedling-tray"
    stem_lot = "cutting_lot:cuttings-and-vegetative-propagation/stem-from-mother"
    sowing_partial = "sowing:seed-lots-and-sowings/partial"
    seed_packet = "seed:suppliers-orders-and-acquisitions/nursery-order-seed-1"
    wing = "location:locations-and-geography/west-wing"
    rack = "location:locations-and-geography/rack-c"
    seed_drawer = "location:locations-and-geography/seed-drawer"

    # Mixed-unit measurement series (cm + mm) with a retained measurement correction.
    m1 = s.add(
        "event",
        "height-cm-initial",
        {
            "plant_id": ref(mother),
            "kind": "measurement",
            "occurred_on": day(date(2026, 3, 15)),
            "measurement": {"quantity": "height", "value": "42.5", "unit": "cm"},
            "notes": "Initial spring stem measurement before correction.",
        },
    )
    s.add(
        "correct_measurement",
        "height-cm-corrected",
        {
            "event_id": ref(m1),
            "kind": "measurement",
            "occurred_on": day(date(2026, 3, 15)),
            "measurement": {"quantity": "height", "value": "45.0", "unit": "cm"},
            "notes": "Re-measured from crown collar instead of pot rim.",
        },
        record="op",
    )
    s.add(
        "event",
        "height-mm-summer",
        {
            "plant_id": ref(mother),
            "kind": "measurement",
            "occurred_on": day(date(2026, 7, 1)),
            "measurement": {"quantity": "height", "value": "615", "unit": "mm"},
            "notes": "Mixed-unit height measurement in millimetres.",
        },
    )
    # Phenology (exact and estimated dates) + cultivation events + boundary dates (year 1, leap day, year 9999).
    for local, kind, occurred, extra in (
        (
            "flowering-onset",
            "flowering",
            day(date(2026, 5, 18)),
            {
                "phenology": {"phase": "flowering_onset", "date_is_approximate": True},
                "notes": "First synthetic petals opened (recalled estimate).",
            },
        ),
        (
            "flowering-ongoing",
            "flowering",
            month(2026, 6),
            {
                "phenology": {"phase": "flowering_ongoing", "date_is_approximate": False},
                "notes": "Month-precision peak bloom.",
            },
        ),
        (
            "fruiting-ripe",
            "fruiting",
            day(date(2026, 7, 19)),
            {
                "phenology": {"phase": "fruit_ripe", "date_is_approximate": False},
                "notes": "Capsules dehiscing cleanly.",
            },
        ),
        (
            "pruning-backdated",
            "pruning",
            day(date(2026, 3, 2)),
            {
                "notes": (
                    "Out-of-order backdated pruning with long multilingual notes: "
                    "Élagage hivernal / 剪定記録 / تقليم شتوي."
                )
            },
        ),
        (
            "treatment-neem",
            "treatment",
            day(date(2026, 6, 8)),
            {"notes": "Preventive synthetic soap wash on lower foliage."},
        ),
        (
            "repotting-spring",
            "repotting",
            day(date(2026, 4, 2)),
            {"notes": "Potted on into 3 L terracotta air-pruning container."},
        ),
        (
            "boundary-leap-day",
            "observation",
            day(date(2024, 2, 29)),
            {"notes": "Leap-day boundary observation check."},
        ),
        (
            "boundary-year-1",
            "other",
            year(1),
            {"notes": "Extreme lower PartialDate boundary (year 1)."},
        ),
        (
            "boundary-year-9999",
            "other",
            year(9999),
            {"notes": "Extreme upper PartialDate boundary (year 9999)."},
        ),
    ):
        s.add(
            "event",
            local,
            {"plant_id": ref(mother), "kind": kind, "occurred_on": occurred, **extra},
        )
    s.add(
        "group_event",
        "tray-feeding",
        {
            "plant_group_id": ref(tray),
            "kind": "feeding",
            "occurred_on": day(date(2026, 6, 25)),
            "notes": "Half-strength balanced synthetic feed applied to community tray.",
        },
        record="event",
    )
    # Material movements: single dated move + bulk move across all 5 movable record kinds + wrong-scope refusal.
    s.add(
        "move",
        "move-seed-to-drawer",
        {
            "targets": [{"kind": "seed_lot", "id": ref(seed_packet)}],
            "to_location_id": ref(seed_drawer),
            "occurred_on": day(date(2026, 3, 10)),
            "reason": "Filed packet into scope-limited cold archive drawer.",
        },
        record="op",
    )
    s.add(
        "bulk_move",
        "summer-wing-relocation",
        {
            "target_location_id": ref(wing),
            "records": [
                {"kind": "plant", "id": ref(seedling)},
                {"kind": "plant_group", "id": ref(tray)},
                {"kind": "sowing", "id": ref(sowing_partial)},
                {"kind": "vegetative_lot", "id": ref(stem_lot)},
            ],
        },
        record="op",
    )
    s.add(
        "move",
        "move-seedling-to-rack",
        {
            "targets": [{"kind": "plant", "id": ref(seedling)}],
            "to_location_id": ref(rack),
            "occurred_on": day(date(2026, 8, 20)),
            "reason": "Moved to brighter upper rack for autumn hardening.",
        },
        record="op",
    )
    s.add(
        "refused",
        "plant-into-seed-only-drawer",
        {
            "kind": "bulk_move",
            "error": "BulkConflictError",
            "payload": {
                "target_location_id": ref(seed_drawer),
                "records": [{"kind": "plant", "id": ref(seedling)}],
            },
        },
        record="op",
    )


@scenario("media-and-gallery")
def media_and_gallery(s: Scenario) -> None:
    mother = "plant:suppliers-orders-and-acquisitions/nursery-direct-plant"
    tray = "group:seed-lots-and-sowings/seedling-tray"
    seed_packet = "seed:suppliers-orders-and-acquisitions/nursery-order-seed-1"
    sowing_partial = "sowing:seed-lots-and-sowings/partial"
    stem_lot = "cutting_lot:cuttings-and-vegetative-propagation/stem-from-mother"

    # Local PNG (shared across 5 record types), portrait JPEG, panoramic WEBP (hidden from gallery), minimal PNG (unlinked).
    shared = s.add(
        "generated_asset",
        "shared-png",
        {
            "title": "Golden — Shared Geometric Fixture Across All Collection Kinds",
            "width": 320,
            "height": 240,
            "colour": [71, 102, 58],
            "format": "PNG",
        },
        record="asset",
    )
    portrait = s.add(
        "generated_asset",
        "portrait-jpeg",
        {
            "title": "Golden — Portrait Textured JPEG Fixture For Aspect-Ratio Checks",
            "width": 120,
            "height": 240,
            "texture": "golden-portrait-v3",
            "format": "JPEG",
        },
        record="asset",
    )
    hidden_panoramic = s.add(
        "generated_asset",
        "hidden-panoramic-webp",
        {
            "title": "Golden — Panoramic WEBP Hidden From Main Gallery (Label Photo)",
            "width": 360,
            "height": 90,
            "texture": "golden-panoramic-v3",
            "format": "WEBP",
        },
        record="asset",
    )
    s.add(
        "generated_asset",
        "unlinked-minimal",
        {
            "title": "Golden — Unlinked Minimal 8x8 PNG Fixture",
            "width": 8,
            "height": 8,
            "colour": [196, 152, 64],
            "format": "PNG",
        },
        record="asset",
    )
    # Mark panoramic asset hidden_from_gallery=True (migration 0068 coverage).
    s.add(
        "media_update",
        "hide-panoramic",
        {"asset_id": ref(hidden_panoramic), "hidden_from_gallery": True},
        record="op",
    )
    # External asset (never fetched) + external asset with saved local copy + refreshed copy + removed copy.
    ext_ref = s.add(
        "external_asset",
        "external-reference",
        {
            "title": "Golden — External Reference Image (Never Fetched)",
            "image_url": "https://example.invalid/golden/reference-only.jpg",
            "source_url": "https://example.invalid/golden/reference-only",
            "attribution": "Synthetic external photographer",
            "licence_label": "CC BY 4.0",
        },
        record="asset",
    )
    ext_copied = s.add(
        "external_asset",
        "external-copied",
        {
            "title": "Golden — External Asset With Saved Local Copy",
            "image_url": "https://example.invalid/golden/copied-asset.png",
            "source_url": "https://example.invalid/golden/copied-asset",
            "attribution": "Synthetic external archive",
            "licence_label": "CC0-1.0",
        },
        record="asset",
    )
    ext_removed = s.add(
        "external_asset",
        "external-copy-removed",
        {
            "title": "Golden — External Asset Whose Local Copy Was Removed",
            "image_url": "https://example.invalid/golden/removed-copy.png",
            "source_url": "https://example.invalid/golden/removed-copy",
            "attribution": "Synthetic external archive",
            "licence_label": "CC0-1.0",
        },
        record="asset",
    )
    s.add(
        "media_copy",
        "save-copy",
        {
            "asset_id": ref(ext_copied),
            "refresh": False,
            "width": 64,
            "height": 48,
            "colour": [92, 128, 76],
            "format": "PNG",
        },
        record="op",
    )
    s.add(
        "media_copy",
        "refresh-copy",
        {
            "asset_id": ref(ext_copied),
            "refresh": True,
            "width": 64,
            "height": 48,
            "colour": [62, 118, 86],
            "format": "PNG",
        },
        record="op",
    )
    s.add(
        "media_copy",
        "save-then-remove",
        {
            "asset_id": ref(ext_removed),
            "refresh": False,
            "width": 48,
            "height": 48,
            "colour": [130, 90, 60],
            "format": "PNG",
        },
        record="op",
    )
    s.add("media_copy_remove", "remove-copy", {"asset_id": ref(ext_removed)}, record="op")
    # Link shared asset across 5 record types + portrait & hidden panoramic on mother plant.
    for local, target_type, target_id, asset_id, caption in (
        ("mother-shared", "plant", mother, shared, "Mother specimen primary geometric plate"),
        ("mother-portrait", "plant", mother, portrait, "Mother specimen portrait plate"),
        ("mother-hidden-label", "plant", mother, hidden_panoramic, "Pot label hidden from gallery"),
        ("tray-shared", "plant_group", tray, shared, "Community tray shared plate"),
        ("seed-shared", "seed_lot", seed_packet, shared, "Seed packet shared plate"),
        ("sowing-shared", "sowing", sowing_partial, shared, "Sowing tray shared plate"),
        ("cutting-shared", "vegetative_lot", stem_lot, shared, "Cutting lot shared plate"),
        ("mother-ext", "plant", mother, ext_ref, "External reference link"),
    ):
        s.add(
            "link",
            local,
            {
                "target_type": target_type,
                "target_id": ref(target_id),
                "asset_id": ref(asset_id),
                "caption": caption,
            },
        )
    s.add(
        "refused",
        "duplicate-media-link",
        {
            "kind": "link",
            "error": "MediaError",
            "payload": {
                "target_type": "plant",
                "target_id": ref(mother),
                "asset_id": ref(shared),
                "caption": "Duplicate link refused",
            },
        },
        record="op",
    )
    # Primary photos (including replacement) + local & external identity covers.
    s.add(
        "primary",
        "mother-primary-initial",
        {
            "target": "plant",
            "target_id": ref(mother),
            "link_id": ref("link:media-and-gallery/mother-shared"),
        },
        record="op",
    )
    s.add(
        "primary",
        "mother-primary-replaced",
        {
            "target": "plant",
            "target_id": ref(mother),
            "link_id": ref("link:media-and-gallery/mother-portrait"),
        },
        record="op",
    )
    s.add(
        "primary",
        "cutting-primary",
        {
            "target": "vegetative_lot",
            "target_id": ref(stem_lot),
            "link_id": ref("link:media-and-gallery/cutting-shared"),
        },
        record="op",
    )
    s.add(
        "local_cover",
        "synthoflora-cover",
        {
            "identity_id": ref(BASE_SYNTHOFLORA),
            "width": 160,
            "height": 120,
            "colour": [74, 112, 68],
            "format": "PNG",
        },
        record="cover",
    )
    s.add(
        "external_cover",
        "xylobryon-cover",
        {
            "identity_id": ref(BASE_XYLOBRYON),
            "image_url": "https://example.invalid/golden/xylobryon-cover.jpg",
            "source_url": "https://example.invalid/golden/xylobryon-cover",
            "attribution": "Synthetic cover credit",
            "licence_label": "CC BY-SA 4.0",
            "privacy_acknowledged": True,
        },
        record="cover",
    )


@scenario("schedule-and-routines")
def schedule_and_routines(s: Scenario) -> None:
    mother = "plant:suppliers-orders-and-acquisitions/nursery-direct-plant"
    dead_plant = "plant:plants-groups-and-identifications/dead-specimen"
    tray = "group:seed-lots-and-sowings/seedling-tray"
    seed_packet = "seed:suppliers-orders-and-acquisitions/nursery-order-seed-1"
    sowing_partial = "sowing:seed-lots-and-sowings/partial"
    stem_lot = "cutting_lot:cuttings-and-vegetative-propagation/stem-from-mother"
    active_attempt = "cutting_attempt:cuttings-and-vegetative-propagation/stem-active-layering"

    # Overdue, today, next 7 days, later, leap-day, and all target kinds + whole-collection.
    s.add(
        "schedule",
        "overdue-watering",
        {
            "activity_kind": "water",
            "title": "Golden — Overdue Deep Soak For Synthoflora Mother Specimen",
            "due_on": s.relative(-4),
            "target": {"kind": "plant", "id": ref(mother)},
            "notes": "Overdue relative to fixed anchor 2026-09-15.",
        },
    )
    s.add(
        "schedule",
        "today-inspect-cuttings",
        {
            "activity_kind": "check_rooting",
            "title": "Golden — Today Check Sphagnum Moisture On Stem Cuttings",
            "due_on": s.relative(0),
            "target": {"kind": "propagation_attempt", "id": ref(active_attempt)},
        },
    )
    s.add(
        "schedule",
        "soon-tray-feed",
        {
            "activity_kind": "fertilize",
            "title": "Golden — Soon Liquid Feed For Xylobryon Community Tray",
            "due_on": s.relative(3),
            "target": {"kind": "plant_group", "id": ref(tray)},
        },
    )
    s.add(
        "schedule",
        "soon-seed-check",
        {
            "activity_kind": "inspect",
            "title": "Golden — Soon Silica Gel Desiccant Check On Seed Packet",
            "due_on": s.relative(5),
            "target": {"kind": "seed_lot", "id": ref(seed_packet)},
        },
    )
    s.add(
        "schedule",
        "soon-sowing-check",
        {
            "activity_kind": "check_germination",
            "title": "Golden — Soon Germination Pot Humidity Check",
            "due_on": s.relative(6),
            "target": {"kind": "sowing", "id": ref(sowing_partial)},
        },
    )
    s.add(
        "schedule",
        "later-cutting-lot",
        {
            "activity_kind": "repot",
            "title": "Golden — Later Pot Up Remaining Stem Cutting Lot",
            "due_on": s.relative(21),
            "target": {"kind": "vegetative_lot", "id": ref(stem_lot)},
        },
    )
    s.add(
        "schedule",
        "later-location-clean",
        {
            "activity_kind": "follow_up",
            "title": "Golden — Glasshouse Mist Bench Autumn Sanitization",
            "due_on": "2028-02-29",
            "target": {"kind": "location", "id": ref(BASE_BENCH)},
        },
    )
    s.add(
        "schedule",
        "whole-collection-audit",
        {
            "activity_kind": "follow_up",
            "title": "Golden — Whole-Collection Winter Label Inventory Audit",
            "due_on": s.relative(45),
        },
    )
    ended_with_work = s.add(
        "plant",
        "ended-with-planned-work",
        {
            "botanical_identity_id": ref(BASE_FICTIPHYLUM),
            "label": "Golden — Specimen Ended After Scheduling Planned Work",
            "collection_entry_date": day(date(2026, 2, 1)),
            "location_id": ref(BASE_BENCH),
        },
    )
    s.add(
        "schedule",
        "retained-on-ended-plant",
        {
            "activity_kind": "prune",
            "title": "Golden — Planned Work Retained On Ended Specimen",
            "due_on": s.relative(14),
            "target": {"kind": "plant", "id": ref(ended_with_work)},
        },
    )
    s.add(
        "event",
        "end-after-scheduling",
        {
            "plant_id": ref(ended_with_work),
            "kind": "death",
            "occurred_on": day(date(2026, 9, 10)),
            "notes": "Specimen died after planned pruning had already been scheduled.",
        },
    )
    s.add(
        "refused",
        "schedule-on-dead-plant",
        {
            "kind": "schedule",
            "error": "ScheduleError",
            "payload": {
                "activity_kind": "prune",
                "title": "Golden — Refused Work On Already-Ended Plant",
                "due_on": s.relative(14),
                "target": {"kind": "plant", "id": ref(dead_plant)},
            },
        },
        record="op",
    )
    # Completed with Event, completed without Event, rescheduled + completed, cancelled.
    comp_with_event = s.add(
        "schedule",
        "complete-with-event",
        {
            "activity_kind": "prune",
            "title": "Golden — Completed Pruning Recording A Journal Event",
            "due_on": s.relative(-10),
            "target": {"kind": "plant", "id": ref(mother)},
        },
    )
    s.add(
        "schedule_complete",
        "done-with-event",
        {
            "activity_id": ref(comp_with_event),
            "expected_version": 1,
            "completed_on": s.relative(-10),
            "event": {
                "kind": "pruning",
                "occurred_on": s.relative(-10),
                "notes": "Completed cleanly with linked journal event.",
            },
        },
        record="op",
    )
    comp_no_event = s.add(
        "schedule",
        "complete-no-event",
        {
            "activity_kind": "inspect",
            "title": "Golden — Completed Whole-Collection Check Without Journal Event",
            "due_on": s.relative(-7),
        },
    )
    s.add(
        "schedule_complete",
        "done-no-event",
        {"activity_id": ref(comp_no_event), "expected_version": 1, "completed_on": s.relative(-7)},
        record="op",
    )
    rescheduled = s.add(
        "schedule",
        "rescheduled-task",
        {
            "activity_kind": "treat",
            "title": "Golden — Rescheduled Preventive Treatment",
            "due_on": s.relative(10),
            "target": {"kind": "plant", "id": ref(mother)},
        },
    )
    s.add(
        "schedule_update",
        "reschedule-move",
        {
            "activity_id": ref(rescheduled),
            "expected_version": 1,
            "activity_kind": "treat",
            "due_on": s.relative(12),
            "title": "Golden — Rescheduled Preventive Treatment (Moved +2d)",
            "target": {"kind": "plant", "id": ref(mother)},
        },
        record="op",
    )
    s.add(
        "refused",
        "schedule-stale-version",
        {
            "kind": "schedule_update",
            "error": "ScheduleError",
            "payload": {
                "activity_id": ref(rescheduled),
                "expected_version": 1,
                "activity_kind": "treat",
                "due_on": s.relative(15),
                "target": {"kind": "plant", "id": ref(mother)},
            },
        },
        record="op",
    )
    cancelled = s.add(
        "schedule",
        "cancelled-task",
        {
            "activity_kind": "water",
            "title": "Golden — Cancelled Outdoor Watering (Heavy Rain)",
            "due_on": s.relative(-2),
            "target": {"kind": "plant", "id": ref(mother)},
        },
    )
    s.add(
        "schedule_cancel",
        "cancel-task",
        {"activity_id": ref(cancelled), "version": 1},
        record="op",
    )
    # Schedule routines (SCHEDULE-003, migration 0070): 2 active routines + 1 paused routine!
    s.add(
        "schedule",
        "routine-watering-active",
        {
            "activity_kind": "water",
            "title": "Golden — Recurring 7-Day Growing-Season Watering Routine",
            "due_on": s.relative(2),
            "target": {"kind": "plant", "id": ref(mother)},
            "routine": {
                "every": 7,
                "unit": "day",
                "counts_from": "done",
                "months": [3, 4, 5, 6, 7, 8, 9, 10],
            },
        },
    )
    s.add(
        "schedule",
        "routine-mist-weeks",
        {
            "activity_kind": "inspect",
            "title": "Golden — Biweekly Mist Bench Nozzle Inspection Routine",
            "due_on": s.relative(4),
            "target": {"kind": "location", "id": ref(BASE_BENCH)},
            "routine": {"every": 2, "unit": "week", "counts_from": "planned"},
        },
    )
    paused_routine = s.add(
        "schedule",
        "routine-feed-paused",
        {
            "activity_kind": "fertilize",
            "title": "Golden — Monthly Fertilizing Routine (Paused For Winter)",
            "due_on": s.relative(25),
            "target": {"kind": "plant_group", "id": ref(tray)},
            "routine": {"every": 1, "unit": "month", "counts_from": "planned", "anchor_day": 15},
        },
    )
    s.add(
        "routine_pause",
        "pause-feed-routine",
        {"routine_id": ref("routine:" + paused_routine), "expected_version": 1},
        record="op",
    )


@scenario("saved-views-and-field-captures")
def saved_views_and_field_captures(s: Scenario) -> None:
    retired_loc = "location:locations-and-geography/retired-frame"
    for local, name, surface, state in (
        ("plants-active", "Golden — Active Living Plants Filter", "plants", {"q": "Synthoflora"}),
        (
            "seed-lots-vault",
            "Golden — Seed Archive View (Unicode 植物)",
            "seed_lots",
            {"q": "Golden"},
        ),
        ("sowings-view", "Golden — Germination Curve Sowings", "sowings", {"q": "Partial"}),
        ("cuttings-view", "Golden — Active Clonal Cuttings View", "cuttings", {"q": "Stem"}),
        ("harvests-view", "Golden — Harvests & Conversions", "harvests", {"q": "capsule"}),
        ("stored-view", "Golden — Stored Harvest Inventory", "stored_material", {"q": "dry"}),
        ("events-view", "Golden — Phenology & Measurements", "events", {"q": "measurement"}),
        ("history-view", "Golden — Unified History Timeline", "history", {"q": "Golden"}),
        ("media-view", "Golden — Gallery & Hidden Plates", "media", {"q": "Fixture"}),
        (
            "identities-view",
            "Golden — Extraordinarily Long Saved View Title Testing Horizontal Ellipsis Truncation",
            "botanical_identities",
            {"q": "Vexillaria"},
        ),
        ("suppliers-view", "Golden — Active & Retired Suppliers", "suppliers", {"q": "Closed"}),
        ("orders-view", "Golden — Orders With Shipping Costs", "orders", {"q": "SYN-ORD"}),
        (
            "locations-retired",
            "Golden — Retired Location Filter",
            "locations",
            {"q": "Decommissioned"},
        ),
        ("geography-view", "Golden — Synthetic Custom Places", "geography", {"q": "Alpine"}),
        (
            "distribution-view",
            "Golden — Species Distribution Filtered",
            "species_distribution",
            {"q": "Synthoflora", "identity": ref(BASE_SYNTHOFLORA)},
        ),
        (
            "native-ranges-view",
            "Golden — Native Ranges Overlay",
            "native_ranges",
            {"identity": [ref(BASE_SYNTHOFLORA), ref(BASE_XYLOBRYON)]},
        ),
        ("provenance-view", "Golden — Provenance Map Sites", "provenance_map", {"q": "Outcrop"}),
        (
            "global-search-view",
            "Golden — Global Search Saved Query",
            "global_search",
            {"q": "Testobotanica"},
        ),
    ):
        s.add(
            "saved_view",
            local,
            {
                "owner_id": ref(BASE_OWNER),
                "name": name,
                "surface": surface,
                "state_version": 1,
                "state": state,
            },
        )
    # Suppress unused variable lint while documenting why retired_loc is present in locations.
    _ = retired_loc
    # Open field capture drafts (populates field_capture_drafts & field_capture_idempotency).
    s.add(
        "field_capture_draft",
        "alpine-gps-draft",
        {
            "owner_id": ref(BASE_OWNER),
            "idempotency_key": "golden-draft-alpine-gps-0001",
            "captured_on": day(date(2026, 9, 14)),
            "position": {
                "latitude": "45.812345",
                "longitude": "11.456789",
                "coordinate_accuracy_m": "8.5",
            },
            "notes": (
                "Synthetic field-capture draft saved offline on alpine ridge "
                "awaiting taxonomic confirmation back at base."
            ),
        },
    )
    s.add(
        "field_capture_draft",
        "no-gps-draft",
        {
            "owner_id": ref(BASE_OWNER),
            "idempotency_key": "golden-draft-no-gps-0002",
            "captured_on": day(date(2026, 9, 15)),
            "notes": "Synthetic coordinate-less field draft with Unicode check: 採集メモ.",
        },
    )


BACKGROUND_GENERA = (
    "Calibranta",
    "Monographia",
    "Speciminia",
    "Brachytestis",
    "Taxonoma",
    "Verificanda",
)
BACKGROUND_EPITHETS = (
    "subalpina",
    "pseudocapsularis",
    "multiramosa",
    "umbellifera",
    "pseudoreticulata",
    "altimontana",
)


@scenario("volume-background")
def volume_background(s: Scenario) -> None:
    """Small deterministic synthetic mix scaled by `volume`; RNG isolated from other scenarios."""
    identities: list[str] = []
    for index in range(max(4, s.volume // 2)):
        genus = BACKGROUND_GENERA[index % len(BACKGROUND_GENERA)]
        epithet = BACKGROUND_EPITHETS[
            (index // len(BACKGROUND_GENERA) + index) % len(BACKGROUND_EPITHETS)
        ]
        identities.append(
            s.add(
                "identity",
                f"bg-id-{index:02d}",
                {
                    "scientific_name": f"{genus} {epithet}",
                    "cultivar_name": f"Synthetic Background Strain {index + 1:02d}",
                    "common_name": f"Golden — Background Synthetic Specimen {genus} #{index + 1:02d}",
                },
            )
        )
    for index in range(s.volume):
        identity = s.random.choice(identities)
        offset = s.random.randint(15, 240)
        entry_day = s.anchor - timedelta(days=offset)
        lot = s.add(
            "seed",
            f"bg-seed-{index:02d}",
            {
                "botanical_identity_id": ref(identity),
                "label": f"Golden — Background Synthetic Seed Batch {index + 1:02d}",
                "acquisition_date": day(entry_day),
                "quantity": seeds(s.random.randint(10, 120)),
                "location_id": ref(BASE_SHELF),
            },
        )
        if index % 2 == 0:
            s.add(
                "sowing",
                f"bg-sow-{index:02d}",
                {
                    "seed_lot_id": ref(lot),
                    "label": f"Golden — Background Synthetic Sowing {index + 1:02d}",
                    "sowing_date": day(entry_day + timedelta(days=5)),
                    "germinated_count": s.random.randint(0, 12),
                    "location_id": ref(BASE_BENCH),
                },
            )
        if index % 3 == 0:
            plant = s.add(
                "plant",
                f"bg-plant-{index:02d}",
                {
                    "botanical_identity_id": ref(identity),
                    "label": f"Golden — Background Synthetic Plant {index + 1:02d}",
                    "collection_entry_date": day(entry_day),
                    "location_id": ref(BASE_BENCH),
                },
            )
            s.add(
                "event",
                f"bg-event-{index:02d}",
                {
                    "plant_id": ref(plant),
                    "kind": s.random.choice(("observation", "watering", "pruning")),
                    "occurred_on": day(entry_day + timedelta(days=7)),
                    "notes": f"Background synthetic routine check #{index + 1:02d}.",
                },
            )
        if index % 4 == 0:
            s.add(
                "cutting_lot",
                f"bg-cut-{index:02d}",
                {
                    "botanical_identity_id": ref(identity),
                    "material_type": s.random.choice(
                        ("stem_cutting", "root_cutting", "leaf_cutting")
                    ),
                    "label": f"Golden — Background Synthetic Cutting Batch {index + 1:02d}",
                    "taken_on": day(entry_day),
                    "initial_quantity": cutting_qty(s.random.randint(2, 8)),
                    "location_id": ref(BASE_BENCH),
                },
            )


def build_plan(
    profile: str, *, manifest: dict[str, Any] | None = None, volume: int | None = None
) -> dict[str, Any]:
    """`volume` overrides only an experiment's scale; the result never matches a pinned digest."""
    manifest = manifest or load_manifest()
    selected = manifest["profiles"].get(profile)
    if selected is None:
        raise PlanError(f"Unknown golden profile: {profile}")
    if selected["status"] != "implemented":
        raise PlanError(
            f"Golden profile {profile} is {selected['status']}; use 'smoke' for synthetic "
            "testing or 'showcase' for the realistic showcase dataset"
        )
    anchor = date.fromisoformat(manifest["anchor_date"])
    scale = selected["volume"] if volume is None else volume
    nodes: list[Payload] = []
    for entry in manifest["scenarios"]:
        if entry["status"] != "implemented" or profile not in entry["profiles"]:
            continue
        built = Scenario(entry["id"], manifest["seed"], anchor, scale)
        SCENARIOS[entry["id"]](built)
        nodes.extend(built.nodes)
    plan = {
        "dataset": manifest["dataset"],
        "version": manifest["version"],
        "profile": profile,
        "seed": manifest["seed"],
        "anchor_date": manifest["anchor_date"],
        "volume": scale,
        "nodes": nodes,
    }
    check_plan(plan)
    return plan


def plan_digest(plan: dict[str, Any]) -> str:
    canonical = json.dumps(plan, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode()).hexdigest()


def references(value: Any) -> list[str]:
    if isinstance(value, dict):
        if set(value) == {"$ref"}:
            return [value["$ref"]]
        return [found for item in value.values() for found in references(item)]
    if isinstance(value, list):
        return [found for item in value for found in references(item)]
    return []


def check_plan(plan: dict[str, Any]) -> None:
    """Every key is unique and every reference names an earlier node or canonical country."""
    known: set[str] = set()
    for node in plan["nodes"]:
        for target in references(node["payload"]):
            if target not in known and not target.startswith("country:"):
                raise PlanError(f"{node['key']} references unknown or later node {target}")
        if node["key"] in known:
            raise PlanError(f"Duplicate golden key {node['key']}")
        known.add(node["key"])
        if node["kind"] == "harvest":
            known.add("item:" + node["key"])
        elif node["kind"] == "sow_transition":
            known.add("receipt:" + node["key"])
        elif node["kind"] == "schedule" and "routine" in node["payload"]:
            known.add("routine:" + node["key"])


def runnable_profiles(manifest: dict[str, Any], entry: dict[str, Any]) -> list[str]:
    """Only an implemented scenario in an implemented profile can generate today."""
    if entry["status"] != "implemented":
        return []
    return [
        name
        for name, profile in manifest["profiles"].items()
        if profile["status"] == "implemented" and name in entry["profiles"]
    ]


def coverage_markdown(manifest: dict[str, Any]) -> str:
    lines = [
        "# Golden dataset scenario coverage",
        "",
        "Generated by `python3 scripts/golden_plan.py coverage` from `scenarios.json`. Do not edit.",
        "",
        "## Profiles",
        "",
        "| Profile | Status | Executable now | Purpose |",
        "| --- | --- | --- | --- |",
    ]
    for name, profile in manifest["profiles"].items():
        executable = "yes" if profile["status"] == "implemented" else "no: refuses to generate"
        lines.append(f"| {name} | {profile['status']} | {executable} | {profile['purpose']} |")
    lines += [
        "",
        "## Scenarios",
        "",
        "| Domain | Scenario | Status | Runnable now | Planned for | Covered states |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for entry in manifest["scenarios"]:
        runnable = runnable_profiles(manifest, entry)
        planned = [name for name in entry["profiles"] if name not in runnable]
        lines.append(
            f"| {entry['domain']} | `{entry['id']}` | {entry['status']} | "
            f"{', '.join(runnable) or '—'} | {', '.join(planned) or '—'} | "
            f"{'; '.join(entry['covers'])} |"
        )
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["summary", "coverage"])
    parser.add_argument("--profile", default="smoke")
    args = parser.parse_args()
    try:
        manifest = load_manifest()
        if args.action == "coverage":
            print(coverage_markdown(manifest), end="")
            return 0
        plan = build_plan(args.profile, manifest=manifest)
    except PlanError as error:
        print(f"Golden plan refused: {error}", file=sys.stderr)
        return 1
    summary = {
        "profile": args.profile,
        "plan_sha256": plan_digest(plan),
        "nodes": len(plan["nodes"]),
        "kinds": dict(sorted(Counter(node["kind"] for node in plan["nodes"]).items())),
    }
    print(json.dumps(summary, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
