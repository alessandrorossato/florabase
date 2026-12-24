import { useState } from "react";

import { NativeFileActionUnavailableError } from "../auth/api";
import { isNativeBearerTransport } from "../auth/transport";
import { ActionButton } from "../components/Action";
import { getT } from "../i18n";
import { importExportCatalog } from "../i18n/catalogs/importExport";
import type { SheetField, SheetRecordType } from "./sheetApi";
import { exampleFiles, exampleValue, sheetExamples } from "./sheetExamples";
const t = getT(importExportCatalog);

/** What to write in each suggested column. */
const help: Partial<Record<SheetField, string>> = {
  scientific_name: t("sheetPreparation.genusAndSpecies"),
  cultivar_name: t("sheetPreparation.onlyIfItHasOne"),
  common_name: t("sheetPreparation.theNameYouUse"),
  label: t("sheetPreparation.yourOwnCode"),
  location: t("sheetPreparation.whereItIs"),
  supplier: t("sheetPreparation.whoItCameFrom"),
  collection_entry_date: t("sheetPreparation.whenItJoined"),
  acquisition_date: t("sheetPreparation.whenYouGotThem"),
  harvest_date: t("sheetPreparation.whenTheyWereHarvested"),
  quantity_approximate: t("sheetPreparation.yesOrNo"),
  quantity_kind: t("sheetPreparation.seedCountOrWeight"),
  quantity_unit: t("sheetPreparation.gramsOrMilligrams"),
  direct_origin_kind: t("sheetPreparation.originKinds"),
  source_kind: t("sheetPreparation.sourceKinds"),
  notes: t("sheetPreparation.anythingElse"),
};

const quantityHelp: Partial<Record<SheetRecordType, string>> = {
  "plant-groups": t("sheetPreparation.howManyPlants"),
  "seed-lots": t("sheetPreparation.howManySeeds"),
};

async function saveExample(recordType: SheetRecordType) {
  const response = await fetch(exampleFiles[recordType]);
  if (!response.ok) throw new Error(String(response.status));
  const blob = await response.blob();
  // After an upgrade the server answers an old address with the app's own page.
  if (blob.type.startsWith("text/html")) throw new Error("not a workbook");
  const filename = `florabase-${recordType}-example.xlsx`;
  if (isNativeBearerTransport()) {
    const { shareNativeBlob } = await import("../mobile/fileActions");
    await shareNativeBlob({
      blob,
      filename,
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

/** Which columns to prepare for one row type, with an example to look at or download. */
export function SheetPreparation({
  recordType,
}: {
  recordType: SheetRecordType;
}) {
  const [error, setError] = useState<string | null>(null);
  const example = sheetExamples[recordType];
  return (
    <div className="sheet-preparation">
      <p>{t("sheetPreparation.onlyTheScientificName")}</p>
      <div className="sheet-import__table">
        <table className="import-field-guide__table sheet-preparation__columns">
          <caption>{t("sheetPreparation.usefulColumns")}</caption>
          <thead>
            <tr>
              <th scope="col">{t("sheetPreparation.column")}</th>
              <th scope="col">{t("sheetPreparation.whatToWrite")}</th>
              <th scope="col">{t("sheetPreparation.example")}</th>
            </tr>
          </thead>
          <tbody>
            {example.columns.map(({ field, header }, index) => (
              <tr key={field}>
                <th scope="row">
                  {header}
                  {field === "scientific_name" && (
                    <>
                      {" "}
                      <span className="sheet-preparation__required">
                        {t("sheetPreparation.required")}
                      </span>
                    </>
                  )}
                </th>
                <td>{help[field] ?? quantityHelp[recordType]}</td>
                <td data-label={t("sheetPreparation.example")}>
                  {exampleValue(example, index)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>{t("sheetPreparation.moreFields")}</p>
      <div
        className="sheet-preparation__example"
        role="region"
        aria-label={t("sheetPreparation.exampleSheet")}
        // Wider than a phone: the keyboard must be able to scroll it.
        tabIndex={0}
      >
        <table>
          <caption>{t("sheetPreparation.exampleSheet")}</caption>
          <thead>
            <tr>
              {example.columns.map(({ field, header }) => (
                <th key={field} scope="col">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {example.rows.map((row) => (
              <tr key={row[0]}>
                {row.map((cell, index) => (
                  <td key={example.columns[index].field}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sheet-preparation__download">
        <ActionButton
          icon="download"
          variant="secondary"
          onClick={() => {
            setError(null);
            saveExample(recordType).catch((caught: unknown) => {
              setError(
                caught instanceof NativeFileActionUnavailableError
                  ? caught.message
                  : t("sheetPreparation.couldNotSaveTheExample"),
              );
            });
          }}
        >
          {t("sheetPreparation.downloadExample")}
        </ActionButton>
        <p>{t("sheetPreparation.saveAsXlsx")}</p>
      </div>
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}
      <p>{t("sheetPreparation.missingItemsAreCreatedLast")}</p>
    </div>
  );
}
