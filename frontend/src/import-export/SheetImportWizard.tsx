import { FormSteps } from "../components/form/FormSteps";
import { useEffect, useState } from "react";

import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { WfoNameInput } from "../botanical-identities/WfoNameInput";
import { listLocations, type LocationResponse } from "../locations/api";
import { listSuppliers, type SupplierListResponse } from "../suppliers/api";
import {
  applySheet,
  inspectSheet,
  previewSheet,
  rememberedMapping,
  rememberMapping,
  type SheetApplyResult,
  type SheetChoices,
  type SheetField,
  type SheetInspect,
  type SheetMappingColumns,
  type SheetOptions,
  type SheetPreview,
  type SheetRecordType,
  type SupplierKind,
} from "./sheetApi";
import { SheetPreparation } from "./SheetPreparation";
import { getT } from "../i18n";
import { importExportCatalog } from "../i18n/catalogs/importExport";
const t = getT(importExportCatalog);

type Step = "type" | "upload" | "map" | "review" | "rows" | "done";
const steps: { id: Step; label: string }[] = [
  { id: "type", label: t("sheetImportWizard.rowType") },
  { id: "upload", label: t("sheetImportWizard.upload") },
  { id: "map", label: t("sheetImportWizard.columns") },
  { id: "review", label: t("sheetImportWizard.namesAndPlaces") },
  { id: "rows", label: t("sheetImportWizard.rows") },
  { id: "done", label: t("sheetImportWizard.import") },
];

const recordTypes: { id: SheetRecordType; label: string; hint: string }[] = [
  {
    id: "plants",
    label: t("sheetImportWizard.plant"),
    hint: t("sheetImportWizard.eachRowIsOneIndividual"),
  },
  {
    id: "plant-groups",
    label: t("sheetImportWizard.plantGroup"),
    hint: t("sheetImportWizard.eachRowIsAManaged"),
  },
  {
    id: "seed-lots",
    label: t("sheetImportWizard.seedLot"),
    hint: t("sheetImportWizard.eachRowIsOneLot"),
  },
];

/** ICU select keys for the record type counts (plural per kind in the catalogue). */
const countKinds: Record<SheetRecordType, string> = {
  plants: "plant",
  "plant-groups": "plant_group",
  "seed-lots": "seed_lot",
};

const recordRoutes: Record<SheetRecordType, string> = {
  plants: "#/plants/",
  "plant-groups": "#/plant-groups/",
  "seed-lots": "#/seeds/",
};

const fieldLabels: Record<SheetField, string> = {
  scientific_name: t("sheetImportWizard.scientificName"),
  cultivar_name: t("sheetImportWizard.cultivar"),
  common_name: t("sheetImportWizard.commonName"),
  common_names: t("sheetImportWizard.commonNames"),
  trade_name: t("sheetImportWizard.tradeName"),
  label: t("sheetImportWizard.label"),
  location: t("sheetImportWizard.location"),
  supplier: t("sheetImportWizard.supplier"),
  collection_entry_date: t("sheetImportWizard.entryDate"),
  acquisition_date: t("sheetImportWizard.acquisitionDate"),
  harvest_date: t("sheetImportWizard.harvestDate"),
  expected_viability_until: t("sheetImportWizard.viableUntil"),
  quantity_value: t("sheetImportWizard.quantity"),
  quantity_approximate: t("sheetImportWizard.quantityIsApproximate"),
  quantity_kind: t("sheetImportWizard.quantityKind"),
  quantity_unit: t("sheetImportWizard.quantityUnit"),
  direct_origin_kind: t("sheetImportWizard.originKind"),
  direct_origin_detail: t("sheetImportWizard.originDetail"),
  source_kind: t("sheetImportWizard.sourceKind"),
  source_detail: t("sheetImportWizard.sourceDetail"),
  lifecycle: t("sheetImportWizard.lifecycle"),
  notes: t("sheetImportWizard.notes"),
  accession_number: t("sheetImportWizard.accessionNumber"),
  provenance_type: t("sheetImportWizard.provenanceType"),
  received_on: t("sheetImportWizard.receivedOn"),
  collector: t("sheetImportWizard.collector"),
  collector_number: t("sheetImportWizard.collectorNumber"),
  permit_reference: t("sheetImportWizard.permitReference"),
};

const outcomeLabels: Record<SheetPreview["rows"][number]["outcome"], string> = {
  ready: t("sheetImportWizard.readyToCreate"),
  already_exists: t("sheetImportWizard.alreadyExists"),
  needs_choice: t("sheetImportWizard.chooseAnAction"),
  invalid: t("sheetImportWizard.invalid"),
  unresolved_reference: t("sheetImportWizard.unresolvedReference"),
  ambiguous_reference: t("sheetImportWizard.ambiguousReference"),
  conflict: t("sheetImportWizard.conflict"),
};

const supplierKinds: Record<SupplierKind, string> = {
  seller: t("sheetImportWizard.seller"),
  nursery: t("sheetImportWizard.nursery"),
  supermarket: t("sheetImportWizard.supermarket"),
  person: t("sheetImportWizard.person"),
  exchange: t("sheetImportWizard.exchange"),
  other: t("sheetImportWizard.other"),
};

// Shared IMPORT-001 reference lines start with the record id; the wizard shows names only.
const uuidPrefix = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12} → /;

const emptyChoices = (): SheetChoices => ({
  identities: {},
  locations: {},
  suppliers: {},
});

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body;
    if (body && typeof body === "object" && "detail" in body) {
      const detail = body.detail;
      if (typeof detail === "string") return detail;
    }
    if (error.status === 413)
      return t("sheetImportWizard.theSpreadsheetIsLargerThan");
    return t("sheetImportWizard.requestFailedCheckTheSpreadsheet", {
      status: String(error.status),
    });
  }
  return t("sheetImportWizard.couldNotReachFlorabaseTry");
}

function mappingProblem(columns: SheetMappingColumns): string | null {
  const used = Object.values(columns).filter(
    (field): field is SheetField => field !== null,
  );
  if (!used.includes("scientific_name"))
    return t("sheetImportWizard.mapOneColumnToScientific");
  const twice = used.find((field, index) => used.indexOf(field) !== index);
  return twice
    ? t("sheetImportWizard.isMappedToMoreThan", { value: fieldLabels[twice] })
    : null;
}

function initialMapping(
  inspect: SheetInspect,
  recordType: SheetRecordType,
): SheetMappingColumns {
  const suggested = Object.fromEntries(
    inspect.columns.map((column) => [column.key, column.suggested_field]),
  );
  const remembered = rememberedMapping(
    recordType,
    inspect.columns.map((column) => column.header),
  );
  if (!remembered) return suggested;
  // A remembered mapping is reused only where it still fits these columns and this type.
  for (const [key, field] of Object.entries(remembered)) {
    if (
      key in suggested &&
      (field === null || inspect.allowed_fields.includes(field))
    )
      suggested[key] = field;
  }
  return suggested;
}

export function SheetImportWizard({ onClose }: { onClose: () => void }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const [step, setStep] = useState<Step>("type");
  const [file, setFile] = useState<File | null>(null);
  const [inspect, setInspect] = useState<SheetInspect | null>(null);
  const [recordType, setRecordType] = useState<SheetRecordType>("plants");
  const [columns, setColumns] = useState<SheetMappingColumns>({});
  const [appendUnmapped, setAppendUnmapped] = useState(false);
  const [choices, setChoices] = useState<SheetChoices>(emptyChoices);
  const [preview, setPreview] = useState<{
    response: SheetPreview;
    options: SheetOptions;
  } | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [result, setResult] = useState<SheetApplyResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locations, setLocations] = useState<LocationResponse[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierListResponse[]>([]);

  const needsLocations = Boolean(preview?.response.locations.length);
  const needsSuppliers = Boolean(preview?.response.suppliers.length);
  useEffect(() => {
    if (!needsLocations) return;
    const controller = new AbortController();
    listLocations(capability, controller.signal)
      .then((items) => {
        setLocations(items.filter((item) => item.retired_at === null));
      })
      .catch(() => {
        // Without the list only the suggested matches can be picked.
      });
    return () => {
      controller.abort();
    };
  }, [needsLocations, capability]);
  useEffect(() => {
    if (!needsSuppliers) return;
    const controller = new AbortController();
    listSuppliers(capability, controller.signal)
      .then((items) => {
        setSuppliers(items.filter((item) => item.retired_at === null));
      })
      .catch(() => {
        // Without the list only the suggested matches can be picked.
      });
    return () => {
      controller.abort();
    };
  }, [needsSuppliers, capability]);

  async function run<T>(
    request: () => Promise<T>,
    onSuccess: (value: T) => void,
  ) {
    setBusy(true);
    setError(null);
    try {
      onSuccess(await request());
    } catch (caught: unknown) {
      if (isExpectedAuthCancellation(caught)) return;
      if (caught instanceof ApiError && caught.status === 401) {
        sessionExpired();
        return;
      }
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  function reinspect(
    nextFile: File,
    params: {
      recordType: SheetRecordType;
      sheetName: string | null;
      headerRow: number | null;
    },
    then?: (value: SheetInspect) => void,
  ) {
    void run(
      () => inspectSheet(nextFile, params, capability),
      (value) => {
        setInspect(value);
        then?.(value);
      },
    );
  }

  function currentOptions(nextChoices = choices): SheetOptions {
    return {
      record_type: recordType,
      sheet_name: inspect?.selected_sheet ?? null,
      header_row: inspect?.header_row ?? null,
      mapping: { columns, append_unmapped_to_notes: appendUnmapped },
      choices: nextChoices,
    };
  }

  function runPreview(next: Step) {
    if (!file) return;
    const options = currentOptions();
    void run(
      () => previewSheet(file, options, capability),
      (response) => {
        setPreview({ response, options });
        setStep(next);
      },
    );
  }

  function runApply() {
    const csrfToken = activeCsrfToken(auth.state);
    if (!file || !preview || !csrfToken) return;
    setBusy(true);
    setError(null);
    applySheet(
      file,
      preview.options,
      preview.response.confirmation_token,
      csrfToken,
      capability,
    )
      .then((value) => {
        setResult(value);
        setStep("done");
      })
      .catch((caught: unknown) => {
        if (isExpectedAuthCancellation(caught)) return;
        if (caught instanceof ApiError && caught.status === 401) {
          sessionExpired();
          return;
        }
        setError(
          t("sheetImportWizard.nothingWasImportedCheckThe", {
            errorMessage: errorMessage(caught),
          }),
        );
        setStep("review");
      })
      .finally(() => {
        setBusy(false);
      });
  }

  function choose<K extends keyof SheetChoices>(
    group: K,
    key: string,
    value: NonNullable<SheetChoices[K][string]>,
  ) {
    setChoices((current) => {
      return { ...current, [group]: { ...current[group], [key]: value } };
    });
  }

  const stepIndex = steps.findIndex((item) => item.id === step);
  const problem = mappingProblem(columns);
  const rows = preview?.response.rows.filter(
    (row) => !onlyProblems || row.outcome !== "ready",
  );

  return (
    <section
      className="card import-workspace__primary sheet-import"
      aria-labelledby="sheet-import-heading"
    >
      <h3 id="sheet-import-heading">
        {t("sheetImportWizard.importASpreadsheet")}
      </h3>
      <FormSteps
        label={t("sheetImportWizard.spreadsheetImportSteps")}
        steps={steps.map((item) => item.label)}
        current={stepIndex}
      />

      {step === "type" && (
        <>
          <fieldset className="import-preview__choices sheet-import__types">
            <legend>{t("sheetImportWizard.whatIsEachRow")}</legend>
            {recordTypes.map((type) => (
              <label key={type.id} className="import-preview__choice">
                <input
                  type="radio"
                  name="sheet-import-type"
                  checked={recordType === type.id}
                  disabled={busy}
                  onChange={() => {
                    setRecordType(type.id);
                  }}
                />
                <span className="import-preview__choice-content">
                  <strong>{type.label}</strong>
                  <small>{type.hint}</small>
                </span>
              </label>
            ))}
          </fieldset>
          <SheetPreparation recordType={recordType} />
        </>
      )}

      {step === "upload" && (
        <>
          <div className="field">
            <label htmlFor="sheet-import-file">
              {t("sheetImportWizard.spreadsheet")}
            </label>
            <input
              id="sheet-import-file"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              aria-describedby="sheet-import-file-hint"
              disabled={busy}
              onChange={(event) => {
                const next = event.currentTarget.files?.[0] ?? null;
                setFile(next);
                setInspect(null);
                setChoices(emptyChoices());
                setPreview(null);
                if (next)
                  reinspect(next, {
                    recordType,
                    sheetName: null,
                    headerRow: null,
                  });
              }}
            />
            <small id="sheet-import-file-hint" className="import-field-hint">
              {t("sheetImportWizard.csvUtf8OrExcel")}
            </small>
          </div>
          {file && inspect && (
            <>
              {inspect.sheets.length > 1 && (
                <div className="field">
                  <label htmlFor="sheet-import-sheet">
                    {t("sheetImportWizard.sheet")}
                  </label>
                  <select
                    id="sheet-import-sheet"
                    value={inspect.selected_sheet ?? ""}
                    disabled={busy}
                    onChange={(event) => {
                      reinspect(file, {
                        recordType,
                        sheetName: event.currentTarget.value,
                        headerRow: null,
                      });
                    }}
                  >
                    {inspect.sheets.map((sheet) => (
                      <option key={sheet} value={sheet}>
                        {sheet}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="field">
                <label htmlFor="sheet-import-header">
                  {t("sheetImportWizard.headerRow")}
                </label>
                <select
                  id="sheet-import-header"
                  value={inspect.header_row}
                  disabled={busy}
                  onChange={(event) => {
                    reinspect(file, {
                      recordType,
                      sheetName: inspect.selected_sheet,
                      headerRow: Number(event.currentTarget.value),
                    });
                  }}
                >
                  {Array.from({ length: 10 }, (_, index) => index + 1).map(
                    (row) => (
                      <option key={row} value={row}>
                        {t("sheetImportWizard.row", {
                          row: String(row),
                          value:
                            row === inspect.detected_header_row
                              ? " (detected)"
                              : "",
                        })}
                      </option>
                    ),
                  )}
                </select>
              </div>
              <p role="status">
                {t("sheetImportWizard.dataColumns", {
                  row_count: inspect.row_count,
                  length: inspect.columns.length,
                  join: inspect.columns
                    .map((column) => column.header)
                    .join(", "),
                })}
              </p>
            </>
          )}
        </>
      )}

      {step === "map" && inspect && (
        <>
          <p>{t("sheetImportWizard.chooseTheFlorabaseFieldFor")}</p>
          <div className="sheet-import__table">
            <table className="import-field-guide__table">
              <caption className="sr-only">
                {t("sheetImportWizard.columnMapping")}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("sheetImportWizard.yourColumn")}</th>
                  <th scope="col">{t("sheetImportWizard.sampleValues")}</th>
                  <th scope="col">{t("sheetImportWizard.florabaseField")}</th>
                </tr>
              </thead>
              <tbody>
                {inspect.columns.map((column) => (
                  <tr key={column.key}>
                    <th scope="row">{column.header}</th>
                    <td>{column.samples.filter(Boolean).join(" · ") || "—"}</td>
                    <td>
                      <select
                        aria-label={t("sheetImportWizard.fieldForColumn", {
                          header: column.header,
                        })}
                        value={columns[column.key] ?? ""}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          setColumns((current) => ({
                            ...current,
                            [column.key]: value ? (value as SheetField) : null,
                          }));
                        }}
                      >
                        <option value="">
                          {t("sheetImportWizard.ignore")}
                        </option>
                        {inspect.allowed_fields.map((field) => (
                          <option key={field} value={field}>
                            {fieldLabels[field]}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <label className="sheet-import__check">
            <input
              type="checkbox"
              checked={appendUnmapped}
              onChange={(event) => {
                setAppendUnmapped(event.currentTarget.checked);
              }}
            />
            {t("sheetImportWizard.addIgnoredColumnsToNotes")}
          </label>
          {problem && (
            <p className="notice notice--error" role="alert">
              {problem}
            </p>
          )}
        </>
      )}

      {step === "review" && preview && (
        <ReviewGroups
          preview={preview.response}
          choices={choices}
          locations={locations}
          suppliers={suppliers}
          choose={choose}
        />
      )}

      {step === "rows" && preview && (
        <div className="import-preview">
          <div className="import-preview__heading">
            <p>
              {t("sheetImportWizard.readyNeedAttentionInvalid", {
                ready: String(preview.response.ready),
                needs_attention: String(preview.response.needs_attention),
                invalid: String(preview.response.invalid),
              })}
            </p>
            <label className="sheet-import__check">
              <input
                type="checkbox"
                checked={onlyProblems}
                onChange={(event) => {
                  setOnlyProblems(event.currentTarget.checked);
                }}
              />
              {t("sheetImportWizard.onlyProblems")}
            </label>
          </div>
          <div className="import-preview__rows">
            {rows?.map((row) => (
              <article
                key={row.row_number}
                className="import-preview__row"
                aria-label={t("sheetImportWizard.spreadsheetRow", {
                  row_number: String(row.row_number),
                })}
              >
                <div className="import-preview__row-heading">
                  <h4>
                    {t("sheetImportWizard.rowRowNumberRecord", {
                      row_number: String(row.row_number),
                      record: row.record,
                    })}
                  </h4>
                  <span
                    className={`import-preview__outcome import-preview__outcome--${row.outcome}`}
                  >
                    {outcomeLabels[row.outcome]}
                  </span>
                </div>
                {row.references.length > 0 && (
                  <ul>
                    {row.references.map((item) => (
                      <li key={item}>{item.replace(uuidPrefix, "")}</li>
                    ))}
                  </ul>
                )}
                {row.normalized.length > 0 && (
                  <div className="import-preview__normalized">
                    <strong>{t("sheetImportWizard.florabaseWillUse")}</strong>
                    <ul>
                      {row.normalized.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {row.messages.length > 0 && (
                  <ul className="import-preview__messages">
                    {row.messages.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
            {rows?.length === 0 && (
              <p>{t("sheetImportWizard.noRowsWithProblems")}</p>
            )}
          </div>
          {preview.response.can_apply ? (
            <p>
              {t("sheetImportWizard.importWillCreateIdentitiesLocations", {
                ready: preview.response.ready,
                kind: countKinds[recordType],
                will_create_identities: preview.response.will_create_identities,
                will_create_locations: preview.response.will_create_locations,
                will_create_suppliers: preview.response.will_create_suppliers,
              })}
            </p>
          ) : (
            <p>{t("sheetImportWizard.fixTheSpreadsheetOrThe")}</p>
          )}
        </div>
      )}

      {step === "done" && result && (
        <div role="status">
          <p className="notice">
            {t("sheetImportWizard.createdIdentitiesLocationsAndSuppliers", {
              records_created: result.records_created,
              kind: countKinds[recordType],
              identities_created: result.identities_created,
              locations_created: result.locations_created,
              suppliers_created: result.suppliers_created,
            })}
          </p>
          <ul className="sheet-import__created">
            {result.created_records.map((record) => (
              <li key={record.id}>
                <a href={`${recordRoutes[recordType]}${record.id}`}>
                  {record.label}
                </a>{" "}
                · {record.identity_label}
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}

      <div className="actions">
        {step === "type" && (
          <button
            className="button--primary"
            type="button"
            disabled={busy}
            onClick={() => {
              setError(null);
              // Back from a later step: the file is read again for the type chosen now.
              if (file && inspect)
                reinspect(
                  file,
                  {
                    recordType,
                    sheetName: inspect.selected_sheet,
                    headerRow: inspect.header_row,
                  },
                  () => {
                    setStep("upload");
                  },
                );
              else setStep("upload");
            }}
          >
            {t("sheetImportWizard.next")}
          </button>
        )}
        {step === "upload" && (
          <button
            className="button--primary"
            type="button"
            disabled={!inspect || busy}
            onClick={() => {
              if (!inspect) return;
              setError(null);
              setColumns(initialMapping(inspect, recordType));
              setChoices(emptyChoices());
              setStep("map");
            }}
          >
            {t("sheetImportWizard.next")}
          </button>
        )}
        {step === "map" && inspect && (
          <button
            className="button--primary"
            type="button"
            disabled={busy || problem !== null}
            onClick={() => {
              rememberMapping(
                recordType,
                inspect.columns.map((column) => column.header),
                columns,
              );
              runPreview("review");
            }}
          >
            {busy
              ? t("sheetImportWizard.checking")
              : t("sheetImportWizard.checkNamesAndPlaces")}
          </button>
        )}
        {step === "review" && (
          <>
            <button
              className="button--primary"
              type="button"
              disabled={busy}
              onClick={() => {
                runPreview("rows");
              }}
            >
              {busy
                ? t("sheetImportWizard.checking")
                : t("sheetImportWizard.checkRows")}
            </button>
            <button
              type="button"
              className="button--secondary"
              disabled={busy}
              onClick={() => {
                runPreview("review");
              }}
            >
              {t("sheetImportWizard.updateReview")}
            </button>
          </>
        )}
        {step === "rows" && preview && (
          <button
            className="button--primary"
            type="button"
            disabled={busy || !preview.response.can_apply}
            onClick={runApply}
          >
            {busy
              ? t("sheetImportWizard.importing")
              : t("sheetImportWizard.import")}
          </button>
        )}
        {(step === "upload" ||
          step === "map" ||
          step === "review" ||
          step === "rows") && (
          <button
            type="button"
            className="button--secondary"
            disabled={busy}
            onClick={() => {
              setError(null);
              setStep(steps[stepIndex - 1].id);
            }}
          >
            {t("sheetImportWizard.back")}
          </button>
        )}
        <button
          type="button"
          className="button--secondary"
          disabled={busy}
          onClick={onClose}
        >
          {step === "done"
            ? t("sheetImportWizard.close")
            : t("sheetImportWizard.cancel")}
        </button>
      </div>
    </section>
  );
}

function ReviewGroups({
  preview,
  choices,
  locations,
  suppliers,
  choose,
}: {
  preview: SheetPreview;
  choices: SheetChoices;
  locations: LocationResponse[];
  suppliers: SupplierListResponse[];
  choose: <K extends keyof SheetChoices>(
    group: K,
    key: string,
    value: NonNullable<SheetChoices[K][string]>,
  ) => void;
}) {
  const { capability } = useAuth();
  const count = (items: { status: string }[], status: string) =>
    items.filter((item) => item.status === status).length;
  return (
    <div className="sheet-import__review">
      <p>{t("sheetImportWizard.nothingIsCreatedUntilThe")}</p>

      <fieldset className="import-preview__choices">
        <legend>
          {t("sheetImportWizard.speciesMatchExistingIdentitiesNew", {
            count: String(count(preview.identities, "matched")),
            count2: String(count(preview.identities, "new")),
          })}
        </legend>
        {preview.identities.map((group, index) => {
          const choice = choices.identities[group.key];
          const action = choice?.action ?? group.action;
          const id = `sheet-identity-${String(index)}`;
          return (
            <div key={group.key} className="sheet-import__group">
              <p>
                <i className="scientific-name">{group.scientific_name}</i>
                {t("sheetImportWizard.valueCountRowsCount", {
                  count: group.row_count,
                  value: group.cultivar_name ? ` ‘${group.cultivar_name}’` : "",
                })}{" "}
                {group.status === "matched"
                  ? t("sheetImportWizard.usesIdentity", {
                      label:
                        group.matched_label ??
                        t("sheetImportWizard.existingIdentity"),
                    })
                  : group.status === "new"
                    ? t("sheetImportWizard.willBeCreated")
                    : t("sheetImportWizard.needsAttention")}
              </p>
              {(group.messages ?? []).map((message) => (
                <p key={message} className="import-preview__messages">
                  {message}
                </p>
              ))}
              {(group.candidates ?? []).length > 0 && (
                <div className="field">
                  <label htmlFor={`${id}-existing`}>
                    {t("sheetImportWizard.useExistingIdentity")}
                  </label>
                  <select
                    id={`${id}-existing`}
                    value={
                      action === "use_existing"
                        ? (choice?.existing_id ?? group.matched_id ?? "")
                        : ""
                    }
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      choose(
                        "identities",
                        group.key,
                        value
                          ? { action: "use_existing", existing_id: value }
                          : { action: "create" },
                      );
                    }}
                  >
                    <option value="">
                      {t("sheetImportWizard.noCreateANewIdentity")}
                    </option>
                    {(group.candidates ?? []).map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.label}
                        {candidate.match_kind === "near"
                          ? ` ${t("sheetImportWizard.similar")}`
                          : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {action === "create" && (
                <div className="field">
                  <label htmlFor={`${id}-name`}>
                    {t("sheetImportWizard.newScientificName")}
                  </label>
                  <WfoNameInput
                    id={`${id}-name`}
                    capability={capability}
                    value={choice?.scientific_name ?? group.scientific_name}
                    onChange={(event) => {
                      choose("identities", group.key, {
                        ...choice,
                        action: "create",
                        scientific_name: event.currentTarget.value,
                      });
                    }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </fieldset>

      {preview.locations.length > 0 && (
        <fieldset className="import-preview__choices">
          <legend>
            {t("sheetImportWizard.locationsExistingNew", {
              count: String(count(preview.locations, "matched")),
              count2: String(count(preview.locations, "new")),
            })}
          </legend>
          {preview.locations.map((group, index) => {
            const choice = choices.locations[group.key];
            const action = choice?.action ?? group.action;
            const id = `sheet-location-${String(index)}`;
            return (
              <div key={group.key} className="sheet-import__group">
                <p>
                  <strong>{group.raw_value}</strong>{" "}
                  {t("sheetImportWizard.countRowsValueCount", {
                    count: group.row_count,
                    value: group.matched_label
                      ? t("sheetImportWizard.uses", {
                          matched_label: group.matched_label,
                        })
                      : "",
                  })}
                </p>
                {(group.messages ?? []).map((message) => (
                  <p key={message} className="import-preview__messages">
                    {message}
                  </p>
                ))}
                <ActionSelect
                  id={`${id}-action`}
                  value={action}
                  onChange={(next) => {
                    choose("locations", group.key, { action: next });
                  }}
                />
                {action === "use_existing" && (
                  <ExistingSelect
                    id={`${id}-existing`}
                    label={t("sheetImportWizard.existingLocation")}
                    value={choice?.existing_id ?? group.matched_id ?? ""}
                    candidates={group.candidates ?? []}
                    all={locations.map((item) => ({
                      id: item.id,
                      label: item.display_path,
                    }))}
                    onChange={(value) => {
                      choose("locations", group.key, {
                        action: "use_existing",
                        existing_id: value || null,
                      });
                    }}
                  />
                )}
                {action === "create" && (
                  <>
                    <div className="field">
                      <label htmlFor={`${id}-name`}>
                        {t("sheetImportWizard.newLocationName")}
                      </label>
                      <input
                        id={`${id}-name`}
                        value={
                          choice?.name ?? group.create_name ?? group.raw_value
                        }
                        onChange={(event) => {
                          choose("locations", group.key, {
                            ...choice,
                            action: "create",
                            name: event.currentTarget.value,
                          });
                        }}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor={`${id}-parent`}>
                        {t("sheetImportWizard.createUnder")}
                      </label>
                      <select
                        id={`${id}-parent`}
                        value={choice?.parent_id ?? group.parent_id ?? ""}
                        onChange={(event) => {
                          choose("locations", group.key, {
                            ...choice,
                            action: "create",
                            parent_id: event.currentTarget.value || null,
                          });
                        }}
                      >
                        <option value="">
                          {t("sheetImportWizard.topLevel")}
                        </option>
                        {locations.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.display_path}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </fieldset>
      )}

      {preview.suppliers.length > 0 && (
        <fieldset className="import-preview__choices">
          <legend>
            {t("sheetImportWizard.suppliersExistingNew", {
              count: String(count(preview.suppliers, "matched")),
              count2: String(count(preview.suppliers, "new")),
            })}
          </legend>
          {preview.suppliers.map((group, index) => {
            const choice = choices.suppliers[group.key];
            const action = choice?.action ?? group.action;
            const id = `sheet-supplier-${String(index)}`;
            return (
              <div key={group.key} className="sheet-import__group">
                <p>
                  <strong>{group.raw_value}</strong>{" "}
                  {t("sheetImportWizard.countRowsValueCount", {
                    count: group.row_count,
                    value: group.matched_label
                      ? t("sheetImportWizard.uses", {
                          matched_label: group.matched_label,
                        })
                      : "",
                  })}
                </p>
                {(group.messages ?? []).map((message) => (
                  <p key={message} className="import-preview__messages">
                    {message}
                  </p>
                ))}
                <ActionSelect
                  id={`${id}-action`}
                  value={action}
                  onChange={(next) => {
                    choose("suppliers", group.key, { action: next });
                  }}
                />
                {action === "use_existing" && (
                  <ExistingSelect
                    id={`${id}-existing`}
                    label={t("sheetImportWizard.existingSupplier")}
                    value={choice?.existing_id ?? group.matched_id ?? ""}
                    candidates={group.candidates ?? []}
                    all={suppliers.map((item) => ({
                      id: item.id,
                      label: item.name,
                    }))}
                    onChange={(value) => {
                      choose("suppliers", group.key, {
                        action: "use_existing",
                        existing_id: value || null,
                      });
                    }}
                  />
                )}
                {action === "create" && (
                  <>
                    <div className="field">
                      <label htmlFor={`${id}-name`}>
                        {t("sheetImportWizard.newSupplierName")}
                      </label>
                      <input
                        id={`${id}-name`}
                        value={
                          choice?.name ?? group.create_name ?? group.raw_value
                        }
                        onChange={(event) => {
                          choose("suppliers", group.key, {
                            ...choice,
                            action: "create",
                            name: event.currentTarget.value,
                          });
                        }}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor={`${id}-kind`}>
                        {t("sheetImportWizard.kind")}
                      </label>
                      <select
                        id={`${id}-kind`}
                        value={choice?.kind ?? group.kind}
                        onChange={(event) => {
                          choose("suppliers", group.key, {
                            ...choice,
                            action: "create",
                            kind: event.currentTarget.value as SupplierKind,
                          });
                        }}
                      >
                        {Object.entries(supplierKinds).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}

type GroupAction = "use_existing" | "create" | "skip";

function ActionSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: GroupAction;
  onChange: (value: GroupAction) => void;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{t("sheetImportWizard.whatToDo")}</label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value as GroupAction);
        }}
      >
        <option value="use_existing">
          {t("sheetImportWizard.useAnExistingOne")}
        </option>
        <option value="create">{t("sheetImportWizard.createNew")}</option>
        <option value="skip">{t("sheetImportWizard.leaveEmpty")}</option>
      </select>
    </div>
  );
}

function ExistingSelect({
  id,
  label,
  value,
  candidates,
  all,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  candidates: { id: string; label: string; match_kind: string }[];
  all: { id: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const suggested = new Set(candidates.map((candidate) => candidate.id));
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        <option value="">{t("sheetImportWizard.choose")}</option>
        {candidates.length > 0 && (
          <optgroup label={t("sheetImportWizard.suggested")}>
            {candidates.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.label}
                {candidate.match_kind === "near"
                  ? ` ${t("sheetImportWizard.similar")}`
                  : ""}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label={t("sheetImportWizard.all")}>
          {all
            .filter((item) => !suggested.has(item.id))
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
        </optgroup>
      </select>
    </div>
  );
}
