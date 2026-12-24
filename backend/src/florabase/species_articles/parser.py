"""Turn a Wikipedia plain-text extract into sections, and sections into reading groups.

The stored article keeps every section in the article's own order. Grouping happens on read, so a
better rule improves saved articles without asking Wikipedia again.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

ArticleGroupKey = Literal[
    "history",
    "uses",
    "features",
    "description",
    "cultivation",
    "distribution",
    "taxonomy",
    "more",
]

GROUP_ORDER: tuple[ArticleGroupKey, ...] = (
    "history",
    "uses",
    "features",
    "description",
    "cultivation",
    "distribution",
    "taxonomy",
    "more",
)

MAX_HEADING_LENGTH = 255
TOP_LEVEL = 2

_HEADING_RE = re.compile(r"^(={2,6}) *(.+?) *\1 *$", re.MULTILINE)
_REFERENCE_MARK_RE = re.compile(r"\[(?:\d{1,3}|citation needed|senza fonte)\]")
_SPACES_RE = re.compile(r"[ \t\u00a0]+")

# Headings that hold no text to read: references, links, galleries. Matched on the whole heading.
_DROPPED_RE = re.compile(
    r"^(?:(?:general |cited |explanatory |further )?(?:references?|sources?|notes?|footnotes?"
    r"|citations?|bibliography|literature cited|reading|links?)"
    r"(?: and (?:references?|sources?|notes?|further reading|external links))?"
    r"|works cited|see also|external links?|gallery|image gallery|images?|photo gallery"
    r"|note|note al testo|annotazioni|bibliografia.*|voci correlate|altri progetti.*"
    r"|collegamenti esterni|galleria.*|alcune immagini|immagini|riferimenti|fonti)$"
)

# The earliest match in the heading decides: "Cultivation and uses" is cultivation.
_GROUP_PATTERNS: tuple[tuple[ArticleGroupKey, str], ...] = (
    (
        "history",
        r"histor|etymolog|common names?|vernacular|\bnames?\b|naming|symbol|cultur(?:e|al)\b"
        r"|folklore|mytholog|literature|discover|\bart\b|tradition|religio|legend"
        r"|storia|storic|etimolog|nomi\b|\bnome\b|simbol|\bcultura\b|cultural[ei]\b|mitolog"
        r"|letteratura|tradizion|leggend|araldica|\bscopert",
    ),
    (
        "uses",
        r"\buses?\b|\busage|medicin|culinary|\bfood|edib|nutrition|cuisine|herbal|pharmac"
        r"|therap|\btimber|\bwood\b"
        r"|\busi\b|\buso\b|utilizz|impiegh|impiego|medic[ho]|medicinal|cucina|culinar|gastronom"
        r"|alimenta|commestibil|nutrizional|fitoterap|erboris|farmac|officinal|terapeut|\blegno\b"
        r"|propriet[aà]|\bproperties\b",
    ),
    (
        "features",
        r"toxi|poison|carnivor|ecolog|conservation|pollinat|chemi|phytochem|constituent|genom"
        r"|genetic|behaviou?r|adaptation|invasive|threat|trapping|\btrap|fire\b"
        r"|tossic|velen|carnivor|conservazion|impollinaz|chimic|component|principi attivi"
        r"|genetica|curiosit|particolarit|adattament|invasiv|minacc|trappol|stato di",
    ),
    (
        "description",
        r"descri|morpholog|botany|characteristic|appearance|\bleaves|\bfoliage|\bflowers?\b"
        r"|\bfruits?\b|\bseeds?\b|\bgrowth\b"
        r"|morfolog|caratter|aspetto|portamento|\bfogli[ae]\b|\bfior[ei]\b|\bfrutt[oi]\b"
        r"|\bsem[ei]\b|\bradic[ei]\b|\btronco\b|biologia",
    ),
    (
        "cultivation",
        r"cultivation|cultivar|horticultur|propagat|garden|growing|\bcare\b|breeding|production"
        r"|agricultur|pests?\b|diseases?|varieties|harvest"
        r"|coltiva|cultivar|coltura|propagazion|moltiplicazion|giardin|produzion|avversit"
        r"|malatti|parassit|\bvariet[aà]\b|raccolta|potatura|esposizion|irrigazion|\bclima\b",
    ),
    (
        "distribution",
        r"distribution|habitat|\brange\b|occurrence|geograph"
        r"|distribuzion|areale|diffusion|provenienza|\borigin[ei]\b",
    ),
    (
        "taxonomy",
        r"taxonom|classification|systematic|phylogen|subspecies|synonym|subdivision|evolution"
        r"|tassonom|classificazion|sistematic|filogen|sottospeci|sinonim|specie\b|evoluzion",
    ),
)
_COMPILED_GROUPS = tuple((key, re.compile(pattern)) for key, pattern in _GROUP_PATTERNS)

_HEALTH_RE = re.compile(
    r"medic|pharmac|therap|herbal|culinary|\bfood|edib|nutrition|cuisine|toxi|poison"
    r"|farmac|terapeut|fitoterap|erboris|officinal|cucina|culinar|gastronom|alimenta"
    r"|commestibil|nutrizional|tossic|velen|health|research|sanitari|salute|propriet|propert"
    # A heading that names uses next to something else sits in another group.
    r"|\buses?\b|\busage|\busi\b|\buso\b|utili[sz]|utilizz|impiegh?[io]"
    r"|ethnobotan|etnobotan|remed|rimed"
    r"|safety|side effect|sicurezza|effetti collateral|indesiderat"
)

# Headings that only repeat their group's title.
_PLAIN_HEADINGS: dict[ArticleGroupKey, frozenset[str]] = {
    "history": frozenset({"history", "storia"}),
    "uses": frozenset({"uses", "use", "usage", "usi", "uso", "utilizzi", "utilizzo"}),
    "description": frozenset({"description", "descrizione"}),
    "cultivation": frozenset({"cultivation", "coltivazione"}),
    "distribution": frozenset(
        {
            "distribution",
            "distribution and habitat",
            "habitat and distribution",
            "distribuzione",
            "distribuzione e habitat",
            "habitat e distribuzione",
        }
    ),
    "taxonomy": frozenset({"taxonomy", "tassonomia"}),
}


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


def _clean_line(value: str) -> str:
    without_marks = _REFERENCE_MARK_RE.sub("", value)
    collapsed = _SPACES_RE.sub(" ", without_marks)
    return "".join(ch for ch in collapsed if unicodedata.category(ch) != "Cc").strip()


def _clean_text(value: str) -> str:
    """One paragraph per line; blank lines and reference marks removed."""
    return "\n".join(cleaned for line in value.splitlines() if (cleaned := _clean_line(line)))


def parse_extract(extract: str) -> tuple[str, list[ArticleSection]]:
    """Split an ``exsectionformat=wiki`` extract into its introduction and ordered sections."""
    matches = list(_HEADING_RE.finditer(extract))
    lead = _clean_text(extract[: matches[0].start()] if matches else extract)
    sections: list[ArticleSection] = []
    for index, match in enumerate(matches):
        end = matches[index + 1].start() if index + 1 < len(matches) else len(extract)
        heading = _clean_line(match.group(2))[:MAX_HEADING_LENGTH]
        if heading:
            sections.append(
                ArticleSection(
                    heading, len(match.group(1)), _clean_text(extract[match.end() : end])
                )
            )
    return lead, sections


def is_dropped_heading(heading: str) -> bool:
    return _DROPPED_RE.match(heading.casefold().strip(" :.")) is not None


def group_for_heading(heading: str) -> ArticleGroupKey:
    folded = heading.casefold()
    best: tuple[int, ArticleGroupKey] | None = None
    for key, pattern in _COMPILED_GROUPS:
        match = pattern.search(folded)
        if match is not None and (best is None or match.start() < best[0]):
            best = (match.start(), key)
    return best[1] if best is not None else "more"


def _top_level_blocks(sections: Sequence[ArticleSection]) -> list[list[ArticleSection]]:
    """Each top-level section with its subsections; dropped and empty headings are gone."""
    blocks: list[list[ArticleSection]] = []
    dropped_level: int | None = None
    for section in sections:
        if dropped_level is not None and section.level > dropped_level:
            continue
        dropped_level = section.level if is_dropped_heading(section.heading) else None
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


def group_sections(sections: Sequence[ArticleSection]) -> list[ArticleGroup]:
    """Group sections by subject, in reading order, leaving out groups the article lacks."""
    blocks: dict[ArticleGroupKey, list[list[ArticleSection]]] = {}
    for block in _top_level_blocks(sections):
        blocks.setdefault(group_for_heading(block[0].heading), []).append(block)

    groups: list[ArticleGroup] = []
    for key in GROUP_ORDER:
        found = blocks.get(key)
        if not found:
            continue
        group = ArticleGroup(key, health_caution=key == "uses")
        # The group's title stands for the article's heading when that is the only one and says
        # the same thing; any other heading stays as the article wrote it.
        plain = _PLAIN_HEADINGS.get(key, frozenset())
        hides_top = len(found) == 1 and found[0][0].heading.casefold() in plain
        for block in found:
            for position, section in enumerate(block):
                if _HEALTH_RE.search(section.heading.casefold()):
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
