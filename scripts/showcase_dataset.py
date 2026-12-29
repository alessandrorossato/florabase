#!/usr/bin/env python3
"""DEMO-002 showcase runtime: fills one empty, isolated instance through the real API routes.

Requests run in process (ASGI, no socket) inside one outer transaction, so any failure leaves an
empty database and media root. Only a UAT instance or a disposable test database is accepted.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import secrets
import shutil
import sys
from collections import Counter
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid7

import golden_dataset as golden
import showcase_articles
import showcase_gbif_pack as gbif_pack_mod
import showcase_plan as plan
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import Connection, Engine, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from florabase.auth.dependencies import AuthenticatedActor, require_authenticated_actor
from florabase.auth.service import bootstrap_owner
from florabase.core.config import Settings, get_settings
from florabase.db.base import Base
from florabase.db.session import get_database_session, get_engine
from florabase.field_captures.exif_strip import strip_location_metadata
from florabase.main import app
from florabase.media import copies

OWNER = "golden-owner"
OWNER_PASSWORD = "disposable-golden-owner-password"
DEMO_STAGING_DATABASE = "florabase_demo_next"
DEMO_STAGING_MEDIA_DIR = "media.next"
PROFILE = "showcase"
API = "/api/v1"
Record = dict[str, Any]
TARGETS = {
    "seed_lots": "seed_lot",
    "sowings": "sowing",
    "groups": "plant_group",
    "plants": "plant",
    "cutting_lots": "vegetative_lot",
    "attempts": "propagation_attempt",
    "locations": "location",
    "harvests": "harvest",
}
MOVE_PATHS = {
    "seed_lots": "/seed-lots",
    "sowings": "/sowings",
    "groups": "/plant-groups",
    "plants": "/plants",
    "cutting_lots": "/vegetative-lots",
}
DIGEST_SKIP_TABLES = {
    "auth_sessions",
    "login_throttles",
    "personal_access_tokens",
    "alembic_version",
    "app_metadata",
    # Background local reference enrichment (WFO/WCVP) may run automatically after DEV startup.
    "enrichment_source_states",
    "wfo_links",
    "wcvp_links",
    "botanical_profiles",
    "botanical_profile_native_ranges",
    "botanical_profile_field_applications",
    "botanical_profile_field_attributions",
    "native_range_proposals",
    "native_range_applications",
    "native_range_revisions",
}
DIGEST_SKIP_COLUMNS = {
    "users": {
        "login_name",
        "display_name",
        "password_hash",
        "password_changed_at",
        "created_at",
        "updated_at",
    },
    # Local WFO enrichment fills authorship (and bumps updated_at) automatically on DEV startup.
    "botanical_identities": {"authorship", "updated_at"},
}


class ShowcaseError(RuntimeError):
    """The showcase was refused or failed; nothing was kept."""


def read_pack(root: Path | None, photos: list[Record]) -> dict[str, Path]:
    """Every photo of the manifest as a decodable JPEG, or nothing at all when no pack is given."""
    if root is None:
        return {}
    found = {}
    for photo in photos:
        path = root / f"{photo['id']}.jpg"
        try:
            with Image.open(path) as image:
                image.load()
                valid = image.format == "JPEG"
        except OSError as error:
            raise ShowcaseError(f"Photo pack: {path.name} is missing or unreadable") from error
        if not valid:
            raise ShowcaseError(f"Photo pack: {path.name} is not a JPEG")
        found[photo["id"]] = path
    return found


def quantity(value: Record | None, count_kind: str) -> Record | None:
    """{"count": 40} or {"g": "1.5"} as an API quantity."""
    if value is None:
        return None
    approximate = value.get("approx", False)
    if "count" in value:
        return {"kind": count_kind, "value": str(value["count"]), "is_approximate": approximate}
    unit = next(unit for unit in ("mg", "g", "kg") if unit in value)
    return {"kind": "weight", "value": value[unit], "unit": unit, "is_approximate": approximate}


def count(value: int | None, approximate: bool = False) -> Record | None:
    return None if value is None else {"value": value, "is_approximate": approximate}


class Builder:
    """Creates the content in dependency order; ids by content key."""

    def __init__(self, client: TestClient, content: plan.Content, anchor: date) -> None:
        self.client, self.content, self.anchor = client, content, anchor
        self.records = plan.index(content)
        self.ids: dict[str, str] = {}
        self.payloads: dict[str, Record] = {}
        self.stock: dict[str, int] = {}
        self.photo_counts: Counter[str] = Counter()

    def call(self, method: str, path: str, body: Any = None) -> Any:
        response = self.client.request(
            method, API + path, json=body, headers={"Idempotency-Key": str(uuid7())}
        )
        if response.status_code >= 400:
            raise ShowcaseError(f"{method} {path}: {response.status_code} {response.text[:600]}")
        return response.json() if response.content else None

    def when(self, value: str, parent: date | None = None) -> Record:
        payload: Record = plan.partial(value, self.anchor, parent)
        return payload

    def ref(self, key: str | None) -> str | None:
        return None if key is None else self.ids[key]

    def build(self) -> None:
        self.reference_data()
        for kind, create in (
            ("seed_lots", self.seed_lot),
            ("plants", self.plant),
            ("groups", self.group),
            ("cutting_lots", self.cutting_lot),
            ("attempts", self.attempt),
            ("sowings", self.sowing),
        ):
            for key in self.records[kind]:
                self.ensure(key, create)
        self.crosses_without_seed()
        for row in self.content["harvests"]:
            self.ensure(row["key"], self.harvest)
        self.identifications()
        self.identity_notes()
        self.moves()
        self.journal()
        self.finish_lifecycles()
        self.schedule()
        self.saved_views()

    def ensure(self, key: str, create: Callable[[Record], None]) -> str:
        """Create a record, and first whatever it comes from."""
        if key not in self.ids:
            kind = next(kind for kind, rows in self.records.items() if key in rows)
            create(self.records[kind][key])
        return self.ids[key]

    # Reference data ---------------------------------------------------------------------------

    def reference_data(self) -> None:
        settings = self.call("GET", "/application-settings")
        self.call(
            "PUT",
            "/application-settings",
            {
                **settings,
                "accession_template": self.content["accession_template"],
                "default_currency": "EUR",
            },
        )
        for row in self.content["identities"]:
            current = {
                key: row[key] for key in ("scientific_name", "cultivar_name", "common_names")
            }
            former = row.get("entered_as")
            created = self.call(
                "POST",
                "/botanical-identities",
                {**current, "scientific_name": former or row["scientific_name"]},
            )
            self.ids[row["key"]] = created["id"]
            if former:
                self.call(
                    "POST",
                    f"/botanical-identities/{created['id']}/reconciliation/correct-name",
                    {
                        **current,
                        "source_provider": "operator",
                        "identity_updated_at": created["updated_at"],
                        "notes": f"Received as {former}; recorded under the accepted name.",
                    },
                )
        for row in self.content["locations"]:
            self.post(
                row,
                "/locations",
                {
                    "name": row["name"],
                    "parent_id": self.ref(row["parent"]),
                    "usage_scopes": row["scopes"],
                },
            )
        places = {
            place["source_code"]: place["id"]
            for place in self.call("GET", "/geographic-places")
            if place["place_kind"] == "canonical"
        }
        for row in self.content["suppliers"]:
            self.post(
                row,
                "/suppliers",
                {
                    "name": row["name"],
                    "kind": row["supplier_kind"],
                    "geographic_place_id": places[row["country"]],
                    "notes": row.get("notes"),
                },
            )
        for row in self.content["orders"]:
            self.post(
                row,
                "/orders",
                {
                    "supplier_id": self.ids[row["supplier"]],
                    "ordered_on": self.when(row["on"]),
                    "order_reference": row["reference"],
                    "total_price": row["total"],
                    "shipping_cost": row["shipping"],
                    "currency": row["currency"],
                    "notes": row["notes"],
                },
            )
        for row in self.content["sites"]:
            self.post(
                row,
                "/provenance-sites",
                {
                    "name": row["name"],
                    "geographic_place_id": places[row["country"]],
                    "latitude": row["latitude"],
                    "longitude": row["longitude"],
                    "coordinate_accuracy_m": row["accuracy_m"],
                    "notes": row["notes"],
                },
            )
        # Accession numbers follow the order in which material arrived.
        arrived = sorted(
            self.content["acquisitions"], key=lambda row: plan.day(row["received_on"], self.anchor)
        )
        for row in arrived:
            fields = ("provenance_type", "collector", "collector_number", "notes")
            self.post(
                row,
                "/acquisitions",
                {key: row[key] for key in fields} | {"received_on": self.when(row["received_on"])},
            )

    def post(self, row: Record, path: str, body: Record) -> Any:
        created = self.call("POST", path, body)
        self.ids[row["key"]] = created["id"]
        self.payloads[row["key"]] = body
        return created

    # Seeds, sowings and plants ----------------------------------------------------------------

    def seed_lot(self, row: Record) -> None:
        if "source" not in row:  # Produced by one of this collection's harvests.
            harvest = next(
                harvest
                for harvest, seed in plan.conversions(self.content)
                if seed["seed_lot"] == row["key"]
            )
            self.ensure(harvest["key"], self.harvest)
            return
        order = self.records["orders"].get(row.get("order"), {})
        self.post(
            row,
            "/seed-lots",
            {
                "botanical_identity_id": self.ids[row["identity"]],
                "label": row["label"],
                "source_kind": row["source"],
                "acquisition_date": self.when(row["acquired"]),
                "harvest_date": self.when(row["harvested"]) if "harvested" in row else None,
                "expected_viability_until": (
                    self.when(row["viability"]) if "viability" in row else None
                ),
                "quantity": quantity(row["quantity"], "seed_count"),
                "order_id": self.ref(row.get("order")),
                "supplier_id": self.ref(row.get("supplier") or order.get("supplier")),
                "provenance_site_id": self.ref(row.get("site")),
                "acquisition_id": self.ref(row.get("acquisition")),
                "location_id": self.ref(row.get("location")),
                "lifecycle": "discarded" if row.get("lifecycle") == "discarded" else "active",
                "notes": row.get("notes"),
            },
        )
        self.stock[row["key"]] = (row["quantity"] or {}).get("count", 0)

    def sowing(self, row: Record) -> None:
        lot = self.records["seed_lots"][row["seed_lot"]]
        lot_id = self.ensure(row["seed_lot"], self.seed_lot)
        approximate = (lot["quantity"] or {}).get("approx", False)
        if lot.get("lifecycle") == "exhausted":
            adjustment: Record = {"mode": "use_all"}
        elif not row["count"] or "count" not in lot["quantity"]:
            adjustment = {"mode": "none"}
        else:
            self.stock[row["seed_lot"]] -= row["count"]
            rest = {"count": self.stock[row["seed_lot"]], "approx": True} if approximate else None
            adjustment = {"mode": "partial", "resulting_quantity": quantity(rest, "seed_count")}
        low, high = row.get("temp", (None, None))
        details = {
            "label": row["label"],
            "sowing_date": self.when(row["on"]),
            "quantity": quantity({"count": row["count"]} if row["count"] else None, "seed_count"),
            "location_id": self.ids[row["location"]],
            "substrate": row.get("substrate"),
            "method_container": row.get("container"),
            "environment": row.get("environment"),
            "pretreatment": row.get("pretreatment"),
            "temperature_min_c": low,
            "temperature_max_c": high,
            "notes": row.get("notes"),
        }
        created = self.call(
            "POST",
            f"/seed-lots/{lot_id}/create-sowing",
            {"sowing": details, "source_adjustment": adjustment},
        )["sowing"]
        self.ids[row["key"]] = created["id"]
        self.payloads[row["key"]] = {**details, "seed_lot_id": lot_id}
        start = plan.day(row["on"], self.anchor)
        for days, germinated in row["germination"] or []:
            self.call(
                "POST",
                f"/sowings/{created['id']}/germination-observations",
                {
                    "observed_on": (start + timedelta(days=days)).isoformat(),
                    "newly_germinated_count": germinated,
                },
            )

    def group(self, row: Record) -> None:
        sowing = self.ensure(row["sowing"], self.sowing)
        body = {
            **self.descendant(row),
            "botanical_identity_id": self.ids[row["identity"]],
            "quantity": count(row["count"], row.get("approx", False)),
        }
        created = self.call(
            "POST",
            f"/sowings/{sowing}/create-plant-group",
            {"plant_group": body, "resulting_sowing_lifecycle": "active"},
        )["plant_group"]
        self.ids[row["key"]] = created["id"]

    def descendant(self, row: Record) -> Record:
        return {
            "label": row["label"],
            "collection_entry_date": self.when(row["entry"]),
            "location_id": self.ids[row["location"]],
            "notes": row.get("notes"),
        }

    def plant(self, row: Record) -> None:
        body = self.descendant(row)
        if "group" in row:
            group = self.ensure(row["group"], self.group)
            created = self.call("POST", f"/plant-groups/{group}/extract-plant", body)["plant"]
        elif "sowing" in row:
            sowing = self.ensure(row["sowing"], self.sowing)
            identity = {"botanical_identity_id": self.ids[row["identity"]]}
            created = self.call(
                "POST",
                f"/sowings/{sowing}/create-plant",
                {"plant": {**body, **identity}, "resulting_sowing_lifecycle": "active"},
            )["plant"]
        elif "attempt" in row:
            attempt = self.ensure(row["attempt"], self.attempt)
            created = self.call(
                "POST",
                f"/propagation-attempts/{attempt}/plants",
                {**body, "resulting_attempt_lifecycle": "active"},
            )
        else:
            order = self.records["orders"].get(row.get("order"), {})
            created = self.call(
                "POST",
                "/plants",
                {
                    **body,
                    "botanical_identity_id": self.ids[row["identity"]],
                    "direct_origin_kind": row["origin"],
                    "supplier_id": self.ref(row.get("supplier") or order.get("supplier")),
                    "acquisition_id": self.ref(row.get("acquisition")),
                },
            )
        self.ids[row["key"]] = created["id"]

    # Cuttings ---------------------------------------------------------------------------------

    def mother(self, key: str) -> Record:
        plant = key in self.records["plants"]
        return {
            "kind": "plant" if plant else "plant_group",
            "id": self.ensure(key, self.plant if plant else self.group),
        }

    def cutting_lot(self, row: Record) -> None:
        mother = self.mother(row["mother"]) if "mother" in row else None
        self.post(
            row,
            "/vegetative-lots",
            {
                "botanical_identity_id": None if mother else self.ids[row["identity"]],
                "label": row["label"],
                "material_type": row["material"],
                "source_kind": row["source"],
                "taken_on": self.when(row["taken"]),
                "initial_quantity": count(row["count"]),
                "supplier_id": self.ref(row.get("supplier")),
                "acquisition_id": self.ref(row.get("acquisition")),
                "location_id": self.ids[row["location"]],
                "notes": row.get("notes"),
                **({f"mother_{mother['kind']}_id": mother["id"]} if mother else {}),
            },
        )

    def attempt(self, row: Record) -> None:
        lot = self.ensure(row["lot"], self.cutting_lot)
        low, high = row.get("temp", (None, None))
        setup = {
            "label": row["label"],
            "started_on": self.when(row["on"]),
            "quantity": count(row["count"]),
            "location_id": self.ids[self.records["cutting_lots"][row["lot"]]["location"]],
            "substrate": row.get("substrate"),
            "container": row.get("container"),
            "environment": row.get("environment"),
            "hormone_treatment": row.get("hormone"),
            "temperature_min_c": low,
            "temperature_max_c": high,
            "notes": row.get("notes"),
        }
        created = self.call(
            "POST",
            f"/vegetative-lots/{lot}/propagation-attempts",
            {"propagation_attempt": setup, "source_adjustment": {"mode": "partial"}},
        )["propagation_attempt"]
        self.ids[row["key"]], self.payloads[row["key"]] = created["id"], setup
        start = plan.day(row["on"], self.anchor)
        for item in row["observations"]:
            self.call(
                "POST",
                f"/propagation-attempts/{created['id']}/observations",
                {
                    "observed_on": self.when(item["on"], start),
                    "stage": item["stage"],
                    "rooted_count": item.get("rooted"),
                    "notes": item.get("notes"),
                },
            )
        self.update_attempt(row, "active")

    def update_attempt(self, row: Record, lifecycle: str) -> None:
        path = f"/propagation-attempts/{self.ids[row['key']]}"
        ended = row.get("ended") if lifecycle != "active" else None
        start = plan.day(row["on"], self.anchor)
        self.call(
            "PUT",
            path,
            {
                **self.payloads[row["key"]],
                "lifecycle": lifecycle,
                "rooted_count": row["rooted"],
                "ended_on": self.when(ended, start) if ended else None,
                "expected_updated_at": self.call("GET", path)["updated_at"],
            },
        )

    # Crosses and harvests ---------------------------------------------------------------------

    def cross(self, row: Record) -> None:
        if external := row.get("pollen_external"):
            pollen: Record = {
                "kind": "external",
                "external_parent": {
                    "name": external["name"],
                    "botanical_identity_id": self.ids[external["identity"]],
                },
            }
        else:
            pollen = self.mother(row["pollen"])
        self.post(
            row,
            "/crosses",
            {
                "code": row["code"],
                "occurred_on": self.when(row["on"]),
                "seed_parent": self.mother(row["seed_parent"]),
                "pollen": pollen,
                "status": row["status"],
                "notes": row.get("notes"),
            },
        )

    def crosses_without_seed(self) -> None:
        for row in self.content["crosses"]:
            self.ensure(row["key"], self.cross)

    def harvest(self, row: Record) -> None:
        source = self.mother(row["source"])
        created = self.post(
            row,
            "/harvests",
            {
                "label": row["label"],
                "occurred_on": self.when(row["on"]),
                f"{source['kind']}_id": source["id"],
                "items": [
                    {"material_kind": item["material"], "quantity": quantity(item, "item_count")}
                    for item in row["items"]
                ],
                "notes": row.get("notes"),
            },
        )
        lines = {item["material_kind"]: item["id"] for item in created["items"]}
        for item in row["items"]:
            if (seed := item.get("convert")) is None:
                continue
            stock = self.call(
                "POST",
                f"/harvest-items/{lines[item['material']]}/inventory",
                {"state": "active", "quantity": quantity(item, "item_count")},
            )
            lot = self.call(
                "POST",
                f"/harvest-inventory/{stock['id']}/create-seed-lot",
                {
                    "mode": "use_all",
                    "botanical_identity_id": self.ids[seed["identity"]],
                    "cross_id": self.ensure(seed["cross"], self.cross) if "cross" in seed else None,
                    "label": seed["label"],
                    "location_id": self.ids["fridge"],
                    "quantity": quantity(seed, "seed_count"),
                },
            )
            self.ids[seed["seed_lot"]] = lot["seed_lot_id"]
            self.stock[seed["seed_lot"]] = seed["count"]

    # What happened afterwards -------------------------------------------------------------------

    def identifications(self) -> None:
        for row in self.content["identifications"]:
            path = f"/plants/{self.ids[row['target']]}/identifications"
            first = self.call("GET", path)["current"]
            self.call("PATCH", f"{path}/{first['id']}", {"qualifier": row["qualifier_before"]})
            plant = self.records["plants"][row["target"]]
            self.call(
                "POST",
                path,
                {
                    "botanical_identity_id": self.ids[plant["identity"]],
                    "basis": row["basis"],
                    "determined_by": row["by"],
                    "determined_on": self.when(row["on"]),
                    "remarks": row["remarks"],
                },
            )

    def identity_notes(self) -> None:
        for row in self.content.get("identity_notes", ()):
            self.call(
                "PUT",
                f"/botanical-identities/{self.ids[row['identity']]}/about/notes",
                {"text": row["text"], "expected_updated_at": None},
            )

    def moves(self) -> None:
        for row in self.content.get("moves", ()):
            targets = []
            for kind, key in row["targets"]:
                current = self.call("GET", f"{MOVE_PATHS[kind]}/{self.ids[key]}")
                targets.append(
                    {
                        "kind": TARGETS[kind],
                        "id": self.ids[key],
                        "expected_updated_at": current["updated_at"],
                    }
                )
            self.call(
                "POST",
                "/moves",
                {
                    "targets": targets,
                    "to_location_id": self.ids[row["to"]],
                    "occurred_on": self.when(row["on"]),
                    "reason": row.get("reason"),
                },
            )

    def _resolve_refs(self, value: Any) -> Any:
        if isinstance(value, dict):
            if set(value.keys()) == {"$ref"} and isinstance(value["$ref"], str):
                return self.ids[value["$ref"]]
            return {key: self._resolve_refs(item) for key, item in value.items()}
        if isinstance(value, list):
            return [self._resolve_refs(item) for item in value]
        return value

    def saved_views(self) -> None:
        for row in self.content.get("saved_views", ()):
            self.post(
                row,
                "/saved-views",
                {
                    "name": row["name"],
                    "surface": row["surface"],
                    "state_version": 1,
                    "state": self._resolve_refs(row["state"]),
                },
            )

    def journal(self) -> None:
        """Every event of the collection in calendar order, each record's ending last."""
        entries: list[tuple[date, bool, str, Record, str]] = []
        for kind, path in (("plants", "plants"), ("groups", "plant-groups")):
            for row in self.content[kind]:
                entry = plan.day(row["entry"], self.anchor)
                for event in row.get("events", []):
                    ending = event["kind"] in plan.ENDING_EVENTS
                    for happened in plan.occurrences(event, entry, self.anchor):
                        entries.append((happened, ending, row["key"], event, path))
        for happened, _, key, event, path in sorted(entries, key=lambda item: item[:2]):
            body: Record = {"occurred_on": plan.exact(happened), "notes": event.get("notes")}
            if event["kind"] == "transfer":
                body["recipient"] = event["recipient"]
                self.call("POST", f"/{path}/{self.ids[key]}/transfer", body)
                continue
            body["kind"] = event["kind"]
            if "phase" in event:
                body["phenology"] = {"phase": event["phase"]}
            if "to" in event:
                body["destination_location_id"] = self.ids[event["to"]]
            if "height_cm" in event:
                body["measurement"] = {
                    "quantity": "height",
                    "value": event["height_cm"],
                    "unit": "cm",
                    "is_approximate": event.get("approx", False),
                }
            created = self.call("POST", f"/{path}/{self.ids[key]}/events", body)
            if "corrected_height_cm" in event and "measurement" in body:
                self.call(
                    "PUT",
                    f"/events/{created['id']}",
                    {
                        **body,
                        "notes": event.get("corrected_notes", body.get("notes")),
                        "measurement": {
                            **body["measurement"],
                            "value": event["corrected_height_cm"],
                        },
                    },
                )

    def finish_lifecycles(self) -> None:
        for row in self.content["attempts"]:
            if row["lifecycle"] != "active":
                self.update_attempt(row, row["lifecycle"])
        for row in self.content["sowings"]:
            if row["lifecycle"] != "active":
                current = self.call("GET", f"/sowings/{self.ids[row['key']]}")
                self.call(
                    "PUT",
                    f"/sowings/{self.ids[row['key']]}",
                    {
                        **self.payloads[row["key"]],
                        "location_id": current["location_id"],
                        "lifecycle": row["lifecycle"],
                    },
                )
        for row in self.content["groups"]:
            if row.get("lifecycle", "active") != "active":
                path = f"/plant-groups/{self.ids[row['key']]}"
                current = self.call("GET", path)
                self.call(
                    "PUT",
                    path,
                    {
                        **self.descendant(row),
                        "location_id": current["location_id"],
                        "botanical_identity_id": self.ids[row["identity"]],
                        "originating_sowing_id": self.ids[row["sowing"]],
                        "quantity": current["quantity"],
                        "lifecycle": row["lifecycle"],
                    },
                )

    def schedule(self) -> None:
        for row in self.content["schedule"]:
            kind, key = row["target"]
            body: Record = {
                "activity_kind": row["activity"],
                "title": row["title"],
                "due_on": plan.day(row["due"], self.anchor).isoformat(),
                "target": {"kind": TARGETS[kind], "id": self.ids[key]},
            }
            if row.get("notes"):
                body["notes"] = row["notes"]
            if row.get("routine"):
                body["routine"] = row["routine"]
            created = self.call("POST", "/schedule", body)
            self.ids[row["key"]] = created["id"]
            if row.get("status") == "completed":
                self.call(
                    "POST",
                    f"/schedule/{created['id']}/complete",
                    {"expected_version": created["version"]},
                )
            elif row.get("paused") and created.get("routine"):
                self.call(
                    "POST",
                    f"/schedule/routines/{created['routine']['id']}/pause",
                    {"expected_version": created["routine"]["version"]},
                )

    # Photos -------------------------------------------------------------------------------------

    def photos(self, photos: list[Record], pack: dict[str, Path]) -> None:
        for photo in photos:
            licence = {
                "attribution": photo["author"],
                "licence_label": photo["licence"],
                "licence_url": photo["licence_url"] or None,
            }
            credit = {
                **licence,
                "image_url": photo["image_url"],
                "source_url": photo["source_page"],
            }
            if photo["cover"]:
                cover = self.call(
                    "PUT",
                    f"/botanical-identities/{self.ids[photo['identity']]}/cover-image/external",
                    {**credit, "privacy_acknowledged": True},
                )
                asset = cover["media_asset_id"]
                patch_body: Record = {**licence, "title": photo["caption"]}
                if photo.get("hidden_from_gallery"):
                    patch_body["hidden_from_gallery"] = True
                self.call("PATCH", f"/media-assets/{asset}", patch_body)
            else:
                asset = self.call(
                    "POST", "/media-assets/external", {**credit, "title": photo["caption"]}
                )["id"]
                if photo.get("hidden_from_gallery"):
                    self.call("PATCH", f"/media-assets/{asset}", {"hidden_from_gallery": True})
            if photo["id"] in pack:
                with pack_photo(pack[photo["id"]]):
                    self.call("POST", f"/media-assets/{asset}/save-local-copy")
            for key in photo["records"]:
                self.link_photo(key, asset, photo["caption"])

    def link_photo(self, key: str, asset: str, caption: str) -> None:
        """A record's first photo also represents it in lists and headers."""
        kind = next(kind for kind, rows in self.records.items() if key in rows)
        path = f"/collection-records/{TARGETS[kind]}/{self.ids[key]}"
        order = self.photo_counts[key]
        self.photo_counts[key] += 1
        link = self.call(
            "POST",
            f"{path}/media-links",
            {"media_asset_id": asset, "caption": caption, "display_order": order},
        )
        if order == 0 and kind != "sowings":  # Sowings have no representative photo.
            self.call("PUT", f"{path}/primary-photo", {"kind": "external", "photo_id": link["id"]})


@contextmanager
def pack_photo(path: Path) -> Iterator[None]:
    """The real save path with its one network call replaced by the pack's file."""
    fetch = copies.fetch_image
    content = strip_location_metadata(path.read_bytes(), "image/jpeg")
    copies.fetch_image = lambda *_: (content, "image/jpeg")
    try:
        yield
    finally:
        copies.fetch_image = fetch


def require_demo_target(settings: Settings, database: Session) -> Path:
    """DEMO-003 R1 guard: accept ONLY migrated-empty florabase_demo_next + empty media.next."""
    if os.environ.get("FLORABASE_DEMO_PROVISION") != "1":
        raise ShowcaseError("Demo target refused: FLORABASE_DEMO_PROVISION=1 is required")
    if settings.demo_readonly:
        raise ShowcaseError("Demo target refused: FLORABASE_DEMO_READONLY must be false")
    url = make_url(settings.database_url)
    if url.database != DEMO_STAGING_DATABASE:
        raise ShowcaseError(
            f"Demo target refused: database must be {DEMO_STAGING_DATABASE!r}, got {url.database!r}"
        )
    root = Path(settings.attachment_storage_root)
    if root.name != DEMO_STAGING_MEDIA_DIR or not root.is_dir():
        raise ShowcaseError(
            f"Demo target refused: attachment storage root must be an existing "
            f"'{DEMO_STAGING_MEDIA_DIR}' directory, got {root}"
        )
    actual_db = database.scalar(text("SELECT current_database()"))
    if actual_db != DEMO_STAGING_DATABASE:
        raise ShowcaseError(
            f"Demo target refused: connected database {actual_db!r} != {DEMO_STAGING_DATABASE!r}"
        )
    revision = database.scalar(text("SELECT version_num FROM alembic_version"))
    if revision != golden.code_head():
        raise ShowcaseError(f"Demo target refused: schema revision {revision!r} is not code head")
    return root


@contextmanager
def owner_client(
    connection: Connection, settings: Settings, *, random_password: bool = False
) -> Iterator[TestClient]:
    """The application as its owner, every request a savepoint of the caller's transaction."""

    def session() -> Iterator[Session]:
        with Session(bind=connection, join_transaction_mode="create_savepoint") as database:
            try:
                yield database
                database.commit()
            except Exception:
                database.rollback()
                raise

    # R4: in demo provisioning, generate a random owner password, never print or store it, and discard it.
    password = secrets.token_urlsafe(32) if random_password else OWNER_PASSWORD
    with Session(bind=connection, join_transaction_mode="create_savepoint") as database:
        user = bootstrap_owner(database, OWNER, password, "Collection owner")
        actor = AuthenticatedActor(
            user_id=user.id,
            login_name=user.login_name,
            display_name=user.display_name,
            owner=True,
            session=SimpleNamespace(id=None, token_digest=b""),
            transport="bearer",
        )
        database.commit()
    app.dependency_overrides |= {
        get_database_session: session,
        get_settings: lambda: settings,
        require_authenticated_actor: lambda: actor,
    }
    try:
        # Not a context manager: application startup would begin background reference setup.
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


DEMO_COUNT_TABLES: tuple[tuple[str, str], ...] = (
    ("botanical_identities", "identities"),
    ("locations", "locations"),
    ("suppliers", "suppliers"),
    ("orders", "orders"),
    ("provenance_sites", "sites"),
    ("acquisitions", "acquisitions"),
    ("sowings", "sowings"),
    ("plant_groups", "groups"),
    ("plants", "plants"),
    ("vegetative_lots", "cutting_lots"),
    ("propagation_attempts", "attempts"),
    ("crosses", "crosses"),
    ("harvests", "harvests"),
)


def _verify_database_counts(connection: Connection, content: plan.Content) -> None:
    """Compare actual database row counts against the showcase plan before commit (DEMO-003 B2)."""
    mismatches = _count_mismatches(connection, content)
    if mismatches:
        raise ShowcaseError("Database row count verification failed: " + ", ".join(mismatches))


def _count_mismatches(connection: Connection, content: plan.Content) -> list[str]:
    mismatches: list[str] = []
    for table, kind in DEMO_COUNT_TABLES:
        expected = len(content[kind])
        actual = int(connection.execute(text(f"SELECT count(*) FROM {table}")).scalar_one())
        if actual != expected:
            mismatches.append(f"{table}={actual} (expected {expected})")
    expected_seed_lots = len(plan.index(content)["seed_lots"])
    actual_seed_lots = int(connection.execute(text("SELECT count(*) FROM seed_lots")).scalar_one())
    if actual_seed_lots != expected_seed_lots:
        mismatches.append(f"seed_lots={actual_seed_lots} (expected {expected_seed_lots})")
    for table, kind in (("identity_notes", "identity_notes"), ("saved_views", "saved_views")):
        expected = len(content.get(kind, ()))
        actual = int(connection.execute(text(f"SELECT count(*) FROM {table}")).scalar_one())
        if actual != expected:
            mismatches.append(f"{table}={actual} (expected {expected})")
    expected_material_moves = sum(
        1
        for row in content.get("moves", ())
        for target_kind, _ in row["targets"]
        if target_kind in {"seed_lots", "sowings", "cutting_lots"}
    )
    actual_material_moves = int(
        connection.execute(text("SELECT count(*) FROM material_movements")).scalar_one()
    )
    if actual_material_moves != expected_material_moves:
        mismatches.append(
            f"material_movements={actual_material_moves} (expected {expected_material_moves})"
        )
    return mismatches


def logical_table_digests(connection: Connection) -> dict[str, str]:
    """Per-table deterministic digests of logical showcase rows, invariant to owner credentials."""
    tables: dict[str, str] = {}
    for table in sorted(Base.metadata.tables.values(), key=lambda item: item.name):
        if table.name in DIGEST_SKIP_TABLES:
            continue
        skip_cols = DIGEST_SKIP_COLUMNS.get(table.name, set())
        columns = [column for column in table.columns if column.name not in skip_cols]
        rows = connection.execute(select(*columns)).all()
        encoded = sorted(
            json.dumps(
                {column.name: value for column, value in zip(columns, row, strict=True)},
                sort_keys=True,
                default=str,
            )
            for row in rows
        )
        digest = hashlib.sha256()
        for line in encoded:
            digest.update(line.encode("utf-8"))
            digest.update(b"\n")
        tables[table.name] = digest.hexdigest()
    return tables


def logical_digest(connection: Connection) -> str:
    """Deterministic digest of all logical showcase rows, invariant to owner credential edits."""
    tables = logical_table_digests(connection)
    return hashlib.sha256(json.dumps(tables, sort_keys=True).encode("utf-8")).hexdigest()


def _media_problems(connection: Connection, root: Path, *, expected_local: int | None) -> list[str]:
    """Validate stored originals under root/objects against attachments rows and detect orphans."""
    problems: list[str] = []
    rows = connection.execute(
        text(
            "SELECT storage_key, byte_size, sha256 FROM attachments WHERE state <> 'pending_delete'"
        )
    ).all()
    if expected_local is not None and len(rows) != expected_local:
        problems.append(f"attachments={len(rows)} (expected {expected_local})")
    objects_root = root / "objects"
    expected_paths: set[Path] = set()
    for storage_key, byte_size, expected_sha in rows:
        key = Path(str(storage_key))
        if key.is_absolute() or ".." in key.parts or key.parts[:1] != ("objects",):
            problems.append(f"invalid storage key {storage_key}")
            continue
        path = root / key
        expected_paths.add(path)
        if path.is_symlink() or not path.is_file():
            problems.append(f"missing original {storage_key}")
            continue
        if path.stat().st_size != int(byte_size):
            problems.append(f"size mismatch for {storage_key}")
            continue
        actual_sha = hashlib.sha256(path.read_bytes()).hexdigest()
        if actual_sha != str(expected_sha):
            problems.append(f"checksum mismatch for {storage_key}")
    if objects_root.exists():
        actual_paths = {
            item for item in objects_root.rglob("*") if item.is_file() or item.is_symlink()
        }
        orphans = sorted(
            str(item.relative_to(objects_root)) for item in actual_paths - expected_paths
        )
        if orphans:
            problems.append(f"orphan originals: {', '.join(orphans[:5])}")
    return problems


def verify_showcase(database: Session, root: Path) -> Record:
    """Verify a promoted DEV showcase database, ledger, and stored originals against the plan."""
    connection = database.connection()
    db_revision = connection.execute(
        text("SELECT version_num FROM alembic_version")
    ).scalar_one_or_none()
    head = golden.code_head()
    ledger = golden.read_ledger(root)
    if (
        db_revision != head
        or not ledger
        or ledger.get("profile") != PROFILE
        or ledger.get("dataset") != "florabase-showcase"
        or ledger.get("state") != "ready"
        or ledger.get("schema_revision") != head
        or ledger.get("plan_sha256") != plan.digest()
        or not ledger.get("content_sha256")
    ):
        return {
            "state": "baseline-unavailable",
            "profile": PROFILE,
            "schema_revision": head,
            "database_revision": db_revision,
            "plan_sha256": plan.digest(),
        }
    content = plan.load_content()
    actual_tables = logical_table_digests(connection)
    actual_digest = hashlib.sha256(
        json.dumps(actual_tables, sort_keys=True).encode("utf-8")
    ).hexdigest()
    if actual_digest == ledger["content_sha256"]:
        mismatches = _count_mismatches(connection, content)
        media_issues = _media_problems(
            connection, root, expected_local=int(ledger.get("local_photos", 0))
        )
        if mismatches or media_issues:
            return {
                "state": "domain-invalid",
                "profile": PROFILE,
                "mismatches": mismatches,
                "media_issues": media_issues,
            }
        return {
            "state": "baseline-verified",
            "profile": PROFILE,
            "schema_revision": head,
            "plan_sha256": plan.digest(),
            "content_sha256": actual_digest,
        }
    # Content differs from the seeded baseline; distinguish valid operator edits from damage.
    users = int(
        connection.execute(
            text("SELECT count(*) FROM users WHERE owner = true AND enabled = true")
        ).scalar_one()
    )
    settings_rows = int(
        connection.execute(
            text("SELECT count(*) FROM application_settings WHERE id = 1")
        ).scalar_one()
    )
    identities = int(
        connection.execute(text("SELECT count(*) FROM botanical_identities")).scalar_one()
    )
    media_issues = _media_problems(connection, root, expected_local=None)
    expected_tables = ledger.get("table_digests")
    changed_tables = (
        sorted(
            name
            for name in set(actual_tables) | set(expected_tables)
            if actual_tables.get(name) != expected_tables.get(name)
        )
        if isinstance(expected_tables, dict)
        else []
    )
    if users != 1 or settings_rows != 1 or identities == 0 or media_issues:
        return {
            "state": "domain-invalid",
            "profile": PROFILE,
            "reason": "missing required owner, settings, botanical identities, or valid originals",
            "changed_tables": changed_tables,
            "media_issues": media_issues,
        }
    return {
        "state": "invariant-valid-baseline-modified",
        "profile": PROFILE,
        "schema_revision": head,
        "plan_sha256": plan.digest(),
        "expected_content_sha256": ledger["content_sha256"],
        "actual_content_sha256": actual_digest,
        "changed_tables": changed_tables,
    }


def _enrich_local_references(
    client: TestClient,
    settings: Settings,
    identity_ids: list[str],
    *,
    demo_target: bool,
) -> dict[str, int] | str:
    """Run local WFO and WCVP enrichment through the real API and verify outcomes (DEMO-003 B3)."""
    configured: list[str] = []
    if settings.wfo_snapshot_path is not None:
        configured.append("wfo")
    if settings.wcvp_v16_snapshot_path is not None or settings.wcvp_snapshot_path is not None:
        configured.append("wcvp")

    if not configured:
        return "not_configured"

    sources_resp = client.get(f"{API}/enrichment-sources")
    if sources_resp.status_code != 200:
        raise ShowcaseError(f"Local reference status check failed: HTTP {sources_resp.status_code}")
    sources_by_key = {
        str(item["key"]): item for item in sources_resp.json() if isinstance(item, dict)
    }
    not_ready = [
        f"{key} (availability={sources_by_key.get(key, {}).get('availability', 'missing')})"
        for key in configured
        if sources_by_key.get(key, {}).get("availability") != "ready"
    ]
    if not_ready:
        if demo_target:
            raise ShowcaseError(
                "Configured local reference source(s) not ready in demo target: "
                + ", ".join(not_ready)
            )
        return "not_configured"

    if not identity_ids:
        return {"linked": 0, "needs_review": 0, "not_found": 0}

    run_resp = client.post(
        f"{API}/enrichment/run",
        json={"identity_ids": identity_ids},
        headers={"Idempotency-Key": str(uuid7())},
    )
    if run_resp.status_code >= 400:
        raise ShowcaseError(
            f"Local reference enrichment failed: {run_resp.status_code} {run_resp.text[:400]}"
        )
    body = run_resp.json()
    failed_count = int(body.get("failed", 0))
    unavailable_count = int(body.get("unavailable", 0))
    bad_results: list[str] = []
    for res in body.get("results", []):
        outcome = res.get("outcome")
        per_source = res.get("sources") or {}
        bad_sources = [
            f"{src}={st}" for src, st in per_source.items() if st in ("failed", "unavailable")
        ]
        if outcome in ("failed", "unavailable") or bad_sources:
            bad_results.append(
                f"{res.get('identity_id')} (outcome={outcome}, sources={','.join(bad_sources)})"
            )
    if failed_count > 0 or unavailable_count > 0 or bad_results:
        raise ShowcaseError(
            f"Local reference enrichment reported failed={failed_count}, "
            f"unavailable={unavailable_count}: {'; '.join(bad_results[:10])}"
        )
    return {
        "linked": int(body.get("linked", 0)),
        "needs_review": int(body.get("needs_review", 0)),
        "not_found": int(body.get("not_found", 0)),
    }


def _warm_and_verify_thumbnails(client: TestClient, expected_local_photos: int) -> int:
    """Pre-warm and verify every local thumbnail in demo provisioning mode."""
    items: list[dict[str, Any]] = []
    offset = 0
    page_size = 100
    while True:
        media_resp = client.get(
            f"{API}/media-assets", params={"limit": page_size, "offset": offset}
        )
        if media_resp.status_code != 200:
            raise ShowcaseError(
                f"Thumbnail verification failed to list media: {media_resp.status_code}"
            )
        payload = media_resp.json()
        batch = payload["items"] if isinstance(payload, dict) else payload
        if not batch:
            break
        items.extend(batch)
        if len(batch) < page_size:
            break
        offset += len(batch)
    warmed = 0
    for item in items:
        if not item.get("thumbnail_url"):
            continue
        thumb = client.get(f"{API}/media-assets/{item['id']}/thumbnail")
        if thumb.status_code != 200 or not thumb.content:
            raise ShowcaseError(
                f"Thumbnail pre-warm failed for asset {item['id']}: HTTP {thumb.status_code}"
            )
        warmed += 1
    if warmed != expected_local_photos:
        raise ShowcaseError(
            f"Thumbnail count mismatch: warmed {warmed}, expected {expected_local_photos}"
        )
    return warmed


def generate(
    engine: Engine,
    root: Path,
    settings: Settings,
    *,
    anchor: date,
    pack_root: Path | None = None,
    gbif_pack_path: Path | None = None,
    demo_target: bool = False,
    fail_at: str | None = None,
) -> Record:
    content, photos, articles = plan.load_content(), plan.load_photos(), plan.load_articles()
    if found := plan.problems(content, photos, anchor) + plan.article_problems(content, articles):
        raise ShowcaseError(f"Content is inconsistent: {found[0]}")
    pack = read_pack(pack_root, photos)
    gbif_pack = gbif_pack_mod.load_gbif_pack(gbif_pack_path) if gbif_pack_path else None
    existing: Record | None = golden.read_ledger(root)
    if existing is not None:
        if (
            not demo_target
            and existing.get("plan_sha256") == plan.digest()
            and existing.get("state") == "ready"
        ):
            return existing
        raise ShowcaseError("This instance already holds another dataset; no data changed")
    with Session(engine) as database:
        golden.require_pristine(database, root)
    ledger: Record = {
        "dataset": content["dataset"],
        "version": content["schema_version"],
        "profile": PROFILE,
        "seed": 0,
        "anchor_date": anchor.isoformat(),
        "volume": len(content["plants"]),
        "plan_sha256": plan.digest(),
        "schema_revision": golden.code_head(),
        "state": "ready",
        "local_photos": len(pack),
    }
    try:
        with engine.connect() as connection, connection.begin():
            # A fresh database has no statistics yet, so JIT would compile every small query.
            connection.exec_driver_sql("SET LOCAL jit = off")
            with owner_client(connection, settings, random_password=demo_target) as client:
                builder = Builder(client, content, anchor)
                builder.build()
                builder.photos(photos, pack)
                identity_ids = [builder.ids[row["key"]] for row in content["identities"]]
                local_refs = _enrich_local_references(
                    client, settings, identity_ids, demo_target=demo_target
                )
                by_name = {
                    row["scientific_name"]: UUID(builder.ids[row["key"]])
                    for row in content["identities"]
                }
                with Session(bind=connection, join_transaction_mode="create_savepoint") as db:
                    ledger["articles"] = showcase_articles.import_articles(db, by_name, articles)
                    db.commit()
                if gbif_pack is not None:
                    with Session(bind=connection, join_transaction_mode="create_savepoint") as db:
                        ledger["gbif_grids"] = gbif_pack_mod.import_gbif_pack(
                            db, by_name, gbif_pack, require_complete=demo_target
                        )
                        db.commit()
                if demo_target:
                    _verify_database_counts(connection, content)
                    ledger["warmed_thumbnails"] = _warm_and_verify_thumbnails(client, len(pack))
                ledger["local_references"] = local_refs
                if fail_at == "end":
                    raise ShowcaseError("Injected failure before completion")
            ledger["records"] = builder.ids
            table_digests = logical_table_digests(connection)
            ledger["table_digests"] = table_digests
            ledger["content_sha256"] = hashlib.sha256(
                json.dumps(table_digests, sort_keys=True).encode("utf-8")
            ).hexdigest()
            # Last write before the commit: a ledger exists only beside a complete collection.
            golden.write_ledger(root, ledger)
    except Exception:
        for child in root.iterdir():  # Proven empty above, so everything here is this run's own.
            shutil.rmtree(child) if child.is_dir() else child.unlink()
        raise
    return ledger


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("action", choices=["generate"])
    parser.add_argument("--copy", help="golden_<name>: fill that disposable test copy")
    parser.add_argument(
        "--demo-target",
        action="store_true",
        help="DEMO-003: fill migrated-empty florabase_demo_next + media.next with random owner password",
    )
    parser.add_argument("--photos", type=Path, help="photo pack directory; links only without it")
    parser.add_argument("--gbif-pack", type=Path, help="optional validated static GBIF grids JSON")
    parser.add_argument("--anchor", type=date.fromisoformat, help="YYYY-MM-DD, default today")
    parser.add_argument(
        "--fail-at", choices=["end"], help="Regression hook: fail before the commit"
    )
    args = parser.parse_args()
    descriptor = None
    try:
        settings = get_settings()
        if args.demo_target and args.copy:
            raise ShowcaseError("--demo-target and --copy cannot be combined")
        if args.copy:
            os.environ.update(golden.copy_environment(args.copy, settings))
            get_settings.cache_clear()
            get_engine.cache_clear()
            settings = get_settings()
        if not args.demo_target:
            descriptor = golden.lock_copy(golden.configured_copy(settings))
        golden.deny_network()
        with Session(get_engine()) as database:
            root = (
                require_demo_target(settings, database)
                if args.demo_target
                else golden.require_target(settings, database)
            )
        ledger = generate(
            get_engine(),
            root,
            settings,
            anchor=args.anchor or date.today(),
            pack_root=args.photos,
            gbif_pack_path=args.gbif_pack,
            demo_target=args.demo_target,
            fail_at=args.fail_at,
        )
        print(
            json.dumps(
                {
                    "state": ledger["state"],
                    "anchor_date": ledger["anchor_date"],
                    "records": len(ledger["records"]),
                    "local_photos": ledger["local_photos"],
                    "warmed_thumbnails": ledger.get("warmed_thumbnails", 0),
                    "gbif_grids": ledger.get("gbif_grids", 0),
                    "articles": ledger.get("articles", 0),
                    "local_references": ledger.get("local_references", "not_configured"),
                }
            )
        )
        return 0
    except Exception as error:
        print(f"Showcase refused/failed: {type(error).__name__}: {error}", file=sys.stderr)
        return 1
    finally:
        if descriptor is not None:
            os.close(descriptor)


if __name__ == "__main__":
    raise SystemExit(main())
