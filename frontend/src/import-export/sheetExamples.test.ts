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
  plants: "1dc359dc168efac700d204a65f0ba8f6ebbd378a61501d794f6749278611cd78",
  "plant-groups":
    "28f74532726e3f5986c753d32bce4473f8a43799c6cb55f8ca3f9ec30891b09f",
  "seed-lots":
    "26015319146f826f1c999b7a15ba3a866400b2c80f65a59456373c7aa52b3a5b",
};

const sha256 = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

test.each(Object.keys(rowDigests) as SheetRecordType[])(
  "the %s example is the one the backend checks",
  (type) => {
    const { columns, rows } = sheetExamples[type];
    expect(columns[0].field).toBe("scientific_name");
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
