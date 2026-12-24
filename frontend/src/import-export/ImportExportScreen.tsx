import { FormSteps } from "../components/form/FormSteps";
import { SettingsPage } from "../settings/SettingsPage";
import { ActionButton } from "../components/Action";
import { useState } from "react";
import "./import-export.css";

import { SheetImportWizard } from "./SheetImportWizard";
import { FullExportCard } from "./FullExportCard";

import {
  activeCsrfToken,
  ApiError,
  downloadProtectedFile,
  isExpectedAuthCancellation,
  NativeFileActionUnavailableError,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  applyImport,
  getFieldGuide,
  previewImport,
  recordTypes,
  type ImportPreview,
  type ImportResult,
  type FieldGuideItem,
  type PreviewOutcome,
  type RecordType,
} from "./api";
import { getT } from "../i18n";
import { importExportCatalog } from "../i18n/catalogs/importExport";
const t = getT(importExportCatalog);

const outcomeLabels: Record<PreviewOutcome, string> = {
  ready: t("importExportScreen.readyToCreate"),
  already_exists: t("importExportScreen.alreadyExists"),
  needs_choice: t("importExportScreen.chooseAnAction"),
  invalid: t("importExportScreen.invalid"),
  unresolved_reference: t("importExportScreen.unresolvedReference"),
  ambiguous_reference: t("importExportScreen.ambiguousReference"),
  conflict: t("importExportScreen.conflict"),
};

const actionLabels = {
  use_existing: t("importExportScreen.useExisting"),
  update_existing: t("importExportScreen.updateExisting"),
  create_separate: t("importExportScreen.createSeparate"),
  choose_reference: t("importExportScreen.chooseThisRecord"),
} as const;

const controlledFields = new Set([
  "kind",
  "source_kind",
  "direct_origin_kind",
  "quantity_kind",
  "quantity_unit",
  "quantity_certainty",
  "lifecycle",
]);

function acceptedValue(field: FieldGuideItem): string {
  return controlledFields.has(field.field)
    ? field.accepted.split(", ").join(" · ")
    : field.accepted;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body;
    if (body && typeof body === "object" && "detail" in body) {
      const detail = body.detail;
      if (typeof detail === "string") return detail;
    }
    return t("importExportScreen.requestFailedCheckTheCsv", {
      status: String(error.status),
    });
  }
  return t("importExportScreen.couldNotReachFlorabaseTry");
}

export function ImportExportScreen() {
  const auth = useAuth();
  const [kind, setKind] = useState<RecordType>("botanical-identities");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "ready" | "attention">("all");
  const [choices, setChoices] = useState<
    Record<string, Record<string, string> | undefined>
  >({});
  const [guideOpen, setGuideOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [guide, setGuide] = useState<FieldGuideItem[] | null>(null);
  const [guideBusy, setGuideBusy] = useState(false);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [activeDownload, setActiveDownload] = useState<
    "template" | "example" | "export" | null
  >(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const owner =
    auth.state.status === "authenticated" && auth.state.session.owner;
  const selectedType =
    recordTypes.find((type) => type.id === kind)?.label ?? "records";
  const activeStep = result ? 4 : preview ? 3 : file ? 2 : 1;

  function reset() {
    setPreview(null);
    setResult(null);
    setError(null);
    setDownloadError(null);
    setFilter("all");
    setChoices({});
  }

  async function triggerDownload(
    slot: "template" | "example" | "export",
    path: string,
    fallbackFilename: string,
  ) {
    if (activeDownload !== null || !authorized) return;
    setActiveDownload(slot);
    setDownloadError(null);
    try {
      await downloadProtectedFile({
        path,
        capability,
        fallbackFilename,
        accept: "text/csv",
      });
    } catch (caught: unknown) {
      if (isExpectedAuthCancellation(caught)) return;
      if (caught instanceof ApiError && caught.status === 401) {
        sessionExpired();
        return;
      }
      if (caught instanceof NativeFileActionUnavailableError) {
        setDownloadError(caught.message);
        return;
      }
      setDownloadError(t("importExportScreen.couldNotDownloadTheRequested"));
    } finally {
      setActiveDownload(null);
    }
  }

  async function toggleGuide() {
    if (guideOpen) {
      setGuideOpen(false);
      return;
    }
    setGuideOpen(true);
    if (guide || !authorized) return;
    setGuideBusy(true);
    setGuideError(null);
    try {
      setGuide((await getFieldGuide(kind, capability)).fields);
    } catch (caught: unknown) {
      if (isExpectedAuthCancellation(caught)) return;
      if (caught instanceof ApiError && caught.status === 401) {
        sessionExpired();
        return;
      }
      setGuideError(errorMessage(caught));
    } finally {
      setGuideBusy(false);
    }
  }

  async function validate() {
    if (!file || !authorized) return;
    setBusy("preview");
    setError(null);
    setResult(null);
    setFilter("all");
    setChoices({});
    try {
      const response = await previewImport(kind, file, capability);
      setPreview(response);
    } catch (caught: unknown) {
      if (isExpectedAuthCancellation(caught)) return;
      if (caught instanceof ApiError && caught.status === 401) {
        sessionExpired();
        return;
      }
      setPreview(null);
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    const csrfToken = activeCsrfToken(auth.state);
    if (!file || !preview || !csrfToken || !authorized) return;
    setBusy("apply");
    setError(null);
    try {
      const response = await applyImport(
        kind,
        file,
        preview.confirmation_token,
        csrfToken,
        choices,
        capability,
      );
      setResult(response);
      setPreview(null);
    } catch (caught: unknown) {
      if (isExpectedAuthCancellation(caught)) return;
      if (caught instanceof ApiError && caught.status === 401) {
        sessionExpired();
        return;
      }
      setPreview(null);
      setError(
        t("importExportScreen.validateTheFileAgainBefore", {
          errorMessage: errorMessage(caught),
        }),
      );
    } finally {
      setBusy(null);
    }
  }

  const visibleRows = preview?.rows.filter((row) => {
    if (filter === "ready")
      return row.outcome === "ready" || row.outcome === "already_exists";
    if (filter === "attention")
      return row.outcome !== "ready" && row.outcome !== "already_exists";
    return true;
  });
  const canApply =
    preview?.rows.every(
      (row) =>
        !row.hard_blocker &&
        [...new Set(row.options.map((option) => option.key))].every((key) =>
          Boolean(choices[String(row.row_number)]?.[key]),
        ),
    ) ?? false;

  return (
    <SettingsPage
      title={t("importExportScreen.importExport")}
      titleId="import-title"
      description={t("importExportScreen.exchangeCollectionDataUsingFlorabase")}
      className="import-workspace"
    >
      {sheetOpen ? (
        <SheetImportWizard
          onClose={() => {
            setSheetOpen(false);
          }}
        />
      ) : (
        <section
          className="card import-workspace__primary"
          aria-labelledby="sheet-launch-heading"
        >
          <h3 id="sheet-launch-heading">
            {t("importExportScreen.importASpreadsheet")}
          </h3>
          <p>{t("importExportScreen.bringInYourOwnCsv")}</p>
          <div className="actions">
            <button
              className="button--primary"
              type="button"
              disabled={!owner || !authorized}
              onClick={() => {
                setSheetOpen(true);
              }}
            >
              {t("importExportScreen.importASpreadsheet")}
            </button>
          </div>
        </section>
      )}
      <FullExportCard />
      <details className="import-advanced">
        <summary>{t("importExportScreen.advancedSummary")}</summary>
        <p>{t("importExportScreen.advancedHelp")}</p>
        <div className="import-workspace__grid">
          <section
            className="card import-workspace__primary"
            aria-labelledby="import-heading"
          >
            <h3 id="import-heading">{t("importExportScreen.importCsv")}</h3>
            <FormSteps
              label={t("importExportScreen.importSteps")}
              steps={[
                t("importExportScreen.template"),
                t("importExportScreen.upload"),
                t("importExportScreen.previewPlain"),
                t("importExportScreen.import"),
              ]}
              current={activeStep - 1}
            />
            <div className="field">
              <label htmlFor="import-record-type">
                {t("importExportScreen.recordType")}
              </label>
              <select
                id="import-record-type"
                value={kind}
                disabled={busy !== null}
                onChange={(event) => {
                  setKind(event.currentTarget.value as RecordType);
                  setFile(null);
                  setGuide(null);
                  setGuideOpen(false);
                  setGuideError(null);
                  reset();
                }}
              >
                {recordTypes.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.label}
                  </option>
                ))}
              </select>
            </div>
            <div
              className="import-format-actions"
              role="group"
              aria-label={t("importExportScreen.csvPreparation")}
            >
              <button
                type="button"
                className="import-resource"
                disabled={activeDownload !== null || !authorized}
                onClick={() =>
                  void triggerDownload(
                    "template",
                    `/api/v1/imports/templates/${kind}.csv`,
                    `${kind}-template.csv`,
                  )
                }
              >
                {activeDownload === "template"
                  ? t("importExportScreen.downloading")
                  : t("importExportScreen.blankTemplate")}
              </button>
              <button
                type="button"
                className="import-resource"
                disabled={activeDownload !== null || !authorized}
                onClick={() =>
                  void triggerDownload(
                    "example",
                    `/api/v1/imports/examples/${kind}.csv`,
                    `${kind}-example.csv`,
                  )
                }
              >
                {activeDownload === "example"
                  ? t("importExportScreen.downloading")
                  : t("importExportScreen.exampleCsv")}
              </button>
              <button
                type="button"
                className="import-resource"
                aria-expanded={guideOpen}
                aria-controls="import-field-guide"
                onClick={() => void toggleGuide()}
              >
                {guideOpen
                  ? t("importExportScreen.hideGuide")
                  : t("importExportScreen.fieldGuide")}
              </button>
            </div>
            {downloadError && (
              <p className="notice notice--error" role="alert">
                {downloadError}
              </p>
            )}
            <div className="field">
              <label htmlFor="import-file">
                {t("importExportScreen.csvFile")}
              </label>
              <input
                id="import-file"
                key={kind}
                type="file"
                accept=".csv,text/csv"
                aria-describedby="import-file-hint"
                disabled={busy !== null || !owner}
                onChange={(event) => {
                  setFile(event.currentTarget.files?.[0] ?? null);
                  reset();
                }}
              />
              <small id="import-file-hint" className="import-field-hint">
                {t("importExportScreen.utf8UpTo2")}
              </small>
            </div>
            {!owner && (
              <p>{t("importExportScreen.onlyTheCollectionOwnerCan")}</p>
            )}
            <div className="actions">
              <button
                className="button--primary"
                type="button"
                disabled={!file || busy !== null || !owner}
                onClick={() => void validate()}
              >
                {busy === "preview"
                  ? t("importExportScreen.validating")
                  : t("importExportScreen.validateAndPreview")}
              </button>
            </div>
            {error && (
              <p className="notice notice--error" role="alert">
                {error}
              </p>
            )}
            {result && (
              <div className="notice" role="status">
                {t("importExportScreen.createdUpdatedUsedExisting", {
                  created: result.created,
                  updated: String(result.updated),
                  already_exists: String(result.already_exists),
                })}
              </div>
            )}
          </section>
          <aside
            className="import-workspace__secondary"
            aria-labelledby="export-heading"
          >
            <h3 id="export-heading">{t("importExportScreen.exportCsv")}</h3>
            <p className="import-workspace__selected">{selectedType}</p>
            <ActionButton
              icon="download"
              variant="secondary"
              aria-label={t("importExportScreen.downloadCsv", { selectedType })}
              disabled={
                (auth.state.status === "authenticated" &&
                  auth.state.session.demo_readonly) ||
                activeDownload !== null ||
                !authorized
              }
              onClick={() =>
                void triggerDownload(
                  "export",
                  `/api/v1/exports/${kind}.csv`,
                  `${kind}.csv`,
                )
              }
            >
              {activeDownload === "export"
                ? t("importExportScreen.downloading")
                : t("importExportScreen.downloadCsvPlain")}
            </ActionButton>
            <p>{t("importExportScreen.forSpreadsheetsNotBackupOr")}</p>
            <div className="import-order">
              <strong>{t("importExportScreen.recommendedImportOrder")}</strong>
              <p>
                {t("importExportScreen.identitiesSuppliersLocationsSeedLots")}
              </p>
            </div>
          </aside>
        </div>
        <section
          id="import-field-guide"
          className="import-field-guide"
          aria-labelledby="import-guide-heading"
          hidden={!guideOpen}
        >
          <div className="import-field-guide__heading">
            <div>
              <p className="eyebrow">{t("importExportScreen.csvReference")}</p>
              <h3 id="import-guide-heading">
                {t("importExportScreen.fieldGuideSelectedType", {
                  selectedType,
                })}
              </h3>
            </div>
            <p>{t("importExportScreen.exactNamesAndPathsResolve")}</p>
          </div>
          {kind === "plants" && (
            <p>{t("importExportScreen.aPlantIsOneIndividual")}</p>
          )}
          {kind === "plant-groups" && (
            <p>{t("importExportScreen.aPlantGroupIsA")}</p>
          )}
          {guideBusy && (
            <p role="status">{t("importExportScreen.loadingFieldGuide")}</p>
          )}
          {guideError && (
            <p className="notice notice--error" role="alert">
              {guideError}
            </p>
          )}
          {guide && (
            <>
              <div className="import-field-guide__table-wrap">
                <table className="import-field-guide__table">
                  <caption className="sr-only">
                    {t("importExportScreen.csvFieldsFor", { selectedType })}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">{t("importExportScreen.field")}</th>
                      <th scope="col">{t("importExportScreen.required")}</th>
                      <th scope="col">
                        {t("importExportScreen.acceptedFormat")}
                      </th>
                      <th scope="col">{t("importExportScreen.example")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {guide.map((field) => (
                      <tr key={field.field}>
                        <th scope="row">
                          <code>{field.field}</code>
                          <span>{field.meaning}</span>
                          {field.notes && <small>{field.notes}</small>}
                        </th>
                        <td>
                          {field.required
                            ? t("importExportScreen.yes")
                            : t("importExportScreen.no")}
                        </td>
                        <td>{acceptedValue(field)}</td>
                        <td>
                          <code>{field.example}</code>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="import-field-guide__mobile">
                {guide.map((field) => (
                  <article key={field.field}>
                    <div className="import-field-guide__mobile-heading">
                      <h4>
                        <code>{field.field}</code>
                      </h4>
                      <span>
                        {field.required
                          ? t("importExportScreen.required")
                          : t("importExportScreen.optional")}
                      </span>
                    </div>
                    <p>{field.meaning}</p>
                    <p className="import-field-guide__accepted">
                      {acceptedValue(field)}
                    </p>
                    <p>
                      {t("importExportScreen.exampleColon")}{" "}
                      <code>{field.example}</code>
                    </p>
                    {field.notes && <small>{field.notes}</small>}
                  </article>
                ))}
              </div>
            </>
          )}
        </section>
        {preview && (
          <section
            className="card import-preview"
            aria-labelledby="preview-heading"
          >
            <div className="import-preview__heading">
              <div>
                <h3 id="preview-heading">
                  {t("importExportScreen.preview")} {file?.name}
                </h3>
                <p>
                  {t("importExportScreen.readyAlreadyExistNeedAttention", {
                    ready: String(preview.ready),
                    already_exists: String(preview.already_exists),
                    needs_attention: String(preview.needs_attention),
                  })}
                </p>
              </div>
              <div
                className="import-preview__filters"
                role="group"
                aria-label={t("importExportScreen.filterPreviewRows")}
              >
                {(["all", "ready", "attention"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="filter-chip"
                    aria-pressed={filter === value}
                    onClick={() => {
                      setFilter(value);
                    }}
                  >
                    {value === "all"
                      ? t("importExportScreen.all")
                      : value === "ready"
                        ? t("importExportScreen.ready")
                        : t("importExportScreen.needsAttention")}
                  </button>
                ))}
              </div>
            </div>
            <div className="import-preview__rows">
              {visibleRows?.map((row) => (
                <article
                  key={row.row_number}
                  className="import-preview__row"
                  aria-label={t("importExportScreen.csvRecord", {
                    row_number: String(row.row_number),
                  })}
                >
                  <div className="import-preview__row-heading">
                    <h4>
                      {t("importExportScreen.row", {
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
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  )}
                  {row.normalized.length > 0 && (
                    <div className="import-preview__normalized">
                      <strong>
                        {t("importExportScreen.florabaseWillUse")}
                      </strong>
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
                  {[...new Set(row.options.map((option) => option.key))].map(
                    (key) => (
                      <fieldset key={key} className="import-preview__choices">
                        <legend>
                          {key === "record"
                            ? t("importExportScreen.chooseWhatHappensToThis")
                            : t("importExportScreen.chooseField", {
                                field: key.replaceAll("_", " "),
                              })}
                        </legend>
                        {row.options
                          .filter((option) => option.key === key)
                          .map((option) => (
                            <label
                              key={option.token}
                              className="import-preview__choice"
                            >
                              <input
                                type="radio"
                                name={`import-${String(row.row_number)}-${key}`}
                                checked={
                                  choices[String(row.row_number)]?.[key] ===
                                  option.token
                                }
                                onChange={() => {
                                  setChoices((current) => ({
                                    ...current,
                                    [row.row_number]: {
                                      ...current[String(row.row_number)],
                                      [key]: option.token,
                                    },
                                  }));
                                }}
                              />
                              <div className="import-preview__choice-content">
                                <strong>
                                  {actionLabels[option.action]}: {option.label}
                                </strong>
                                <small>{option.details}</small>
                                {option.changes.length > 0 && (
                                  <table className="import-preview__diff-table">
                                    <caption>
                                      {option.action === "update_existing"
                                        ? t(
                                            "importExportScreen.changesIfUpdated",
                                          )
                                        : t(
                                            "importExportScreen.csvDifferencesLeftUnchanged",
                                          )}
                                    </caption>
                                    <thead>
                                      <tr>
                                        <th scope="col">
                                          {t("importExportScreen.field")}
                                        </th>
                                        <th scope="col">
                                          {t("importExportScreen.existing")}
                                        </th>
                                        <th scope="col">CSV</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {option.changes.map((change) => (
                                        <tr key={change.field}>
                                          <th scope="row">
                                            {change.field.replaceAll("_", " ")}
                                          </th>
                                          <td>
                                            {change.before ||
                                              t("importExportScreen.blank")}
                                          </td>
                                          <td>
                                            {change.after ||
                                              t("importExportScreen.blank")}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                )}
                              </div>
                            </label>
                          ))}
                      </fieldset>
                    ),
                  )}
                </article>
              ))}
            </div>
            {!canApply ? (
              <p>{t("importExportScreen.resolveEachChoiceOrCorrect")}</p>
            ) : (
              <div className="actions">
                <button
                  className="button--primary"
                  type="button"
                  disabled={busy !== null || !owner}
                  onClick={() => void confirm()}
                >
                  {busy === "apply"
                    ? t("importExportScreen.importing")
                    : t("importExportScreen.confirmImport")}
                </button>
                <button
                  type="button"
                  className="button--secondary"
                  disabled={busy !== null}
                  onClick={reset}
                >
                  {t("importExportScreen.cancelPreview")}
                </button>
              </div>
            )}
          </section>
        )}
      </details>
    </SettingsPage>
  );
}
