// Always files of their own: the app's security policy does not let it read an inlined one.
import plantGroupsFile from "./examples/example-plant-groups.xlsx?url&no-inline";
import plantsFile from "./examples/example-plants.xlsx?url&no-inline";
import seedLotsFile from "./examples/example-seed-lots.xlsx?url&no-inline";
import type { SheetField, SheetRecordType } from "./sheetApi";

export interface SheetExample {
  /** Useful columns, the required one first. The wizard maps these headers by itself. */
  columns: { field: SheetField; header: string }[];
  rows: string[][];
}

/** "Download example": the rows of `sheetExamples` as Excel workbooks. */
export const exampleFiles: Record<SheetRecordType, string> = {
  plants: plantsFile,
  "plant-groups": plantGroupsFile,
  "seed-lots": seedLotsFile,
};

/**
 * What the import wizard suggests to prepare, shown on its first step.
 *
 * `backend/tests/test_import_wizard.py` runs the same rows and workbooks through the real mapping
 * and check steps. After a change here, update the workbooks in `examples/` and their copies in
 * `backend/tests/fixtures/sheet/` (see its README).
 */
export const sheetExamples: Record<SheetRecordType, SheetExample> = {
  plants: {
    columns: [
      { field: "scientific_name", header: "Scientific name" },
      { field: "cultivar_name", header: "Cultivar" },
      { field: "common_name", header: "Common name" },
      { field: "label", header: "Label" },
      { field: "location", header: "Location" },
      { field: "supplier", header: "Supplier" },
      { field: "collection_entry_date", header: "Entry date" },
      { field: "direct_origin_kind", header: "Origin kind" },
      { field: "notes", header: "Notes" },
    ],
    rows: [
      [
        "Monstera deliciosa",
        "Thai Constellation",
        "Swiss cheese plant",
        "MON-01",
        "Living room",
        "Green Nursery",
        "2024-03-15",
        "purchased",
        "Repotted in spring",
      ],
      [
        "Ficus lyrata",
        "",
        "Fiddle-leaf fig",
        "FIC-01",
        "Living room",
        "",
        "2023",
        "gift_exchange",
        "",
      ],
      ["Aloe vera", "", "", "", "", "", "", "", ""],
    ],
  },
  "plant-groups": {
    columns: [
      { field: "scientific_name", header: "Scientific name" },
      { field: "cultivar_name", header: "Cultivar" },
      { field: "common_name", header: "Common name" },
      { field: "label", header: "Label" },
      { field: "quantity_value", header: "Quantity" },
      { field: "quantity_approximate", header: "Approximate" },
      { field: "location", header: "Location" },
      { field: "supplier", header: "Supplier" },
      { field: "collection_entry_date", header: "Entry date" },
      { field: "direct_origin_kind", header: "Origin kind" },
      { field: "notes", header: "Notes" },
    ],
    rows: [
      [
        "Lavandula angustifolia",
        "Hidcote",
        "Lavender",
        "LAV-A",
        "12",
        "no",
        "Balcony",
        "Green Nursery",
        "2024-05-10",
        "purchased",
        "Front row",
      ],
      [
        "Allium schoenoprasum",
        "",
        "Chives",
        "CHI-A",
        "30",
        "yes",
        "Balcony",
        "",
        "2023",
        "gift_exchange",
        "",
      ],
      ["Thymus vulgaris", "", "", "", "", "", "", "", "", "", ""],
    ],
  },
  "seed-lots": {
    columns: [
      { field: "scientific_name", header: "Scientific name" },
      { field: "cultivar_name", header: "Cultivar" },
      { field: "common_name", header: "Common name" },
      { field: "label", header: "Label" },
      { field: "quantity_value", header: "Quantity" },
      { field: "quantity_kind", header: "Quantity kind" },
      { field: "quantity_unit", header: "Quantity unit" },
      { field: "location", header: "Location" },
      { field: "supplier", header: "Supplier" },
      { field: "acquisition_date", header: "Acquisition date" },
      { field: "harvest_date", header: "Harvest date" },
      { field: "source_kind", header: "Source kind" },
      { field: "notes", header: "Notes" },
    ],
    rows: [
      [
        "Solanum lycopersicum",
        "San Marzano",
        "Tomato",
        "TOM-24",
        "50",
        "seed_count",
        "",
        "Seed box",
        "Seed Shop",
        "2024-02-10",
        "2023",
        "purchased",
        "Sow in March",
      ],
      [
        "Ocimum basilicum",
        "",
        "Basil",
        "BAS-24",
        "3",
        "weight",
        "g",
        "Seed box",
        "",
        "2024",
        "",
        "gift_exchange",
        "",
      ],
      ["Phaseolus vulgaris", "", "", "", "", "", "", "", "", "", "", "", ""],
    ],
  },
};

/** The first value a column has in the example. */
export function exampleValue(example: SheetExample, column: number): string {
  return example.rows.find((row) => row[column])?.[column] ?? "";
}
