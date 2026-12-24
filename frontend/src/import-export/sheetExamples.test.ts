import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

import type { SheetRecordType } from "./sheetApi";
import { sheetExamples } from "./sheetExamples";

// backend/tests/test_import_wizard.py has the same digests: it proves that rows and workbooks hold
// the same data and that the real wizard maps and accepts them.
const rowDigests: Record<SheetRecordType, string> = {
  plants: "1e9523e7d48585f2b67b4ee1680f0ca2720816f76e694477e239dd125a4efa34",
  "plant-groups":
    "b540a48172be6250926833a411de18ba738be15592a906a71a2a00fa486540c1",
  "seed-lots":
    "8caa1381e120738ab085876c417c2e8c1da76681be0cfcd93b297d3636be1b76",
};
const workbookDigests: Record<SheetRecordType, string> = {
  plants: "70a88ad6af14b866f403024837c46297d7079d019d545ad913672935184b924e",
  "plant-groups":
    "e648442e4077ca622645af0f429402687f5636ba89576e496e30dc09d421ece2",
  "seed-lots":
    "05dc69fab8dabcd40f02cdc11d94a03badfcd7642ad48602c4eb43304214a99b",
};

// The fields the wizard suggests for these headers, as the backend test expects them.
const fields: Record<SheetRecordType, string[]> = {
  plants: [
    "scientific_name",
    "cultivar_name",
    "common_name",
    "label",
    "location",
    "supplier",
    "collection_entry_date",
    "direct_origin_kind",
    "notes",
  ],
  "plant-groups": [
    "scientific_name",
    "cultivar_name",
    "common_name",
    "label",
    "quantity_value",
    "quantity_approximate",
    "location",
    "supplier",
    "collection_entry_date",
    "direct_origin_kind",
    "notes",
  ],
  "seed-lots": [
    "scientific_name",
    "cultivar_name",
    "common_name",
    "label",
    "quantity_value",
    "quantity_kind",
    "quantity_unit",
    "location",
    "supplier",
    "acquisition_date",
    "harvest_date",
    "source_kind",
    "notes",
  ],
};

const sha256 = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

test.each(Object.keys(rowDigests) as SheetRecordType[])(
  "the %s example is the one the backend checks",
  (type) => {
    const { columns, rows } = sheetExamples[type];
    expect(columns.map((column) => column.field)).toEqual(fields[type]);
    for (const row of rows) expect(row).toHaveLength(columns.length);
    const lines = [columns.map((column) => column.header), ...rows];
    expect(sha256(lines.map((line) => `${line.join(",")}\n`).join(""))).toBe(
      rowDigests[type],
    );
    expect(
      sha256(readFileSync(`src/import-export/examples/example-${type}.xlsx`)),
    ).toBe(workbookDigests[type]);
  },
);
