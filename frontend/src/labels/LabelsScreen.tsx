import { WriteOnly } from "../components/WriteOnly";
import { useAnnounce } from "../components/announcer/context";
import { LoadingRegion, SkeletonText } from "../components/async/Skeleton";
import { PageFrame } from "../components/PageFrame";
import { ActionButton } from "../components/Action";
import { FieldLabel } from "../components/FieldLabel";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";

import { EmptyState, ErrorState } from "../components/WorkspaceUI";
import { isNativeShell } from "../mobile/runtime";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  getApplicationSettings,
  saveApplicationSettings,
} from "../settings/api";
import { QrDestinationDialog } from "../settings/QrDestinationDialog";
import { CategoryGlyph } from "./CategoryGlyph";
import { qrGeometry } from "./qrCode";
import { LabelIdentity, LabelSheet } from "./LabelSheet";
import {
  composePages,
  isLabelKind,
  labelKey,
  labelKinds,
  labelPresets,
  isLabelPreset,
  pickerLabel,
  pickerDescription,
  recordUrl,
  maxLabels,
  labelTypeNames,
  listLabelRecords,
  sourceHref,
  type LabelEntry,
  type LabelKind,
  type LabelRecord,
  type LabelPresetId,
} from "./labelData";
import "./labels.css";
import { getT } from "../i18n";
import { labelsCatalog } from "../i18n/catalogs/labels";
const t = getT(labelsCatalog);

type RecordsState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; records: LabelRecord[] };
export function LabelsScreen({
  initialKind,
  initialId,
  openQrDestination = false,
}: {
  initialKind?: string;
  initialId?: string;
  /** The former Settings QR link (#/settings?tab=general) opens the QR dialog here. */
  openQrDestination?: boolean;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [presetId, setPresetId] = useState<LabelPresetId>("medium");
  const [configuration, setConfiguration] = useState<{
    status: "loading" | "error" | "ready";
    baseUrl: string | null;
  }>({ status: "loading", baseUrl: null });
  const [editingQr, setEditingQr] = useState(openQrDestination);
  // Once open, the one-time ?qr=edit marker leaves the address (a reload shows Labels).
  useEffect(() => {
    if (openQrDestination && window.location.hash === "#/labels?qr=edit")
      window.history.replaceState(null, "", "#/labels");
  }, [openQrDestination]);
  const [settingsRetry, setSettingsRetry] = useState(0);
  const [defaultPreset, setDefaultPreset] = useState<LabelPresetId | null>(
    null,
  );
  const [savingDefault, setSavingDefault] = useState(false);
  const [defaultError, setDefaultError] = useState("");
  const [defaultMessage, setDefaultMessage] = useState("");
  const preset = labelPresets[presetId];
  const labelsPerPage = preset.columns * preset.rows;
  const [kind, setKind] = useState<LabelKind>(
    isLabelKind(initialKind) ? initialKind : "seed-lot",
  );
  const [records, setRecords] = useState<RecordsState>({ status: "loading" });
  const [selectedId, setSelectedId] = useState("");
  const [entries, setEntries] = useState<LabelEntry[]>([]);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const announce = useAnnounce();
  const initialHandled = useRef(false);
  const recordType = useRef<HTMLSelectElement>(null);
  const total = entries.reduce((sum, entry) => sum + entry.copies, 0);
  const pages = composePages(entries, preset);
  const denseQr =
    configuration.baseUrl !== null &&
    entries.some(
      ({ record }) =>
        preset.qrMm /
          qrGeometry(
            recordUrl(
              record.kind,
              record.id,
              configuration.baseUrl,
              record.harvestId,
            ),
          ).size <
        0.22,
    );
  const canPrint =
    total > 0 &&
    configuration.status === "ready" &&
    configuration.baseUrl !== null &&
    !denseQr;
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getApplicationSettings(capability, controller.signal)
      .then((settings) => {
        if (controller.signal.aborted) return;
        setPresetId(settings.default_label_preset);
        setDefaultPreset(settings.default_label_preset);
        setConfiguration({
          status: "ready",
          baseUrl: settings.public_qr_base_url,
        });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setConfiguration({ status: "error", baseUrl: null });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, settingsRetry]);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listLabelRecords(kind, capability, controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setRecords({ status: "ready", records: loaded });
        if (!initialHandled.current) {
          initialHandled.current = true;
          if (initialKind || initialId) {
            const target = loaded.find((record) => record.id === initialId);
            if (!isLabelKind(initialKind) || !target)
              setError(t("labelsScreen.theRequestedLabelSourceIs"));
            else {
              setEntries([{ record: target, copies: 1 }]);
              announce(t("labelsScreen.recordAddedToTheBatch"));
            }
          }
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setRecords({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [
    announce,
    authorized,
    capability,
    kind,
    retry,
    initialKind,
    initialId,
    sessionExpired,
  ]);
  function addRecord() {
    if (records.status !== "ready") return;
    const record = records.records.find(({ id }) => id === selectedId);
    if (!record) return;
    if (total >= maxLabels) {
      setError(t("labelsScreen.aBatchHolds360Labels"));
      return;
    }
    setEntries((current) =>
      current.some((entry) => labelKey(entry.record) === labelKey(record))
        ? current.map((entry) =>
            labelKey(entry.record) === labelKey(record)
              ? { ...entry, copies: entry.copies + 1 }
              : entry,
          )
        : [...current, { record, copies: 1 }],
    );
    setError(null);
    announce(
      t("labelsScreen.addedInTheBatch", {
        value: labelTypeNames[kind],
        count: total + 1,
      }),
    );
  }
  async function setAsDefault() {
    const token = activeCsrfToken(auth.state);
    if (!token) return;
    setSavingDefault(true);
    setDefaultError("");
    setDefaultMessage("");
    try {
      // Preserve the latest configured origin when saving this preference.
      const latest = await getApplicationSettings(capability);
      const saved = await saveApplicationSettings(
        { ...latest, default_label_preset: presetId },
        token,
        capability,
      );
      setDefaultPreset(saved.default_label_preset);
      setConfiguration({ status: "ready", baseUrl: saved.public_qr_base_url });
      const saidSaved = t("labelsScreen.defaultLabelSizeSaved");
      setDefaultMessage(saidSaved);
      announce(saidSaved);
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else setDefaultError(t("labelsScreen.couldNotSaveTheDefault"));
    } finally {
      setSavingDefault(false);
    }
  }
  return (
    <section
      className="workspace ui-page labels-workspace"
      aria-labelledby="labels-heading"
    >
      <PageFrame
        title={t("labelsScreen.printLabels")}
        titleId="labels-heading"
        eyebrow={t("labelsScreen.collection")}
        description={t("labelsScreen.prepareCollectionMaterialForPrint")}
        tools={
          <ActionButton
            icon="print"
            type="button"
            disabled={!canPrint}
            onClick={() => {
              if (!canPrint) return;
              if (isNativeShell()) {
                setError("");
                void import("../mobile/fileActions")
                  .then(({ printNativePage }) =>
                    printNativePage(t("labelsScreen.florabaseLabels")),
                  )
                  .catch(() => {
                    setError(t("labelsScreen.couldNotOpenAndroidPrinting"));
                  });
                return;
              }
              try {
                window.print();
              } catch {
                setError(t("labelsScreen.couldNotOpenBrowserPrinting"));
              }
            }}
          >
            {t("labelsScreen.print")}
          </ActionButton>
        }
      />
      {configuration.status === "loading" ? (
        <LoadingRegion
          className="label-qr-destination"
          label={t("labelsScreen.loadingPrintSettings")}
        >
          <SkeletonText size="short" />
          <SkeletonText size="long" />
          <SkeletonText />
        </LoadingRegion>
      ) : configuration.status === "error" ? (
        <ErrorState
          onRetry={() => {
            setConfiguration({ status: "loading", baseUrl: null });
            setSettingsRetry((n) => n + 1);
          }}
        >
          {t("labelsScreen.couldNotLoadPrintSettings")}
        </ErrorState>
      ) : (
        <section
          className={`label-qr-destination${configuration.baseUrl ? "" : " label-qr-destination--unset"}`}
          aria-labelledby="label-qr-destination-title"
        >
          <div className="label-qr-destination__text">
            <h3 id="label-qr-destination-title">
              {t("labelsScreen.qrDestination")}
            </h3>
            <p className="label-qr-destination__help">
              {t("labelsScreen.thePublicAddressEncodedIn")}
            </p>
            {configuration.baseUrl ? (
              <p className="label-qr-destination__value">
                {t("labelsScreen.qrDestinationBaseUrl", {
                  baseUrl: configuration.baseUrl,
                })}
              </p>
            ) : (
              <p className="label-qr-destination__warning">
                {t("labelsScreen.qrDestinationIsNotConfigured")}
              </p>
            )}
          </div>
          <WriteOnly>
            <ActionButton
              icon="edit"
              type="button"
              className="button--secondary"
              onClick={() => {
                setEditingQr(true);
              }}
            >
              {t("labelsScreen.editQrDestination")}
            </ActionButton>
          </WriteOnly>
        </section>
      )}
      {editingQr && configuration.status === "ready" && (
        <QrDestinationDialog
          value={configuration.baseUrl}
          onClose={() => {
            setEditingQr(false);
          }}
          onSaved={(settings) => {
            setConfiguration({
              status: "ready",
              baseUrl: settings.public_qr_base_url,
            });
            setDefaultPreset(settings.default_label_preset);
            announce(t("labelsScreen.qrDestinationSavedLabelsUpdated"));
          }}
        />
      )}
      {denseQr && (
        <p className="notice notice--warning" role="alert">
          {t("labelsScreen.theQrDestinationIsToo")}
        </p>
      )}
      <div className="label-composer">
        <section
          className="label-controls"
          aria-labelledby="label-selection-heading"
        >
          <div className="label-preset">
            <h3>{t("labelsScreen.printFormat")}</h3>
            <div className="label-format-choice">
              <label>
                {t("labelsScreen.labelSize")}
                <select
                  value={presetId}
                  disabled={configuration.status === "loading" || savingDefault}
                  onChange={(event) => {
                    if (isLabelPreset(event.target.value))
                      setPresetId(event.target.value);
                    setDefaultMessage("");
                    setDefaultError("");
                  }}
                >
                  {Object.values(labelPresets).map((size) => (
                    <option key={size.id} value={size.id}>
                      {size.title}
                    </option>
                  ))}
                </select>
              </label>
              {defaultPreset === presetId ? (
                <span className="label-default-indicator">
                  {t("labelsScreen.default")}
                </span>
              ) : (
                <WriteOnly>
                  <button
                    type="button"
                    className="button--secondary"
                    disabled={configuration.status !== "ready" || savingDefault}
                    onClick={() => {
                      void setAsDefault();
                    }}
                  >
                    {savingDefault
                      ? t("labelsScreen.saving")
                      : t("labelsScreen.setAsDefault")}
                  </button>
                </WriteOnly>
              )}
            </div>
            {defaultError && <p role="alert">{defaultError}</p>}
            {defaultMessage && <p>{defaultMessage}</p>}
            <small>
              {t("labelsScreen.a4ColumnsRowsLabelsSheet", {
                columns: preset.columns,
                rows: preset.rows,
                labelsPerPage,
              })}
            </small>
          </div>
          <h3 id="label-selection-heading">{t("labelsScreen.addMaterial")}</h3>
          <label>
            {t("labelsScreen.recordType")}
            <select
              ref={recordType}
              value={kind}
              onChange={(event) => {
                if (
                  !isLabelKind(event.target.value) ||
                  event.target.value === kind
                )
                  return;
                setKind(event.target.value);
                setSelectedId("");
                setRecords({ status: "loading" });
                setError(null);
              }}
            >
              {labelKinds.map((target) => (
                <option key={target} value={target}>
                  {labelTypeNames[target]}
                </option>
              ))}
            </select>
          </label>
          {records.status === "loading" ? (
            <LoadingRegion label={t("labelsScreen.loadingRecords")}>
              <SkeletonText size="short" />
              <span className="label-picker-skeleton" />
            </LoadingRegion>
          ) : records.status === "error" ? (
            <ErrorState
              onRetry={() => {
                setRecords({ status: "loading" });
                setRetry((value) => value + 1);
              }}
            >
              {t("labelsScreen.couldNotLoadRecords")}
            </ErrorState>
          ) : !records.records.length ? (
            <EmptyState>
              {t("labelsScreen.noRecordsAvailable", {
                lowerCase: labelTypeNames[kind].toLowerCase(),
              })}
            </EmptyState>
          ) : (
            <ReferencePicker
              key={kind}
              label={t("labelsScreen.record")}
              choices={records.records.map((record) => ({
                id: record.id,
                label: pickerLabel(record),
                description: pickerDescription(record),
              }))}
              value={selectedId}
              onChange={setSelectedId}
            />
          )}
          <button
            type="button"
            className="button--secondary"
            disabled={
              records.status !== "ready" || !selectedId || total >= maxLabels
            }
            onClick={addRecord}
          >
            {t("labelsScreen.addRecord")}
          </button>
          {error && (
            <p className="notice notice--error" role="alert">
              {error}
            </p>
          )}
          <div className="label-batch-heading">
            <h3>{t("labelsScreen.selectedMaterial")}</h3>
            <span>{t("labelsScreen.records", { count: entries.length })}</span>
          </div>
          {!entries.length ? (
            <EmptyState>
              {t("labelsScreen.noMaterialSelectedAddCollection")}
            </EmptyState>
          ) : (
            <ul
              className="label-entries"
              aria-label={t("labelsScreen.selectedMaterial")}
            >
              {entries.map((entry) => {
                const key = labelKey(entry.record);
                const description = `${labelTypeNames[entry.record.kind]}: ${entry.record.context ?? entry.record.botanicalName}`;
                return (
                  <li key={key}>
                    <div className="label-source-meta">
                      <small>
                        <CategoryGlyph kind={entry.record.kind} />
                        {labelTypeNames[entry.record.kind]}
                      </small>
                    </div>
                    <a href={sourceHref(entry.record)}>
                      <LabelIdentity record={entry.record} />
                    </a>
                    {entry.record.context && (
                      <span>{entry.record.context}</span>
                    )}
                    <div className="label-entry-actions">
                      <label>
                        <FieldLabel as="span" required>
                          {t("labelsScreen.copies")}
                        </FieldLabel>
                        <input
                          aria-required="true"
                          aria-label={t("labelsScreen.copiesFor", {
                            description,
                          })}
                          type="number"
                          min="1"
                          max={maxLabels - total + entry.copies}
                          step="1"
                          value={entry.copies}
                          onChange={(event) => {
                            const copies = Number(event.target.value);
                            if (
                              !Number.isInteger(copies) ||
                              copies < 1 ||
                              total - entry.copies + copies > maxLabels
                            ) {
                              setError(t("labelsScreen.copiesMustBeAWhole"));
                              return;
                            }
                            setEntries((current) =>
                              current.map((item) =>
                                labelKey(item.record) === key
                                  ? { ...item, copies }
                                  : item,
                              ),
                            );
                            setError(null);
                            announce(t("labelsScreen.copiesUpdated"));
                          }}
                        />
                      </label>
                      <button
                        className="button--secondary"
                        type="button"
                        aria-label={t("labelsScreen.remove", { description })}
                        onClick={() => {
                          setEntries((current) =>
                            current.filter(
                              (item) => labelKey(item.record) !== key,
                            ),
                          );
                          setError(null);
                          announce(t("labelsScreen.recordRemoved"));
                          recordType.current?.focus();
                        }}
                      >
                        {t("labelsScreen.removePlain")}
                      </button>
                    </div>
                    <details className="label-content-details">
                      <summary>{t("labelsScreen.labelContent")}</summary>
                      <div>
                        <strong>{t("labelsScreen.printedNames")}</strong>
                        <LabelIdentity record={entry.record} />
                        {entry.record.commonName && (
                          <span>{entry.record.commonName}</span>
                        )}
                        <strong>
                          {t("labelsScreen.recordDetailsNotPrinted")}
                        </strong>
                        <span>{labelTypeNames[entry.record.kind]}</span>
                        {entry.record.context && (
                          <span>{entry.record.context}</span>
                        )}
                        <span>
                          {t("labelsScreen.recordId", { id: entry.record.id })}
                        </span>
                        {entry.record.metadata.map((line, index) => (
                          <span key={index}>{line}</span>
                        ))}
                      </div>
                    </details>
                  </li>
                );
              })}
            </ul>
          )}

          <p className="label-totals" aria-live="polite">
            {t("labelsScreen.a4", {
              length: entries.length,
              total,
              length2: pages.length,
            })}
          </p>
          {total > 0 && (
            <p className="field-help">
              {t("labelsScreen.emptyCellsOnTheFinal", {
                value: labelsPerPage - (total % labelsPerPage || labelsPerPage),
              })}
            </p>
          )}
          <details className="label-print-guidance">
            <summary>{t("labelsScreen.printSetup")}</summary>
            <p>
              {t("labelsScreen.a4Portrait100ActualSize", {
                widthMm: String(preset.widthMm),
                heightMm: String(preset.heightMm),
              })}
            </p>
            <p>{t("labelsScreen.screenZoomChangesThePreview")}</p>
          </details>
        </section>
        <section
          className="label-preview"
          aria-labelledby="label-preview-heading"
        >
          <h3 id="label-preview-heading">{t("labelsScreen.printPreview")}</h3>
          {total ? (
            <LabelSheet
              pages={pages}
              preview
              preset={preset}
              baseUrl={configuration.baseUrl}
            />
          ) : (
            <EmptyState>
              {t("labelsScreen.yourSheetsWillAppearHere")}
            </EmptyState>
          )}
        </section>
      </div>
      {createPortal(
        <div className="label-print-root" aria-hidden="true">
          {canPrint ? (
            <LabelSheet
              pages={pages}
              preset={preset}
              baseUrl={configuration.baseUrl}
            />
          ) : (
            <p className="label-print-blocked">
              {t("labelsScreen.labelsCannotBePrintedUntil")}
            </p>
          )}
        </div>,
        document.body,
      )}
    </section>
  );
}
