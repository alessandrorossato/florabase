"""Bounded CSV and XLSX spreadsheet parsing with zip-bomb and formula guards."""

from __future__ import annotations

import csv
import io
import math
import zipfile
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

import openpyxl

MAX_BYTES = 2 * 1024 * 1024
MAX_ROWS = 2000
MAX_COLUMNS = 60
MAX_HEADER_ROW = 10
MAX_SCANNED_ROWS = 200_000
MAX_UNCOMPRESSED_BYTES = 30 * 1024 * 1024
MAX_COMPRESSION_RATIO = 100
_CHUNK_SIZE = 64 * 1024
_XML_DANGEROUS_MARKERS = (b"<!DOCTYPE", b"<!ENTITY")
_XLSX_MAGIC = b"PK\x03\x04"
_CSV_DELIMITERS = (",", ";")
_DELIMITER_SAMPLE_ROWS = 20

SheetFormat = Literal["csv", "xlsx"]


class SheetFormatError(ValueError):
    """Raised when an uploaded spreadsheet violates format, size, or safety limits."""


class EmptySheetError(SheetFormatError):
    """Raised when the selected sheet has no header or data rows; carries all sheet names."""

    def __init__(self, message: str, sheets: list[str]) -> None:
        super().__init__(message)
        self.sheets = sheets


@dataclass(frozen=True)
class SheetCell:
    text: str
    uncached_formula: bool = False


@dataclass(frozen=True)
class ParsedColumn:
    index: int
    key: str
    header: str
    raw_header: str


@dataclass(frozen=True)
class ParsedRow:
    row_number: int
    cells: dict[str, SheetCell]


@dataclass(frozen=True)
class ParsedSheet:
    format: SheetFormat
    sheets: list[str]
    selected_sheet: str | None
    detected_header_row: int
    header_row: int
    columns: list[ParsedColumn]
    rows: list[ParsedRow]
    # True for a CSV separated by semicolons: spreadsheet programs write one where the comma is
    # the decimal separator.
    semicolon_separated: bool = False


def _detect_format(data: bytes, filename: str | None) -> SheetFormat:
    lower_name = (filename or "").strip().lower()
    if lower_name.endswith(".xls"):
        raise SheetFormatError("Legacy .xls files are not supported; save as .xlsx or .csv")
    if lower_name.endswith(".xlsx"):
        if not data.startswith(_XLSX_MAGIC):
            raise SheetFormatError("Invalid XLSX workbook")
        return "xlsx"
    if data.startswith(_XLSX_MAGIC):
        return "xlsx"
    return "csv"


def _validate_xlsx_zip(data: bytes) -> None:
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as error:
        raise SheetFormatError("Invalid XLSX workbook") from error
    with archive:
        declared_total = 0
        infos = archive.infolist()
        if not infos:
            raise SheetFormatError("Invalid XLSX workbook")
        for info in infos:
            if info.file_size < 0 or info.compress_size < 0:
                raise SheetFormatError("Invalid XLSX archive metadata")
            declared_total += info.file_size
            if declared_total > MAX_UNCOMPRESSED_BYTES:
                raise SheetFormatError("XLSX archive exceeds the 30 MiB uncompressed limit")
            if info.file_size > 0 and (
                info.compress_size == 0
                or info.file_size / info.compress_size > MAX_COMPRESSION_RATIO
            ):
                raise SheetFormatError("XLSX archive compression ratio exceeds the 100:1 limit")

        actual_total = 0
        for info in infos:
            if not info.filename.lower().endswith((".xml", ".rels")):
                continue
            member_read = 0
            tail = b""
            with archive.open(info, "r") as stream:
                while True:
                    chunk = stream.read(_CHUNK_SIZE)
                    if not chunk:
                        break
                    member_read += len(chunk)
                    actual_total += len(chunk)
                    if actual_total > MAX_UNCOMPRESSED_BYTES:
                        raise SheetFormatError("XLSX archive exceeds the 30 MiB uncompressed limit")
                    if member_read > info.file_size:
                        raise SheetFormatError("XLSX archive member size exceeds declared limit")
                    if info.compress_size > 0 and (
                        member_read / info.compress_size > MAX_COMPRESSION_RATIO
                    ):
                        raise SheetFormatError(
                            "XLSX archive compression ratio exceeds the 100:1 limit"
                        )
                    window = (tail + chunk).upper()
                    if any(marker in window for marker in _XML_DANGEROUS_MARKERS):
                        raise SheetFormatError(
                            "XLSX XML DTD and external entity declarations are not allowed"
                        )
                    tail = chunk[-32:]


def _format_xlsx_value(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            return str(value)
        if value.is_integer():
            return str(int(value))
        return format(Decimal(str(value)).normalize(), "f")
    if isinstance(value, Decimal):
        if value == value.to_integral_value():
            return str(int(value))
        return format(value.normalize(), "f")
    if isinstance(value, str):
        return value
    return str(value)


def _finalize_grid(
    *,
    fmt: SheetFormat,
    sheets: list[str],
    selected_sheet: str | None,
    raw_rows: list[tuple[int, list[SheetCell]]],
    header_row: int | None,
    semicolon_separated: bool = False,
) -> ParsedSheet:
    if header_row is not None and not (1 <= header_row <= MAX_HEADER_ROW):
        raise SheetFormatError(f"Header row must be between 1 and {MAX_HEADER_ROW}")

    by_number = dict(raw_rows)
    detected_header_row: int | None = None
    for row_number in range(1, MAX_HEADER_ROW + 1):
        cells = by_number.get(row_number)
        if cells and any(cell.text.strip() or cell.uncached_formula for cell in cells):
            detected_header_row = row_number
            break
    if detected_header_row is None:
        raise EmptySheetError(f"No header row found in the first {MAX_HEADER_ROW} rows", sheets)

    effective_header_row = header_row if header_row is not None else detected_header_row
    header_cells = by_number.get(effective_header_row, [])
    if not any(cell.text.strip() for cell in header_cells):
        raise SheetFormatError(f"Header row {effective_header_row} is blank")

    data_raw: list[tuple[int, list[SheetCell]]] = []
    for row_number, cells in raw_rows:
        if row_number <= effective_header_row:
            continue
        if any(cell.text.strip() or cell.uncached_formula for cell in cells):
            data_raw.append((row_number, cells))
            if len(data_raw) > MAX_ROWS:
                raise SheetFormatError(f"Spreadsheet exceeds {MAX_ROWS} nonblank rows")

    if not data_raw:
        raise EmptySheetError("Spreadsheet contains no data rows", sheets)

    width = len(header_cells)
    for _, cells in data_raw:
        width = max(width, len(cells))

    # Trim trailing completely empty columns across header and data rows.
    while width > 0:
        col_idx = width - 1
        header_nonempty = col_idx < len(header_cells) and bool(header_cells[col_idx].text.strip())
        data_nonempty = any(
            col_idx < len(cells)
            and (bool(cells[col_idx].text.strip()) or cells[col_idx].uncached_formula)
            for _, cells in data_raw
        )
        if header_nonempty or data_nonempty:
            break
        width -= 1

    if width == 0:
        raise SheetFormatError(f"Header row {effective_header_row} is blank")
    if width > MAX_COLUMNS:
        raise SheetFormatError(f"Spreadsheet exceeds {MAX_COLUMNS} columns")

    columns: list[ParsedColumn] = []
    for index in range(width):
        raw_header = header_cells[index].text if index < len(header_cells) else ""
        trimmed = " ".join(raw_header.split())
        columns.append(
            ParsedColumn(
                index=index,
                key=f"col_{index}",
                header=trimmed or f"Column {index + 1}",
                raw_header=raw_header,
            )
        )

    parsed_rows: list[ParsedRow] = []
    for row_number, cells in data_raw:
        row_map: dict[str, SheetCell] = {}
        for column in columns:
            if column.index < len(cells):
                row_map[column.key] = cells[column.index]
            else:
                row_map[column.key] = SheetCell(text="")
        parsed_rows.append(ParsedRow(row_number=row_number, cells=row_map))

    return ParsedSheet(
        format=fmt,
        sheets=sheets,
        selected_sheet=selected_sheet,
        detected_header_row=detected_header_row,
        header_row=effective_header_row,
        columns=columns,
        rows=parsed_rows,
        semicolon_separated=semicolon_separated,
    )


def _delimiter_fit(content: str, delimiter: str, header_row: int | None) -> tuple[bool, int, int]:
    """Whether a sample reads cleanly, how many rows are as wide as the header, and that width."""
    header_width = 0
    same_width = 0
    sampled = 0
    reader = csv.reader(io.StringIO(content, newline=""), delimiter=delimiter, strict=True)
    try:
        for row_number, cells in enumerate(reader, start=1):
            filled = any(cell.strip() for cell in cells)
            if header_width == 0:
                if row_number > MAX_HEADER_ROW:
                    break
                # A chosen header row counts even when it holds only separators.
                if filled if header_row is None else row_number == header_row:
                    header_width = len(cells)
                continue
            if filled:
                sampled += 1
                same_width += len(cells) == header_width
                if sampled == _DELIMITER_SAMPLE_ROWS:
                    break
    except csv.Error:
        # Either the wrong separator, such as a comma for `"a";"b"`, or a malformed file, which
        # the real parse reports.
        return False, same_width, header_width
    return True, same_width, header_width


def _detect_delimiter(content: str, header_row: int | None) -> str:
    """The separator that splits the header row, or a comma when neither does.

    When both split it, the one that reads without errors wins, then the one with more data rows
    as wide as the header, then the one that gives more columns, then the semicolon: text and
    decimals often hold a comma, seldom a semicolon.
    """
    fits = {
        delimiter: _delimiter_fit(content, delimiter, header_row) for delimiter in _CSV_DELIMITERS
    }
    splitting = [delimiter for delimiter in reversed(_CSV_DELIMITERS) if fits[delimiter][2] > 1]
    return max(splitting, key=lambda delimiter: fits[delimiter], default=",")


def _parse_csv_sheet(data: bytes, header_row: int | None) -> ParsedSheet:
    try:
        content = data.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise SheetFormatError("CSV must be UTF-8") from error
    delimiter = _detect_delimiter(content, header_row)
    raw_rows: list[tuple[int, list[SheetCell]]] = []
    nonblank_after_header_floor = 0
    try:
        reader = csv.reader(io.StringIO(content, newline=""), delimiter=delimiter, strict=True)
        for row_number, cells in enumerate(reader, start=1):
            if row_number > MAX_SCANNED_ROWS:
                raise SheetFormatError(f"Spreadsheet exceeds {MAX_SCANNED_ROWS} rows")
            if len(cells) > MAX_COLUMNS:
                # Allow trailing separators only if non-empty cells stay within MAX_COLUMNS.
                if any(cell.strip() for cell in cells[MAX_COLUMNS:]):
                    raise SheetFormatError(f"Spreadsheet exceeds {MAX_COLUMNS} columns")
                cells = cells[:MAX_COLUMNS]
            if not any(cell.strip() for cell in cells):
                continue
            sheet_cells = [SheetCell(text=cell) for cell in cells]
            raw_rows.append((row_number, sheet_cells))
            if row_number > (header_row or 1):
                nonblank_after_header_floor += 1
                if nonblank_after_header_floor > MAX_ROWS + MAX_HEADER_ROW:
                    raise SheetFormatError(f"Spreadsheet exceeds {MAX_ROWS} nonblank rows")
    except csv.Error as error:
        raise SheetFormatError(f"Malformed CSV: {error}") from error
    return _finalize_grid(
        fmt="csv",
        sheets=[],
        selected_sheet=None,
        raw_rows=raw_rows,
        header_row=header_row,
        semicolon_separated=delimiter == ";",
    )


def _parse_xlsx_sheet(data: bytes, sheet_name: str | None, header_row: int | None) -> ParsedSheet:
    _validate_xlsx_zip(data)
    try:
        values_wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as error:
        raise SheetFormatError(f"Could not read XLSX workbook: {error}") from error

    try:
        sheets = list(values_wb.sheetnames)
        if not sheets:
            raise SheetFormatError("XLSX workbook contains no sheets")
        selected = sheet_name if sheet_name is not None else sheets[0]
        if selected not in sheets:
            raise SheetFormatError(f'Worksheet "{selected}" was not found')

        worksheet = values_wb[selected]
        value_rows_by_number: dict[int, list[object]] = {}
        max_row_seen = 0
        max_col_seen = 0
        nonblank_count = 0

        for row_number, raw_tuple in enumerate(
            worksheet.iter_rows(min_row=1, values_only=True),
            start=1,
        ):
            if row_number > MAX_SCANNED_ROWS:
                raise SheetFormatError(f"Spreadsheet exceeds {MAX_SCANNED_ROWS} rows")
            max_row_seen = row_number
            if len(raw_tuple) > MAX_COLUMNS and any(
                extra is not None and str(extra).strip() for extra in raw_tuple[MAX_COLUMNS:]
            ):
                raise SheetFormatError(f"Spreadsheet exceeds {MAX_COLUMNS} columns")
            row_values = list(raw_tuple[:MAX_COLUMNS])
            row_last_nonempty = 0
            for idx, val in enumerate(row_values):
                if val is not None and (not isinstance(val, str) or val.strip()):
                    row_last_nonempty = idx + 1
            if row_last_nonempty == 0:
                continue
            if row_last_nonempty > max_col_seen:
                max_col_seen = row_last_nonempty
            nonblank_count += 1
            if nonblank_count > MAX_ROWS + MAX_HEADER_ROW:
                raise SheetFormatError(f"Spreadsheet exceeds {MAX_ROWS} nonblank rows")
            value_rows_by_number[row_number] = row_values[:row_last_nonempty]
    finally:
        values_wb.close()

    # Second bounded read-only pass (data_only=False) on the single selected sheet, bounded by
    # max_row_seen (<= MAX_SCANNED_ROWS), to detect formula cells without cached values including
    # trailing formula-only rows.
    formula_by_row: dict[int, set[int]] = {}
    if max_row_seen > 0:
        try:
            formula_wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=False)
        except Exception as error:
            raise SheetFormatError(f"Could not inspect XLSX formulas: {error}") from error
        try:
            formula_ws = formula_wb[selected]
            for row_number, cell_tuple in enumerate(
                formula_ws.iter_rows(
                    min_row=1,
                    max_row=max_row_seen,
                    values_only=False,
                ),
                start=1,
            ):
                if len(cell_tuple) > MAX_COLUMNS and any(
                    getattr(extra, "data_type", None) == "f"
                    or (extra.value is not None and str(extra.value).strip())
                    for extra in cell_tuple[MAX_COLUMNS:]
                ):
                    raise SheetFormatError(f"Spreadsheet exceeds {MAX_COLUMNS} columns")
                row_formulas: set[int] = set()
                for col_idx, cell in enumerate(cell_tuple[:MAX_COLUMNS]):
                    if getattr(cell, "data_type", None) == "f":
                        row_formulas.add(col_idx)
                if row_formulas:
                    formula_by_row[row_number] = row_formulas
                    if row_number not in value_rows_by_number:
                        nonblank_count += 1
                        if nonblank_count > MAX_ROWS + MAX_HEADER_ROW:
                            raise SheetFormatError(f"Spreadsheet exceeds {MAX_ROWS} nonblank rows")
        finally:
            formula_wb.close()

    row_numbers = sorted(value_rows_by_number.keys() | formula_by_row.keys())
    raw_rows: list[tuple[int, list[SheetCell]]] = []
    for row_number in row_numbers:
        row_values = value_rows_by_number.get(row_number, [])
        row_formulas = formula_by_row.get(row_number, set())
        width = max(len(row_values), max_col_seen, (max(row_formulas) + 1) if row_formulas else 0)
        cells: list[SheetCell] = []
        for col_idx in range(width):
            val = row_values[col_idx] if col_idx < len(row_values) else None
            if val is None and col_idx in row_formulas:
                cells.append(SheetCell(text="", uncached_formula=True))
            else:
                cells.append(SheetCell(text=_format_xlsx_value(val)))
        raw_rows.append((row_number, cells))

    return _finalize_grid(
        fmt="xlsx",
        sheets=sheets,
        selected_sheet=selected,
        raw_rows=raw_rows,
        header_row=header_row,
    )


def parse_sheet(
    data: bytes,
    *,
    filename: str | None = None,
    sheet_name: str | None = None,
    header_row: int | None = None,
) -> ParsedSheet:
    if not data or len(data) > MAX_BYTES:
        raise SheetFormatError("Spreadsheet must be nonempty and at most 2 MiB")
    fmt = _detect_format(data, filename)
    if fmt == "xlsx":
        if sheet_name is not None:
            return _parse_xlsx_sheet(data, sheet_name=sheet_name, header_row=header_row)
        # Without an explicit choice, open the first sheet that has data (a leading cover or
        # instructions sheet is common) so the inspect response can offer the sheet picker.
        try:
            return _parse_xlsx_sheet(data, sheet_name=None, header_row=header_row)
        except EmptySheetError as first_error:
            for name in first_error.sheets[1:]:
                try:
                    return _parse_xlsx_sheet(data, sheet_name=name, header_row=header_row)
                except EmptySheetError:
                    continue
            raise first_error from None
    if sheet_name is not None:
        raise SheetFormatError("Worksheet selection applies only to XLSX files")
    return _parse_csv_sheet(data, header_row=header_row)
