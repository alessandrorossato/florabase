#!/usr/bin/env python3
"""DEMO-002 showcase content, credits and photo download checks; no database, no network."""

from __future__ import annotations

import copy
import io
import json
import tempfile
import unittest
import urllib.error
from datetime import date, timedelta
from email.message import Message
from pathlib import Path
from unittest import mock

import showcase_gbif_pack as gbif_pack
import showcase_photos
import showcase_plan as plan

ANCHOR = date(2026, 12, 22)
JPEG = b"\xff\xd8\xff\xe0" + b"0" * 80 + b"\xff\xd9"


class ContentTest(unittest.TestCase):
    def setUp(self) -> None:
        self.content = plan.load_content()
        self.photos = plan.load_photos()

    def record(self, kind: str, key: str) -> plan.Record:
        found: plan.Record = next(row for row in self.content[kind] if row["key"] == key)
        return found

    def assert_problem(self, text: str) -> None:
        found = plan.problems(self.content, self.photos, ANCHOR)
        self.assertTrue(any(text in problem for problem in found), found[:5])

    def test_content_is_consistent_on_every_day_of_three_years(self) -> None:
        self.assertEqual(plan.reference_problems(self.content, self.photos), [])
        current = date(2026, 1, 1)
        while current < date(2029, 1, 1):  # Includes 29 February 2028.
            self.assertEqual(plan.date_problems(self.content, current), [])
            current += timedelta(days=1)

    def test_damaged_content_is_reported(self) -> None:
        original = copy.deepcopy(self.content)
        damages = (
            ("plants", "p-fig", "acquisition", "a-none", "unknown acquisition"),
            ("plants", "p-fig", "entry", "+3d", "in the future"),
            ("plants", "p-fig-a", "entry", "S02-16/1", "comes before its source"),
            ("attempts", "t-fig-1", "rooted", 9, "more rooted"),
            ("attempts", "t-fig-1", "count", 9, "cuttings used of"),
            ("sowings", "s-tom-1", "count", 5, "more seedlings than seeds"),
            ("sowings", "s-tom-1", "count", 90, "seeds sown of"),
            ("cutting_lots", "c-fig", "identity", "vine", "species differs"),
            ("identity_notes", "n-fig", "text", "   ", "empty identity note"),
            ("moves", "m-baobab", "to", "nowhere", "unknown move destination"),
            ("moves", "m-baobab", "targets", [["orders", "o-veg3"]], "unknown move target"),
            ("moves", "m-baobab", "on", "+5d", "in the future"),
            (
                "saved_views",
                "sv-orders-selva",
                "state",
                {"supplier_id": {"$ref": "missing"}},
                "unknown saved view ref",
            ),
        )
        for kind, key, field, value, message in damages:
            with self.subTest(key=key, field=field, value=value):
                self.content = copy.deepcopy(original)
                self.record(kind, key)[field] = value
                self.assert_problem(message)

    def test_only_open_licences_with_complete_credits(self) -> None:
        for field, value, message in (
            ("licence", "CC BY-NC-SA 4.0", "is not accepted"),
            ("licence", "CC BY-ND 2.0", "is not accepted"),
            ("author", "", "incomplete credits"),
            ("author", "Someone (write to someone@example)", "not a name"),
            ("author", "Someone " + "licence text " * 10, "not a name"),
            ("licence_url", "http://example.org", "incomplete credits"),
            ("image_url", "https://example.org/x.jpg", "the photo is not on"),
            ("image_url", "https://upload.wikimedia.org.example.org/x.jpg", "the photo is not on"),
            ("cover", False, "0 covers"),
        ):
            with self.subTest(field=field, value=value):
                self.photos = plan.load_photos()
                self.photos[0][field] = value
                self.assert_problem(message)

    def test_credits_page_is_current(self) -> None:
        page = (plan.FIXTURES / "CREDITS.md").read_text(encoding="utf-8")
        self.assertEqual(
            page,
            plan.credits_page(self.photos, plan.load_articles()),
            "run showcase_plan.py credits",
        )

    def test_texts_are_short_credited_and_about_the_collection(self) -> None:
        self.assertEqual(plan.article_problems(self.content, plan.load_articles()), [])
        for field, value, message in (
            ("scientific_name", "Ginkgo biloba", "an article without a species"),
            ("lead", "", "empty or too long"),
            ("sections", [{"text": "x" * 10_001}], "empty or too long"),
            ("source_url", "https://example.org/wiki/Acanthus", "incomplete credits"),
            ("revision_id", None, "incomplete credits"),
        ):
            with self.subTest(field=field):
                pack = plan.load_articles()
                pack["articles"][0][field] = value
                found = plan.article_problems(self.content, pack)
                self.assertTrue(any(message in problem for problem in found), found)

    def test_dates_keep_their_precision_and_skip_what_has_not_happened(self) -> None:
        self.assertEqual(plan.partial("Y/3", ANCHOR), {"precision": "year", "year": 2023})
        self.assertEqual(
            plan.partial("M09/2", ANCHOR), {"precision": "month", "year": 2024, "month": 9}
        )
        self.assertEqual(plan.day("@+60d", ANCHOR, date(2026, 1, 1)), date(2026, 3, 2))
        event = {"kind": "repotting", "on": "S03-20/0"}
        self.assertEqual(plan.occurrences(event, date.min, date(2026, 3, 19)), [])
        self.assertEqual(plan.occurrences(event, date.min, ANCHOR), [date(2026, 3, 20)])
        water = {"kind": "watering", "every": "7d", "from": "-20d"}
        self.assertEqual(
            plan.occurrences(water, ANCHOR - timedelta(days=10), ANCHOR),
            [ANCHOR - timedelta(days=10), ANCHOR - timedelta(days=3)],
        )
        with self.assertRaises(ValueError):
            plan.day("yesterday", ANCHOR)


def refusal(code: int, retry_after: str | None = None) -> urllib.error.HTTPError:
    headers = Message()
    if retry_after:
        headers["Retry-After"] = retry_after
    return urllib.error.HTTPError("https://upload.wikimedia.org/x.jpg", code, "", headers, None)


class PhotoDownloadTest(unittest.TestCase):
    def fetch(self, *answers: bytes | urllib.error.HTTPError) -> tuple[bytes, list[float]]:
        pending = list(answers)
        waits: list[float] = []

        def get(_: str) -> bytes:
            answer = pending.pop(0)
            if isinstance(answer, bytes):
                return answer
            raise answer

        return showcase_photos.fetch("https://x", get=get, sleep=waits.append), waits

    def test_waits_as_long_as_the_server_asks(self) -> None:
        body, waits = self.fetch(refusal(429, "120"), refusal(429), JPEG)
        self.assertEqual((body, waits), (JPEG, [120, 60]))

    def test_gives_up_on_other_errors_and_after_repeated_refusals(self) -> None:
        with self.assertRaises(urllib.error.HTTPError):
            self.fetch(refusal(404))
        with self.assertRaises(urllib.error.HTTPError):
            self.fetch(*[refusal(429, "1")] * showcase_photos.ATTEMPTS)

    def test_refuses_an_incomplete_photo(self) -> None:
        for body in (b"<html>", JPEG[:-2]):
            with self.assertRaises(ValueError):
                self.fetch(body)

    def test_stops_reading_an_oversized_answer(self) -> None:
        with mock.patch.object(showcase_photos, "MAX_BYTES", len(JPEG)):
            for body, accepted in ((JPEG, True), (JPEG + b"0" * 1000, False)):
                answer = io.BytesIO(body)
                with (
                    self.subTest(accepted=accepted),
                    mock.patch("urllib.request.urlopen", return_value=answer),
                    mock.patch.object(answer, "read", wraps=answer.read) as read,
                ):
                    if accepted:
                        self.assertEqual(showcase_photos.download("https://x"), body)
                    else:
                        with self.assertRaises(ValueError):
                            showcase_photos.download("https://x")
                    read.assert_called_once_with(len(JPEG) + 1)


class GbifPackTest(unittest.TestCase):
    def sample_pack(self) -> gbif_pack.PackRecord:
        return {
            "schema_version": 1,
            "source": "GBIF",
            "attribution": gbif_pack.ATTRIBUTION,
            "fetched_at": "2026-12-23T00:00:00+00:00",
            "checklist_key": "7ddf754f-d193-4cc9-b351-99906754a03b",
            "items": [
                {
                    "scientific_name": "Aloe vera",
                    "external_id": "C46V",
                    "canonical_name": "Aloe vera",
                    "rank": "SPECIES",
                    "taxonomic_status": "ACCEPTED",
                    "total_matching_records": 4200,
                    "eligible_mapped_records": 3100,
                    "resolution": 512,
                    "cell_count": 3,
                    "bounds": [-20.0, -35.0, 60.0, 45.0],
                    "cells": {"1": [10, 20], "2": [30], "3": [], "4": [], "5": []},
                }
            ],
        }

    def test_user_agent_uses_repository_url_and_no_email(self) -> None:
        self.assertIn("https://github.com/", gbif_pack.USER_AGENT)
        self.assertNotIn("@", gbif_pack.USER_AGENT)

    def test_valid_pack_round_trips_from_disk(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "gbif.json"
            path.write_text(json.dumps(self.sample_pack()), encoding="utf-8")
            loaded = gbif_pack.load_gbif_pack(path)
            self.assertEqual(loaded["source"], "GBIF")
            self.assertEqual(len(loaded["items"]), 1)
            self.assertEqual(loaded["items"][0]["cell_count"], 3)

    def test_malformed_packs_are_rejected(self) -> None:
        cases: list[tuple[str, object]] = [
            ("schema_version", 2),
            ("source", "UNKNOWN"),
            ("attribution", ""),
            ("fetched_at", "not-a-date"),
            ("items", []),
        ]
        for field, bad_value in cases:
            with self.subTest(field=field):
                broken = self.sample_pack()
                broken[field] = bad_value
                with self.assertRaises(gbif_pack.GbifPackError):
                    gbif_pack.validate_gbif_pack(broken)

        # Item-level validation: mismatched cell_count, out-of-range cell index, bad bounds.
        broken_count = self.sample_pack()
        broken_count["items"][0]["cell_count"] = 99
        with self.assertRaises(gbif_pack.GbifPackError):
            gbif_pack.validate_gbif_pack(broken_count)

        broken_idx = self.sample_pack()
        broken_idx["items"][0]["cells"]["1"] = [512 * 512, 10]
        with self.assertRaises(gbif_pack.GbifPackError):
            gbif_pack.validate_gbif_pack(broken_idx)

        broken_bounds = self.sample_pack()
        broken_bounds["items"][0]["bounds"] = [1.0, 2.0]
        with self.assertRaises(gbif_pack.GbifPackError):
            gbif_pack.validate_gbif_pack(broken_bounds)

        # B1: eligible > 0 with cell_count == 0 must be rejected.
        broken_empty_with_eligible = self.sample_pack()
        broken_empty_with_eligible["items"][0]["cell_count"] = 0
        broken_empty_with_eligible["items"][0]["cells"] = {
            "1": [],
            "2": [],
            "3": [],
            "4": [],
            "5": [],
        }
        with self.assertRaises(gbif_pack.GbifPackError):
            gbif_pack.validate_gbif_pack(broken_empty_with_eligible)

        # B1: pack where every grid is empty must be rejected even if eligible == 0.
        all_empty = self.sample_pack()
        all_empty["items"][0]["total_matching_records"] = 0
        all_empty["items"][0]["eligible_mapped_records"] = 0
        all_empty["items"][0]["cell_count"] = 0
        all_empty["items"][0]["bounds"] = None
        all_empty["items"][0]["cells"] = {"1": [], "2": [], "3": [], "4": [], "5": []}
        with self.assertRaises(gbif_pack.GbifPackError):
            gbif_pack.validate_gbif_pack(all_empty)

        # B1: MAX_GRID_CELLS matches the app's 30,000 cap.
        self.assertEqual(gbif_pack.MAX_GRID_CELLS, 30_000)
        too_many = self.sample_pack()
        too_many["items"][0]["cell_count"] = 30_001
        with self.assertRaises(gbif_pack.GbifPackError):
            gbif_pack.validate_gbif_pack(too_many)


if __name__ == "__main__":
    unittest.main()
