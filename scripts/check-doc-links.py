#!/usr/bin/env python3
"""Offline checks of relative links and documentation structure across repository Markdown."""

from __future__ import annotations

import ast
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
LINK = re.compile(r'!?\[[^\]\n]*\]\(\s*(<[^>]*>|(?:[^()\s]|\([^()]*\))+)(?:\s+"[^"]*")?\s*\)')
REFERENCE = re.compile(r"!?\[([^\]\n]+)\]\[([^\]\n]*)\]")
DEFINITION = re.compile(r"^ {0,3}\[([^\]]+)\]:\s*(<[^>]*>|\S+)")
HEADING = re.compile(r"^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$")

TOMBSTONES = (
    "docs/installation.md",
    "docs/backup-restore.md",
    "docs/security.md",
    "docs/versioning.md",
    "docs/deployment.md",
    "docs/mobile.md",
    "docs/portable-installation.md",
)
ALLOWED_TOP_LEVEL_DOCS = frozenset(
    {
        "README.md",
        "agent-map.md",
        "progress.md",
        "features.json",
        *(Path(p).name for p in TOMBSTONES),
    }
)
LIVING_FOLDERS = (
    "docs/operate",
    "docs/develop",
    "docs/architecture",
    "docs/product",
    "docs/features/collection",
    "docs/features/activity",
    "docs/features/explore",
    "docs/features/sourcing",
    "docs/features/tools",
)
SPLIT_INDEX_FOLDERS = {
    "docs/develop/workflow": "docs/develop/development-workflow.md",
    "docs/architecture/domain-model": "docs/architecture/domain-model.md",
}
SIZE_WARNING_BYTES = 40 * 1024


def prose(text: str, *, heading_text: bool = False) -> str:
    result = []
    fence = ""
    for line in text.splitlines():
        match = re.match(r"^ {0,3}(`{3,}|~{3,})", line)
        if match:
            mark = match.group(1)
            if not fence:
                fence = mark
            elif (
                mark[0] == fence[0] and len(mark) >= len(fence) and not line[match.end() :].strip()
            ):
                fence = ""
            result.append("")
        else:
            result.append(
                "" if fence else re.sub(r"`([^`]*)`", r"\1" if heading_text else "", line)
            )
    return "\n".join(result)


def anchors(text: str) -> set[str]:
    counts: dict[str, int] = defaultdict(int)
    found = set()
    for line in prose(text, heading_text=True).splitlines():
        match = HEADING.match(line)
        if not match:
            continue
        title = re.sub(r"[^\w\- ]", "", match.group(1).lower())
        slug = title.replace(" ", "-")
        candidate = slug
        while candidate in found:
            counts[slug] += 1
            candidate = f"{slug}-{counts[slug]}"
        found.add(candidate)
    return found


def local_link_targets(root: Path, source: Path) -> set[Path]:
    targets: set[Path] = set()
    lines = prose(source.read_text(encoding="utf-8")).splitlines()
    definitions = {}
    for line in lines:
        definition = DEFINITION.match(line)
        if definition:
            definitions[" ".join(definition.group(1).lower().split())] = definition.group(2)
    for line in lines:
        if DEFINITION.match(line):
            continue
        destinations = [match.group(1) for match in LINK.finditer(line)]
        for match in REFERENCE.finditer(line):
            key = " ".join((match.group(2) or match.group(1)).lower().split())
            if key in definitions:
                destinations.append(definitions[key])
        for raw in destinations:
            destination = raw.strip("<>")
            parts = urlsplit(destination)
            if parts.scheme or parts.netloc or destination.startswith("//") or not parts.path:
                continue
            target = (source.parent / unquote(parts.path)).resolve()
            if target.is_relative_to(root.resolve()):
                targets.add(target)
    return targets


def check(root: Path, documents: tuple[str, ...]) -> list[str]:
    errors = []
    for name in documents:
        source = root / name
        if not source.is_file():
            errors.append(f"{name}: missing document")
            continue
        lines = prose(source.read_text(encoding="utf-8")).splitlines()
        definitions = {}
        for line in lines:
            definition = DEFINITION.match(line)
            if definition:
                definitions[" ".join(definition.group(1).lower().split())] = definition.group(2)
        for number, line in enumerate(lines, 1):
            if DEFINITION.match(line):
                continue
            destinations = [match.group(1) for match in LINK.finditer(line)]
            for match in REFERENCE.finditer(line):
                key = " ".join((match.group(2) or match.group(1)).lower().split())
                if key in definitions:
                    destinations.append(definitions[key])
            for raw in destinations:
                destination = raw.strip("<>")
                parts = urlsplit(destination)
                if parts.scheme or parts.netloc or destination.startswith("//"):
                    continue
                target = (
                    (source.parent / unquote(parts.path)).resolve()
                    if parts.path
                    else source.resolve()
                )
                if not target.is_relative_to(root.resolve()) or not target.exists():
                    errors.append(f"{name}:{number}: missing local target {destination}")
                elif parts.fragment and target.is_file() and target.suffix.lower() == ".md":
                    if unquote(parts.fragment) not in anchors(target.read_text(encoding="utf-8")):
                        errors.append(f"{name}:{number}: missing anchor {destination}")
    return errors


def has_summary_line(path: Path) -> bool:
    lines = path.read_text(encoding="utf-8").splitlines()
    if not lines or not lines[0].startswith("# "):
        return False
    for line in lines[1:6]:
        if line.startswith("> Summary:") and line.removeprefix("> Summary:").strip():
            return True
    return False


def check_structure(root: Path, documents: tuple[str, ...]) -> tuple[list[str], list[str]]:
    """Enforce docs/ subfolder structure, index coverage, summaries, tombstones, and size warnings."""
    errors: list[str] = []
    warnings: list[str] = []
    docs_dir = root / "docs"
    if not docs_dir.is_dir():
        return errors, warnings

    # 1. Allowed top-level files in docs/
    for entry in sorted(docs_dir.iterdir()):
        if entry.is_file() and entry.name not in ALLOWED_TOP_LEVEL_DOCS:
            errors.append(
                f"docs/{entry.name}: unexpected top-level file in docs/ — "
                "put it in a subfolder or docs/archive/<FEATURE-ID>/"
            )

    # 2. Living folder index coverage + summaries + size warnings
    folder_indexes: list[tuple[str, str]] = [
        (folder, f"{folder}/README.md") for folder in LIVING_FOLDERS
    ] + list(SPLIT_INDEX_FOLDERS.items())

    for folder, index_rel in folder_indexes:
        folder_path = root / folder
        if not folder_path.is_dir():
            continue
        index_path = root / index_rel
        if not index_path.is_file():
            errors.append(f"{index_rel}: missing folder index")
            indexed: set[Path] = set()
        else:
            indexed = local_link_targets(root, index_path)
        for md in sorted(folder_path.glob("*.md")):
            if md.name == "README.md":
                continue
            rel = str(md.relative_to(root))
            if md.resolve() not in indexed:
                errors.append(f"{rel}: orphan living doc not linked from {index_rel}")
            if not has_summary_line(md):
                errors.append(
                    f"{rel}: missing one-line '> Summary: ...' after title"
                )
            size = md.stat().st_size
            if size > SIZE_WARNING_BYTES:
                warnings.append(
                    f"{rel}: living doc is {size / 1024:.1f} KB (> 40 KB); consider splitting"
                )

    # 3. Tombstones exist and point to an existing local target
    for tombstone_rel in TOMBSTONES:
        tombstone = root / tombstone_rel
        if not tombstone.is_file():
            errors.append(f"{tombstone_rel}: missing required tombstone")
            continue
        targets = [t for t in local_link_targets(root, tombstone) if t.is_file() and t != tombstone.resolve()]
        if not targets:
            errors.append(f"{tombstone_rel}: tombstone has no valid local target link")

    return errors, warnings


CSV_GUIDE_PATH = "docs/features/tools/import-export.md"
CSV_SERVICE_PATH = "backend/src/florabase/import_export/service.py"
CSV_KIND_HEADINGS: dict[str, str] = {
    "botanical-identities": "Botanical identities",
    "suppliers": "Suppliers",
    "locations": "Locations",
    "provenance-sites": "Provenance sites",
    "orders": "Orders",
    "seed-lots": "Seed lots",
    "plants": "Plants",
    "plant-groups": "Plant groups",
}


def _eval_str_sequence(node: ast.AST, env: dict[str, tuple[str, ...]]) -> tuple[str, ...]:
    if not isinstance(node, (ast.Tuple, ast.List, ast.Set)):
        raise ValueError(f"Expected sequence literal, got {type(node).__name__}")
    items: list[str] = []
    for element in node.elts:
        if isinstance(element, ast.Starred):
            if not isinstance(element.value, ast.Name) or element.value.id not in env:
                raise ValueError("Unsupported starred expression in CSV column definition")
            items.extend(env[element.value.id])
        elif isinstance(element, ast.Constant) and isinstance(element.value, str):
            items.append(element.value)
        else:
            raise ValueError(f"Unsupported element in CSV column definition: {type(element).__name__}")
    return tuple(items)


def _load_csv_contract_from_code(
    service_path: Path,
) -> tuple[dict[str, tuple[str, ...]], dict[str, set[str]]]:
    tree = ast.parse(service_path.read_text(encoding="utf-8"), filename=str(service_path))
    env: dict[str, tuple[str, ...]] = {}
    columns: dict[str, tuple[str, ...]] | None = None
    required: dict[str, set[str]] | None = None
    for node in tree.body:
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.value:
            name = node.target.id
            val = node.value
        elif (
            isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
        ):
            name = node.targets[0].id
            val = node.value
        else:
            continue
        if name == "ACQUISITION_COLUMNS":
            env[name] = _eval_str_sequence(val, env)
        elif name == "COLUMNS" and isinstance(val, ast.Dict):
            columns = {}
            for key_node, value_node in zip(val.keys, val.values, strict=True):
                if not isinstance(key_node, ast.Constant) or not isinstance(key_node.value, str):
                    raise ValueError("Non-string key in COLUMNS")
                columns[key_node.value] = tuple(
                    col for col in _eval_str_sequence(value_node, env) if col != "record_ref"
                )
        elif name == "REQUIRED_FIELDS" and isinstance(val, ast.Dict):
            required = {}
            for key_node, value_node in zip(val.keys, val.values, strict=True):
                if not isinstance(key_node, ast.Constant) or not isinstance(key_node.value, str):
                    raise ValueError("Non-string key in REQUIRED_FIELDS")
                required[key_node.value] = set(_eval_str_sequence(value_node, env))
    if columns is None or required is None:
        raise ValueError(f"Could not find COLUMNS and REQUIRED_FIELDS in {service_path}")
    return columns, required


def _split_h2_sections(text: str) -> dict[str, str]:
    sections: dict[str, str] = {}
    current: str | None = None
    buf: list[str] = []
    for line in text.splitlines():
        if line.startswith("## "):
            if current is not None:
                sections[current] = "\n".join(buf)
            current = line[3:].strip()
            buf = []
        elif current is not None:
            buf.append(line)
    if current is not None:
        sections[current] = "\n".join(buf)
    return sections


def _parse_first_table_columns(section_body: str) -> list[str]:
    in_table = False
    cols: list[str] = []
    for line in section_body.splitlines():
        stripped = line.strip()
        if stripped.startswith("|") and stripped.endswith("|"):
            cells = [cell.strip() for cell in stripped.strip("|").split("|")]
            if not in_table:
                in_table = True
                continue
            if all(set(cell) <= {"-", ":"} and cell for cell in cells):
                continue
            match = re.fullmatch(r"`([a-z0-9_]+)`", cells[0])
            if match:
                cols.append(match.group(1))
        elif in_table:
            break
    return cols


def _parse_compatibility_list(section_body: str) -> dict[str, tuple[list[str], list[str]]]:
    entries: dict[str, tuple[list[str], list[str]]] = {}
    current_kind: str | None = None
    current_lines: list[str] = []

    def flush() -> None:
        nonlocal current_kind, current_lines
        if current_kind is None:
            return
        joined = " ".join(part.strip() for part in current_lines)
        match = re.search(r"required\s+(.*?);\s*optional\s+(.*)", joined)
        if match:
            req = re.findall(r"`([a-z0-9_]+)`", match.group(1))
            opt = re.findall(r"`([a-z0-9_]+)`", match.group(2))
            entries[current_kind] = (req, opt)
        else:
            entries[current_kind] = ([], [])
        current_kind = None
        current_lines = []

    for line in section_body.splitlines():
        bullet = re.match(r"^\s*-\s+`([a-z-]+)`:\s*(.*)$", line)
        if bullet:
            flush()
            current_kind = bullet.group(1)
            current_lines = [bullet.group(2)]
        elif current_kind is not None:
            if line.startswith("    ") and not line.lstrip().startswith("- "):
                current_lines.append(line)
            else:
                flush()
    flush()
    return entries


def check_csv_contract(root: Path) -> list[str]:
    guide_path = root / CSV_GUIDE_PATH
    service_path = root / CSV_SERVICE_PATH
    errors: list[str] = []
    if not guide_path.is_file():
        return [f"{CSV_GUIDE_PATH}: missing CSV contract guide"]
    if not service_path.is_file():
        return [f"{CSV_SERVICE_PATH}: missing CSV contract service"]

    import_columns, required_fields = _load_csv_contract_from_code(service_path)
    sections = _split_h2_sections(guide_path.read_text(encoding="utf-8"))

    # 1. Per-type column tables
    for kind, code_cols in import_columns.items():
        heading = CSV_KIND_HEADINGS.get(kind)
        if heading is None:
            errors.append(f"{CSV_GUIDE_PATH}: no table heading mapped for CSV kind '{kind}'")
            continue
        if heading not in sections:
            errors.append(f"{CSV_GUIDE_PATH}: missing '## {heading}' section for CSV kind '{kind}'")
            continue
        doc_cols = _parse_first_table_columns(sections[heading])
        if len(doc_cols) != len(set(doc_cols)):
            errors.append(f"{CSV_GUIDE_PATH}: duplicate column(s) in '## {heading}' table")
        missing = sorted(set(code_cols) - set(doc_cols))
        extra = sorted(set(doc_cols) - set(code_cols))
        if missing:
            errors.append(
                f"{CSV_GUIDE_PATH}: '## {heading}' table missing column(s) from code: "
                f"{', '.join(missing)}"
            )
        if extra:
            errors.append(
                f"{CSV_GUIDE_PATH}: '## {heading}' table has unknown column(s) not in code: "
                f"{', '.join(extra)}"
            )

    # 2. Compatibility from 1.0 list
    compat_body = sections.get("Compatibility from 1.0")
    if compat_body is None:
        errors.append(f"{CSV_GUIDE_PATH}: missing '## Compatibility from 1.0' section")
        return errors

    compat_entries = _parse_compatibility_list(compat_body)
    missing_kinds = sorted(set(import_columns) - set(compat_entries))
    extra_kinds = sorted(set(compat_entries) - set(import_columns))
    if missing_kinds:
        errors.append(
            f"{CSV_GUIDE_PATH}: Compatibility list missing kind(s): {', '.join(missing_kinds)}"
        )
    if extra_kinds:
        errors.append(
            f"{CSV_GUIDE_PATH}: Compatibility list has unknown kind(s): {', '.join(extra_kinds)}"
        )

    for kind, code_cols in import_columns.items():
        if kind not in compat_entries:
            continue
        doc_req, doc_opt = compat_entries[kind]
        code_req = required_fields[kind]
        code_opt = set(code_cols) - code_req
        missing_req = sorted(code_req - set(doc_req))
        extra_req = sorted(set(doc_req) - code_req)
        missing_opt = sorted(code_opt - set(doc_opt))
        extra_opt = sorted(set(doc_opt) - code_opt)
        if missing_req:
            errors.append(
                f"{CSV_GUIDE_PATH}: Compatibility list for '{kind}' missing required column(s): "
                f"{', '.join(missing_req)}"
            )
        if extra_req:
            errors.append(
                f"{CSV_GUIDE_PATH}: Compatibility list for '{kind}' has extra required column(s): "
                f"{', '.join(extra_req)}"
            )
        if missing_opt:
            errors.append(
                f"{CSV_GUIDE_PATH}: Compatibility list for '{kind}' missing optional column(s): "
                f"{', '.join(missing_opt)}"
            )
        if extra_opt:
            errors.append(
                f"{CSV_GUIDE_PATH}: Compatibility list for '{kind}' has extra optional column(s): "
                f"{', '.join(extra_opt)}"
            )

    return errors


def main() -> int:
    paths = (
        subprocess.check_output(
            ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "*.md"],
            cwd=ROOT,
        )
        .decode()
        .split("\0")
    )
    documents = tuple(sorted({path for path in paths if path and (ROOT / path).is_file()}))
    errors = check(ROOT, documents)
    struct_errors, warnings = check_structure(ROOT, documents)
    csv_errors = check_csv_contract(ROOT)
    all_errors = errors + struct_errors + csv_errors
    for warning in sorted(warnings):
        print(f"WARNING: {warning}")
    print(
        "\n".join(sorted(all_errors))
        if all_errors
        else f"Document links and structure passed ({len(documents)} documents)"
    )
    return bool(all_errors)


if __name__ == "__main__":
    sys.exit(main())
