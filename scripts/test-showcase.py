#!/usr/bin/env python3
"""DEMO-002 showcase content, credits and photo download checks; no database, no network."""

from __future__ import annotations

import copy
import io
import unittest
import urllib.error
from datetime import date, timedelta
from email.message import Message
from unittest import mock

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
        self.assertEqual(page, plan.credits_page(self.photos), "run showcase_plan.py credits")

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


if __name__ == "__main__":
    unittest.main()
