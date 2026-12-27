"""Turn a Wikipedia plain-text extract into sections, and sections into reading groups.

The stored article keeps every section in the article's own order. Grouping happens on read, so a
better rule improves saved articles without asking Wikipedia again.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass, field

from florabase.species_articles.rules import (
    GROUP_ORDER as GROUP_ORDER,
)
from florabase.species_articles.rules import (
    ArticleGroupKey as ArticleGroupKey,
)
from florabase.species_articles.rules import (
    has_health_caution,
    normalize_heading,
    rules_for_language,
)

MAX_HEADING_LENGTH = 255
TOP_LEVEL = 2

_HEADING_RE = re.compile(r"^(={2,6}) *(.+?) *\1 *$", re.MULTILINE)
_REFERENCE_MARK_RE = re.compile(
    r"\[(?:"
    r"\d{1,3}"
    r"|citation[ \u00a0]+needed"
    r"|senza[ \u00a0]+fonte"
    r"|réf\.[ \u00a0]+nécessaire"
    r"|référence[ \u00a0]+nécessaire"
    r"|références[ \u00a0]+souhaitées"
    r"|citation[ \u00a0]+nécessaire"
    r"|selon[ \u00a0]+qui[ \u00a0]*\?"
    r"|cita[ \u00a0]+requerida"
    r"|¿quién\?"
    r")\]",
    re.IGNORECASE,
)
# What is left of a pronunciation once Wikipedia has dropped its sounds: "( or )", "()".
_EMPTY_BRACKETS_RE = re.compile(r"\s*\((?:\s|or|o|,|;)*\)")
# "(, from Latin …": the extract lost a pronunciation there.
_BRACKET_START_RE = re.compile(r"\([\s,;]+")
_SPACES_RE = re.compile(r"[ \t\u00a0]+")


@dataclass(frozen=True, slots=True)
class ArticleSection:
    heading: str
    level: int
    text: str


@dataclass(frozen=True, slots=True)
class GroupedSection:
    # None when the group's own title already says it.
    heading: str | None
    depth: int
    text: str


@dataclass(slots=True)
class ArticleGroup:
    key: ArticleGroupKey
    # Medicinal or food content: the reader sees that it is reported, not advised.
    health_caution: bool = False
    sections: list[GroupedSection] = field(default_factory=list)


def without_lost_sounds(value: str) -> str:
    """Remove what a pronunciation leaves behind in a plain-text extract."""
    return _BRACKET_START_RE.sub("(", _EMPTY_BRACKETS_RE.sub("", value))


def _clean_line(value: str) -> str:
    without_marks = without_lost_sounds(_REFERENCE_MARK_RE.sub("", value))
    collapsed = _SPACES_RE.sub(" ", without_marks)
    return "".join(ch for ch in collapsed if unicodedata.category(ch) != "Cc").strip()


def clean_text(value: str) -> str:
    """One paragraph per line; blank lines and editorial reference marks removed."""
    return "\n".join(cleaned for line in value.splitlines() if (cleaned := _clean_line(line)))


def parse_extract(extract: str) -> tuple[str, list[ArticleSection]]:
    """Split an ``exsectionformat=wiki`` extract into its introduction and ordered sections."""
    matches = list(_HEADING_RE.finditer(extract))
    lead = clean_text(extract[: matches[0].start()] if matches else extract)
    sections: list[ArticleSection] = []
    for index, match in enumerate(matches):
        end = matches[index + 1].start() if index + 1 < len(matches) else len(extract)
        heading = _clean_line(match.group(2))[:MAX_HEADING_LENGTH]
        if heading:
            sections.append(
                ArticleSection(heading, len(match.group(1)), clean_text(extract[match.end() : end]))
            )
    return lead, sections


def _match_text(heading: str, *, normalize_accents: bool) -> str:
    return normalize_heading(heading) if normalize_accents else heading.casefold()


def is_dropped_heading(heading: str, language: str | None = None) -> bool:
    rules = rules_for_language(language)
    text = _match_text(heading, normalize_accents=rules.normalize_accents)
    return rules.dropped.match(text.strip(" :.")) is not None


def group_for_heading(heading: str, language: str | None = None) -> ArticleGroupKey:
    rules = rules_for_language(language)
    text = _match_text(heading, normalize_accents=rules.normalize_accents)
    best: tuple[int, ArticleGroupKey] | None = None
    for key, pattern in rules.groups:
        match = pattern.search(text)
        if match is not None and (best is None or match.start() < best[0]):
            best = (match.start(), key)
    return best[1] if best is not None else "more"


def _top_level_blocks(
    sections: Sequence[ArticleSection], *, language: str | None = None
) -> list[list[ArticleSection]]:
    """Each top-level section with its subsections; dropped and empty headings are gone."""
    blocks: list[list[ArticleSection]] = []
    dropped_level: int | None = None
    for section in sections:
        if dropped_level is not None and section.level > dropped_level:
            continue
        dropped_level = (
            section.level if is_dropped_heading(section.heading, language=language) else None
        )
        if section.level <= TOP_LEVEL or not blocks:
            blocks.append([])
        if dropped_level is None:
            blocks[-1].append(section)
    return [kept for block in blocks if (kept := _without_empty_headings(block))]


def _without_empty_headings(block: list[ArticleSection]) -> list[ArticleSection]:
    """Keep a heading without text only when a deeper section below it has some."""
    kept: list[ArticleSection] = []
    for index, section in enumerate(block):
        if section.text:
            kept.append(section)
            continue
        for below in block[index + 1 :]:
            if below.level <= section.level:
                break
            if below.text:
                kept.append(section)
                break
    return kept


def group_sections(
    sections: Sequence[ArticleSection], language: str | None = None
) -> list[ArticleGroup]:
    """Group sections by subject, in reading order, leaving out groups the article lacks."""
    rules = rules_for_language(language)
    blocks: dict[ArticleGroupKey, list[list[ArticleSection]]] = {}
    for block in _top_level_blocks(sections, language=language):
        blocks.setdefault(group_for_heading(block[0].heading, language=language), []).append(block)

    groups: list[ArticleGroup] = []
    for key in GROUP_ORDER:
        found = blocks.get(key)
        if not found:
            continue
        group = ArticleGroup(key, health_caution=key == "uses")
        # The group's title stands for the article's heading when that is the only one and says
        # the same thing; any other heading stays as the article wrote it.
        plain = rules.plain_headings.get(key, frozenset())
        top_heading = _match_text(found[0][0].heading, normalize_accents=rules.normalize_accents)
        hides_top = len(found) == 1 and top_heading in plain
        for block in found:
            for position, section in enumerate(block):
                if has_health_caution(section.heading, language=language):
                    group.health_caution = True
                hidden = hides_top and position == 0
                depth = 1 if position == 0 or (hides_top and section.level <= 3) else 2
                if hidden and not section.text:
                    continue
                group.sections.append(
                    GroupedSection(None if hidden else section.heading, depth, section.text)
                )
        groups.append(group)
    return groups
