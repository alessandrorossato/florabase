#!/usr/bin/env python3
"""DEMO-002 showcase content: relative dates and consistency checks. No database, no network.

Dates are relative to an anchor day so the collection always looks current:
"-3d", "-2w" or "+4d" from the anchor; "S03-10/1" is 10 March of (anchor year - 1); "M09/2" and
"Y/3" have month and year precision; "@+60d" is counted from the parent record's own date. Only
"S.../0" items (this calendar year) may still be in the future: the generator leaves them out.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from collections.abc import Iterator
from datetime import date, timedelta
from pathlib import Path
from typing import Any

FIXTURES = Path(__file__).resolve().parent / "fixtures/showcase"
PHOTO_HOST = "https://upload.wikimedia.org/"
LICENCES = re.compile(r"(?:Public domain|CC0(?: 1\.0)?|CC BY(?:-SA)? \d\.\d(?: [a-z]{2})?)", re.I)
RELATIVE = re.compile(r"([+-]\d+)([dw])")
SEASONAL = re.compile(r"S(\d\d)-(\d\d)/(\d+)")
MONTH = re.compile(r"M(\d\d)/(\d+)")
ARTICLE_LIMIT = 10_000
YEAR = re.compile(r"Y/(-?\d+)")
AFTER_PARENT = re.compile(r"@\+(\d+)d")
ENDING_EVENTS = {"death", "loss", "transfer", "discarded"}
Record = dict[str, Any]
Content = dict[str, Any]
# Field of a record -> collection its key belongs to.
REFERENCES = {
    "identity": "identities",
    "location": "locations",
    "order": "orders",
    "supplier": "suppliers",
    "site": "sites",
    "acquisition": "acquisitions",
    "sowing": "sowings",
    "attempt": "attempts",
    "group": "groups",
    "lot": "cutting_lots",
    "seed_lot": "seed_lots",
    "cross": "crosses",
}


def load_content(path: Path = FIXTURES / "content.json") -> Content:
    value: Content = json.loads(path.read_text(encoding="utf-8"))
    return value


def load_photos(path: Path = FIXTURES / "photos.json") -> list[Record]:
    value: list[Record] = json.loads(path.read_text(encoding="utf-8"))["photos"]
    return value


def load_articles(path: Path = FIXTURES / "articles.json") -> Record:
    value: Record = json.loads(path.read_text(encoding="utf-8"))
    return value


def digest() -> str:
    """Identifies the curated content, photo manifest and texts that produced a dataset."""
    names = ("content.json", "photos.json", "articles.json")
    return hashlib.sha256(b"".join((FIXTURES / name).read_bytes() for name in names)).hexdigest()


def day(value: str, anchor: date, parent: date | None = None) -> date:
    """The calendar day a content date falls on; imprecise dates use their first day."""
    if match := RELATIVE.fullmatch(value):
        return anchor + timedelta(days=int(match[1]) * (7 if match[2] == "w" else 1))
    if match := SEASONAL.fullmatch(value):
        return date(anchor.year - int(match[3]), int(match[1]), int(match[2]))
    if match := MONTH.fullmatch(value):
        return date(anchor.year - int(match[2]), int(match[1]), 1)
    if match := YEAR.fullmatch(value):
        return date(anchor.year - int(match[1]), 1, 1)
    if (match := AFTER_PARENT.fullmatch(value)) and parent is not None:
        return parent + timedelta(days=int(match[1]))
    raise ValueError(f"Unknown content date {value!r}")


def partial(value: str, anchor: date, parent: date | None = None) -> dict[str, Any]:
    """The same date as an API PartialDate payload, keeping its declared precision."""
    resolved = day(value, anchor, parent)
    if value.startswith("Y"):
        return {"precision": "year", "year": resolved.year}
    if value.startswith("M"):
        return {"precision": "month", "year": resolved.year, "month": resolved.month}
    return exact(resolved)


def exact(value: date) -> dict[str, Any]:
    return {"precision": "day", "year": value.year, "month": value.month, "day": value.day}


def upcoming(value: str, anchor: date) -> bool:
    """A seasonal item of this calendar year that has not happened yet."""
    match = SEASONAL.fullmatch(value)
    return bool(match and match[3] == "0" and day(value, anchor) > anchor)


def occurrences(event: Record, entry: date, anchor: date) -> list[date]:
    """Every day an event happened by the anchor; repeated care starts after the record exists."""
    if "every" not in event:
        return [] if upcoming(event["on"], anchor) else [day(event["on"], anchor)]
    step = abs((day("+" + event["every"], anchor) - anchor).days)
    current, found = max(day(event["from"], anchor), entry), []
    while current <= anchor:
        found.append(current)
        current += timedelta(days=step)
    return found


def conversions(content: Content) -> Iterator[tuple[Record, Record]]:
    for harvest in content["harvests"]:
        for item in harvest["items"]:
            if "convert" in item:
                yield harvest, item["convert"]


def index(content: Content) -> dict[str, dict[str, Record]]:
    """Records by collection and key; seed lots include the ones harvests produce."""
    found = {
        kind: {record["key"]: record for record in records}
        for kind, records in content.items()
        if isinstance(records, list)
    }
    for harvest, seed in conversions(content):
        found["seed_lots"][seed["seed_lot"]] = {
            "key": seed["seed_lot"],
            "identity": seed["identity"],
            "acquired": harvest["on"],
            "quantity": {"count": seed["count"], "approx": seed.get("approx", False)},
        }
    return found


def _extract_refs(value: Any) -> Iterator[str]:
    if isinstance(value, dict):
        if set(value.keys()) == {"$ref"} and isinstance(value["$ref"], str):
            yield value["$ref"]
        else:
            for item in value.values():
                yield from _extract_refs(item)
    elif isinstance(value, list):
        for item in value:
            yield from _extract_refs(item)


def reference_problems(content: Content, photos: list[Record]) -> list[str]:
    """Anchor-independent checks: keys, quantities, origins, photos and licences."""
    found: list[str] = []
    records = index(content)
    for kind, rows in content.items():
        if not isinstance(rows, list):
            continue
        found += [
            f"{kind}: duplicate {key}"
            for key, count in Counter(row["key"] for row in rows).items()
            if count > 1
        ]
        for row in rows:
            for field, target in REFERENCES.items():
                if row.get(field) is not None and row[field] not in records[target]:
                    found.append(f"{row['key']}: unknown {field} {row[field]}")
    if found:
        return found  # Later checks follow these references.
    mothers = {**records["plants"], **records["groups"]}
    for lot in content["cutting_lots"]:
        used = sum(row["count"] for row in content["attempts"] if row["lot"] == lot["key"])
        if used > lot["count"]:
            found.append(f"{lot['key']}: {used} cuttings used of {lot['count']}")
        if "mother" in lot and mothers[lot["mother"]]["identity"] != lot["identity"]:
            found.append(f"{lot['key']}: species differs from its mother")
    for attempt in content["attempts"]:
        plants = sum(row.get("attempt") == attempt["key"] for row in content["plants"])
        if (attempt["rooted"] or 0) > attempt["count"] or plants > (attempt["rooted"] or 0):
            found.append(f"{attempt['key']}: more rooted or potted cuttings than started")
    for sowing in content["sowings"]:
        germinated = sum(count for _, count in sowing["germination"] or [])
        if sowing["count"] and germinated > sowing["count"]:
            found.append(f"{sowing['key']}: more seedlings than seeds")
    for key, lot in records["seed_lots"].items():
        sown = sum(row["count"] or 0 for row in content["sowings"] if row["seed_lot"] == key)
        if sown > (lot["quantity"] or {}).get("count", sown):
            found.append(f"{key}: {sown} seeds sown of {lot['quantity']['count']}")
    linked = {
        row.get("acquisition")
        for kind in ("seed_lots", "plants", "groups", "cutting_lots")
        for row in content[kind]
    }
    found += [
        f"{key}: acquisition without material" for key in records["acquisitions"].keys() - linked
    ]
    for plant in content["plants"]:
        if plant["origin"] in {"sowing", "cutting"}:
            if plant.get("acquisition"):
                found.append(f"{plant['key']}: a derived plant inherits its acquisition")
            if not (plant.get("sowing") or plant.get("group") or plant.get("attempt")):
                found.append(f"{plant['key']}: no parent record")
    seen_notes: set[str] = set()
    for note in content.get("identity_notes", ()):
        if not str(note.get("text") or "").strip():
            found.append(f"{note['key']}: empty identity note")
        if note["identity"] in seen_notes:
            found.append(f"{note['key']}: duplicate note for {note['identity']}")
        seen_notes.add(note["identity"])
    keys = {key for rows in records.values() for key in rows}
    for view in content.get("saved_views", ()):
        if not str(view.get("name") or "").strip() or not str(view.get("surface") or "").strip():
            found.append(f"{view['key']}: incomplete saved view")
        for ref_key in _extract_refs(view.get("state") or {}):
            if ref_key not in keys:
                found.append(f"{view['key']}: unknown saved view ref {ref_key}")
    movable_kinds = {"seed_lots", "sowings", "groups", "plants", "cutting_lots"}
    for move in content.get("moves", ()):
        if move.get("to") not in records["locations"]:
            found.append(f"{move['key']}: unknown move destination {move.get('to')}")
        if not move.get("targets"):
            found.append(f"{move['key']}: move without targets")
        for target_kind, target_key in move.get("targets", ()):
            if target_kind not in movable_kinds or target_key not in records[target_kind]:
                found.append(f"{move['key']}: unknown move target {target_kind}/{target_key}")
    covers = Counter(photo["identity"] for photo in photos if photo["cover"])
    found += [f"{key}: {covers[key]} covers" for key in records["identities"] if covers[key] != 1]
    for photo in photos:
        if not LICENCES.fullmatch(photo["licence"]):
            found.append(f"{photo['id']}: licence {photo['licence']} is not accepted")
        links = [photo["source_page"], photo["image_url"], photo["licence_url"] or "https://"]
        if not photo["author"] or not all(link.startswith("https://") for link in links):
            found.append(f"{photo['id']}: incomplete credits")
        if not photo["image_url"].startswith(PHOTO_HOST):
            found.append(f"{photo['id']}: the photo is not on {PHOTO_HOST}")
        if "@" in photo["author"] or len(photo["author"]) > 80:
            found.append(f"{photo['id']}: the author is a note, not a name")
        if "hidden_from_gallery" in photo and not isinstance(photo["hidden_from_gallery"], bool):
            found.append(f"{photo['id']}: hidden_from_gallery must be boolean")
        found += [
            f"{photo['id']}: unknown record {key}" for key in photo["records"] if key not in keys
        ]
    return found


def date_problems(content: Content, anchor: date) -> list[str]:
    """Nothing in the future, and every record after the one it comes from."""
    found: list[str] = []
    records = index(content)
    mothers = {**records["plants"], **records["groups"]}

    def after(earlier: date, later: date, name: str) -> None:
        if later < earlier:
            found.append(f"{anchor}: {name} on {later} comes before its source on {earlier}")
        if later > anchor:
            found.append(f"{anchor}: {name} on {later} is in the future")

    for lot in records["seed_lots"].values():
        after(date.min, day(lot["acquired"], anchor), lot["key"])
    for row in content["acquisitions"]:
        after(date.min, day(row["received_on"], anchor), row["key"])
    for row in content["orders"]:
        after(date.min, day(row["on"], anchor), row["key"])
    for row in content["sowings"]:
        start = day(row["on"], anchor)
        after(day(records["seed_lots"][row["seed_lot"]]["acquired"], anchor), start, row["key"])
        for days, _ in row["germination"] or []:
            after(start, start + timedelta(days=days), row["key"])
    for row in [*content["plants"], *content["groups"]]:
        entry = day(row["entry"], anchor)
        after(date.min, entry, row["key"])
        for field, kind, start_field in (
            ("sowing", "sowings", "on"),
            ("attempt", "attempts", "on"),
            ("group", "groups", "entry"),
            ("order", "orders", "on"),
        ):
            if field in row:
                after(day(records[kind][row[field]][start_field], anchor), entry, row["key"])
        last = date.min
        for event in sorted(row.get("events", []), key=lambda item: item["kind"] in ENDING_EVENTS):
            for happened in occurrences(event, entry, anchor):
                after(entry, happened, f"{row['key']} {event['kind']}")
                if event["kind"] in ENDING_EVENTS:
                    after(last, happened, f"{row['key']} {event['kind']}")
                last = max(last, happened)
    for row in content["cutting_lots"]:
        mother = mothers[row["mother"]]["entry"] if "mother" in row else None
        after(day(mother, anchor) if mother else date.min, day(row["taken"], anchor), row["key"])
    for row in content["attempts"]:
        start = previous = day(row["on"], anchor)
        after(day(records["cutting_lots"][row["lot"]]["taken"], anchor), start, row["key"])
        rooted = None
        for item in row["observations"]:
            happened = day(item["on"], anchor, start)
            after(previous, happened, row["key"])
            previous = happened
            rooted = happened if item["stage"] == "rooted" and rooted is None else rooted
        if "ended" in row:
            after(previous, day(row["ended"], anchor, start), row["key"])
        for plant in content["plants"]:
            if plant.get("attempt") == row["key"] and rooted:
                after(rooted, day(plant["entry"], anchor), plant["key"])
    for kind, field, source in (
        ("harvests", "on", "source"),
        ("crosses", "on", "seed_parent"),
        ("identifications", "on", "target"),
    ):
        for row in content[kind]:
            after(day(mothers[row[source]]["entry"], anchor), day(row[field], anchor), row["key"])
    start_fields = {
        "plants": "entry",
        "groups": "entry",
        "seed_lots": "acquired",
        "sowings": "on",
        "cutting_lots": "taken",
    }
    for row in content.get("moves", ()):
        moved = day(row["on"], anchor)
        after(date.min, moved, row["key"])
        for target_kind, target_key in row["targets"]:
            target_row = records[target_kind][target_key]
            move_start_field = start_fields.get(target_kind)
            if move_start_field and move_start_field in target_row:
                after(day(target_row[move_start_field], anchor), moved, row["key"])
    return found


def article_problems(content: Content, pack: Record) -> list[str]:
    """Texts belong to a species of the collection, are short, and can be credited."""
    found: list[str] = []
    species = {row["scientific_name"] for row in content["identities"]}
    names = [row["scientific_name"] for row in pack["articles"]]
    found += [f"{name}: two articles" for name, count in Counter(names).items() if count > 1]
    for row in pack["articles"]:
        name = row["scientific_name"]
        if name not in species:
            found.append(f"{name}: an article without a species")
        if not row["lead"] or sum(len(part["text"]) for part in row["sections"]) > ARTICLE_LIMIT:
            found.append(f"{name}: the article is empty or too long")
    for row in [*pack["articles"], *(row for row in pack["taxa"] if row["title"])]:
        start = f"https://{row['language']}.wikipedia.org/wiki/"
        if not row["source_url"].startswith(start) or not row["revision_id"]:
            found.append(f"{row['scientific_name']}: incomplete credits")
    return found


def problems(content: Content, photos: list[Record], anchor: date) -> list[str]:
    return reference_problems(content, photos) or date_problems(content, anchor)


def _wikipedia_credit(row: Record) -> str:
    page = row["source_url"].replace("(", "%28").replace(")", "%29")
    version = f"https://{row['language']}.wikipedia.org/w/index.php?oldid={row['revision_id']}"
    return (
        f"| *{row['scientific_name']}* | [{row['title']}]({page}) "
        f"| [{row['revision_id']}]({version}) |"
    )


def credits_page(photos: list[Record], pack: Record) -> str:
    """The human-readable credits that travel with the photo pack and the texts."""
    lines = [
        "# Photo and text credits",
        "",
        "Generated by `python3 scripts/showcase_plan.py credits` from `photos.json` and",
        "`articles.json`. Do not edit.",
        "",
        "## Photos",
        "",
        "Every photo comes from Wikimedia Commons, resized there to at most 1280 pixels wide and not",
        "changed otherwise. A photo under a CC BY-SA licence stays under that licence.",
        "",
        "| Photo | Shows | Author | Licence | Source |",
        "| --- | --- | --- | --- | --- |",
    ]
    for photo in photos:
        author = " ".join(photo["author"].split()).replace("|", "\\|")
        licence = photo["licence"]
        if photo.get("licence_url"):
            licence = f"[{licence}]({photo['licence_url']})"
        page = photo["source_page"].replace("(", "%28").replace(")", "%29")
        lines.append(
            f"| `{photo['id']}` | {photo['caption']} | {author} | {licence} | [Commons]({page}) |"
        )
    day = pack["retrieved_at"][:10]
    lines += [
        "",
        "## Texts",
        "",
        f"The texts in `articles.json` come from Wikipedia, as it was on {day}. Their authors are",
        "listed in each article's history. They are under",
        "[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) and stay under that licence.",
        "Florabase shortened them and left out pictures, tables and notes.",
        "",
        "| Species | Article | Version |",
        "| --- | --- | --- |",
        *(_wikipedia_credit(row) for row in pack["articles"]),
        "",
        "Full shortened articles for featured orders, families and genera:",
        "",
        "| Taxon | Article | Version |",
        "| --- | --- | --- |",
        *(_wikipedia_credit(row) for row in pack.get("taxon_articles", ())),
        "",
        "The first sentences about each order, family and genus:",
        "",
        "| Taxon | Article | Version |",
        "| --- | --- | --- |",
        *(_wikipedia_credit(row) for row in pack["taxa"] if row["title"]),
    ]
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("action", choices=["check", "credits"])
    args = parser.parse_args()
    content, photos, articles = load_content(), load_photos(), load_articles()
    if args.action == "credits":
        (FIXTURES / "CREDITS.md").write_text(credits_page(photos, articles), encoding="utf-8")
        return 0
    found = problems(content, photos, date.today()) + article_problems(content, articles)
    for problem in found:
        print(problem)
    print(f"Showcase content: {len(found)} problems, {len(photos)} photos")
    return bool(found)


if __name__ == "__main__":
    raise SystemExit(main())
