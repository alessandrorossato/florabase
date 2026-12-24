import { useId, useRef, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { BottomSheet } from "../components/BottomSheet";
import { FieldLabel } from "../components/FieldLabel";
import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import { usePhoneWidth } from "../components/usePhoneWidth";
import { OccurrenceDateChoice } from "../events/OccurrenceDateChoice";
import "./bulk-phone.css";
import { localDay } from "../schedule/calendar";
import type { PartialDate } from "../seed-lots/api";
import { hasDateDraft, invalidDateControls } from "../seed-lots/dateControls";
import {
  applyBulkCare,
  bulkCareKeptReasonLabels,
  bulkCareKindLabels,
  bulkCareKinds,
  formatBulkCareSummary,
  previewBulkCare,
  undoBulkCare,
  type BulkCareApplyResponse,
  type BulkCareEventKind,
  type BulkCarePreviewRequest,
  type BulkCarePreviewResponse,
  type BulkCareRecordReference,
  type BulkCareUndoResponse,
} from "./careApi";
import { getT } from "../i18n";
import { bulkCatalog } from "../i18n/catalogs/bulk";
const t = getT(bulkCatalog);

export type BulkCareDialogTargets =
  | { mode: "records"; records: BulkCareRecordReference[] }
  | { mode: "location"; locationId: string; locationLabel: string };

function todayPartialDate(): PartialDate {
  const [year, month, day] = localDay().split("-").map(Number);
  return { precision: "day", year, month, day };
}

function extractApiError(failure: unknown): {
  code?: string;
  message: string;
} {
  if (failure instanceof ApiError) {
    const body = failure.body;
    const detail =
      typeof body === "object" && body !== null && "detail" in body
        ? (body as { detail?: { code?: string; message?: string } | string })
            .detail
        : undefined;
    if (typeof detail === "string" && detail.trim()) {
      return { message: detail };
    }
    if (detail && typeof detail === "object" && detail.message) {
      return { code: detail.code, message: detail.message };
    }
    return {
      message: t("bulkCare.requestFailed", { status: String(failure.status) }),
    };
  }
  return { message: t("bulkCare.couldNotReachFlorabaseTry") };
}

export function BulkCareDialog({
  targets,
  onClose,
  onSuccess,
}: {
  targets: BulkCareDialogTargets;
  onClose: () => void;
  onSuccess: (result: BulkCareApplyResponse) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const token = activeCsrfToken(auth.state);
  const kindId = useId();
  const dateId = useId();
  const notesId = useId();
  const sublocationsId = useId();
  const errorId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const controller = useRef<AbortController | null>(null);

  const [kind, setKind] = useState<BulkCareEventKind>("watering");
  const [occurredOn, setOccurredOn] = useState<PartialDate | null>(() =>
    todayPartialDate(),
  );
  const [notes, setNotes] = useState("");
  const [includeSublocations, setIncludeSublocations] = useState(true);
  const [preview, setPreview] = useState<BulkCarePreviewResponse | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const draft = JSON.stringify({
    kind,
    occurredOn,
    notes,
    includeSublocations,
  });
  const [baseline] = useState(draft);
  const { dismiss, discardDialog } = useFormDismissal({
    busy: busy === "apply",
    onClose,
    isDirty: () => draft !== baseline || hasDateDraft(formRef.current),
  });

  const title =
    targets.mode === "location"
      ? t("bulkCare.logCareIn", { locationLabel: targets.locationLabel })
      : t("bulkCare.logCareFor", {
          t: t("bulkCare.selectedRecords", { count: targets.records.length }),
        });

  function buildRequest(): BulkCarePreviewRequest {
    return {
      targets:
        targets.mode === "location"
          ? {
              location_id: targets.locationId,
              include_sublocations: includeSublocations,
            }
          : { records: targets.records },
      kind,
      occurred_on: occurredOn,
      notes: notes.trim() ? notes : null,
    };
  }

  function handleFailure(failure: unknown) {
    if (isExpectedAuthCancellation(failure)) return;
    if (failure instanceof ApiError && failure.status === 401) {
      sessionExpired();
      return;
    }
    const parsed = extractApiError(failure);
    setStale(parsed.code === "stale_preview");
    setError(parsed.message);
  }

  async function runPreview() {
    if (!authorized || !token) return;
    if (formRef.current) {
      const invalid = invalidDateControls(formRef.current);
      if (invalid.length > 0 || hasDateDraft(formRef.current)) {
        setError(t("bulkCare.finishOrClearTheDate"));
        invalid[0]?.focus();
        return;
      }
    }
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy("preview");
    setError("");
    setStale(false);
    try {
      const next = await previewBulkCare(
        buildRequest(),
        token,
        capability,
        abort.signal,
      );
      if (!abort.signal.aborted) {
        setPreview(next);
      }
    } catch (failure: unknown) {
      if (!abort.signal.aborted) {
        setPreview(null);
        handleFailure(failure);
      }
    } finally {
      if (!abort.signal.aborted) setBusy(null);
    }
  }

  async function runApply() {
    if (!authorized || !token || !preview?.can_apply) return;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy("apply");
    setError("");
    setStale(false);
    try {
      const result = await applyBulkCare(
        {
          ...buildRequest(),
          target_signature: preview.target_signature,
        },
        token,
        capability,
        abort.signal,
      );
      if (!abort.signal.aborted) {
        onSuccess(result);
      }
    } catch (failure: unknown) {
      if (!abort.signal.aborted) {
        handleFailure(failure);
      }
    } finally {
      if (!abort.signal.aborted) setBusy(null);
    }
  }

  const skippedRows = preview?.rows.filter((row) => row.status === "skipped");
  const phone = usePhoneWidth();
  const formId = useId();

  const actions = (
    <div className="form-actions">
      <button
        type="button"
        className="button--secondary"
        disabled={busy !== null}
        onClick={dismiss}
      >
        {t("bulkCare.cancel")}
      </button>
      {!preview ? (
        <button
          type="submit"
          form={phone ? formId : undefined}
          disabled={busy !== null || !token}
        >
          {busy === "preview"
            ? t("bulkCare.checkingTargets")
            : t("bulkCare.previewCareLog")}
        </button>
      ) : (
        <>
          <button
            type="button"
            className="button--secondary"
            disabled={busy !== null}
            onClick={() => {
              setPreview(null);
              setError("");
              setStale(false);
            }}
          >
            {t("bulkCare.editDetails")}
          </button>
          <button
            type="submit"
            form={phone ? formId : undefined}
            disabled={busy !== null || !preview.can_apply || stale || !token}
          >
            {busy === "apply"
              ? t("bulkCare.logging")
              : t("bulkCare.logFor", {
                  log_count: String(preview.log_count),
                })}
          </button>
        </>
      )}
    </div>
  );

  const formBody = (
    <form
      id={formId}
      className="bulk-move-form"
      style={{ display: "grid", gap: "0.75rem" }}
      ref={formRef}
      onSubmit={(event) => {
        event.preventDefault();
        if (preview?.can_apply && !stale) void runApply();
        else void runPreview();
      }}
    >
      <div className="field">
        {phone ? (
          <fieldset className="bulk-care-fieldset">
            <legend id={kindId}>{t("bulkCare.careType")}</legend>
            <div
              className="bulk-care-chips"
              role="group"
              aria-labelledby={kindId}
            >
              {bulkCareKinds.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="bulk-care-chip"
                  aria-pressed={kind === item.id}
                  disabled={busy !== null}
                  onClick={() => {
                    setKind(item.id);
                    setPreview(null);
                    setError("");
                    setStale(false);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="field-help">{t("bulkCare.otherEventsHint")}</p>
          </fieldset>
        ) : (
          <>
            <FieldLabel required htmlFor={kindId}>
              {t("bulkCare.careType")}
            </FieldLabel>
            <select
              id={kindId}
              value={kind}
              disabled={busy !== null}
              onChange={(event) => {
                setKind(event.currentTarget.value as BulkCareEventKind);
                setPreview(null);
                setError("");
                setStale(false);
              }}
            >
              {bulkCareKinds.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </>
        )}
      </div>

      {targets.mode === "location" && (
        <label htmlFor={sublocationsId} className="checkbox-label">
          <input
            id={sublocationsId}
            type="checkbox"
            checked={includeSublocations}
            disabled={busy !== null}
            onChange={(event) => {
              setIncludeSublocations(event.currentTarget.checked);
              setPreview(null);
              setError("");
              setStale(false);
            }}
          />
          {t("bulkCare.includeSubLocations")}
        </label>
      )}

      <OccurrenceDateChoice
        id={dateId}
        value={occurredOn}
        disabled={busy !== null}
        initialChoice="today"
        onChange={(next) => {
          setOccurredOn(next);
          setPreview(null);
          setError("");
        }}
      />

      <div className="field">
        <FieldLabel htmlFor={notesId}>{t("bulkCare.notes")}</FieldLabel>
        <textarea
          id={notesId}
          rows={2}
          maxLength={20_000}
          disabled={busy !== null}
          value={notes}
          placeholder={t("bulkCare.optionalProductDoseOrCare")}
          onChange={(event) => {
            setNotes(event.currentTarget.value);
            setPreview(null);
            setError("");
          }}
        />
      </div>

      {error && (
        <div id={errorId} className="notice notice--error" role="alert">
          <p>{error}</p>
          {stale && (
            <button
              type="button"
              className="button--secondary"
              disabled={busy !== null}
              onClick={() => void runPreview()}
            >
              {t("bulkCare.refreshPreview")}
            </button>
          )}
        </div>
      )}

      {preview && (
        <section
          className="bulk-preview"
          aria-label={t("bulkCare.careLogPreview")}
          aria-live="polite"
        >
          {preview.can_apply ? (
            <p>
              <strong>{formatBulkCareSummary(preview)}</strong>
            </p>
          ) : (
            <div className="notice notice--error" role="alert">
              {t("bulkCare.nothingToLogThereAre")}
            </div>
          )}
          {skippedRows && skippedRows.length > 0 && (
            <details>
              <summary>
                {t("bulkCare.skippedRecords2", { count: skippedRows.length })}
              </summary>
              <ul>
                {skippedRows.map((row) => (
                  <li key={`${row.kind}-${row.id}`}>
                    {row.label} — {row.reason ?? t("bulkCare.skipped")}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {!phone && actions}
    </form>
  );

  if (phone) {
    return (
      <>
        <BottomSheet
          title={title}
          onClose={dismiss}
          dismissOnBackdrop
          className="bulk-move-dialog bulk-care-sheet"
          footer={actions}
        >
          {formBody}
        </BottomSheet>
        {discardDialog}
      </>
    );
  }

  return (
    <>
      <TaskDialog
        title={title}
        onClose={dismiss}
        dismissOnBackdrop
        className="bulk-move-dialog"
      >
        <h2 className="bulk-move-title">{title}</h2>
        {formBody}
      </TaskDialog>
      {discardDialog}
    </>
  );
}

export function BulkCareSuccessNotice({
  result,
  onDismiss,
  onUndone,
}: {
  result: BulkCareApplyResponse;
  onDismiss: () => void;
  onUndone?: (undoResult: BulkCareUndoResponse) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const token = activeCsrfToken(auth.state);
  const [undoBusy, setUndoBusy] = useState(false);
  const [undoResult, setUndoResult] = useState<BulkCareUndoResponse | null>(
    null,
  );
  const [undoError, setUndoError] = useState("");

  async function handleUndo() {
    if (!authorized || !token || undoBusy || undoResult) return;
    setUndoBusy(true);
    setUndoError("");
    try {
      const response = await undoBulkCare(result.batch_id, token, capability);
      setUndoResult(response);
      onUndone?.(response);
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      setUndoError(extractApiError(failure).message);
    } finally {
      setUndoBusy(false);
    }
  }

  return (
    <div className="notice notice--success bulk-care-toast" role="status">
      {!undoResult ? (
        <>
          <p>
            {t("bulkCare.loggedFor", {
              value: bulkCareKindLabels[result.kind],
              plural: t("bulkCare.records", { count: result.logged_count }),
            })}
            {result.skipped_count > 0
              ? t("bulkCare.skippedCountSkipped", {
                  skipped_count: String(result.skipped_count),
                })
              : ""}
            .
          </p>
          <div className="form-actions">
            <button
              type="button"
              className="button--secondary"
              disabled={undoBusy || !token}
              onClick={() => void handleUndo()}
            >
              {undoBusy ? t("bulkCare.undoing") : t("bulkCare.undo")}
            </button>
            <button
              type="button"
              className="button--quiet"
              disabled={undoBusy}
              onClick={onDismiss}
            >
              {t("bulkCare.dismiss")}
            </button>
          </div>
          {undoError && <p role="alert">{undoError}</p>}
        </>
      ) : (
        <>
          <p>
            {t("bulkCare.undoneRemoved", {
              plural: t("bulkCare.entries", {
                count: undoResult.deleted_count,
              }),
            })}
            {undoResult.kept_count > 0
              ? t("bulkCare.kept", {
                  plural: t("bulkCare.entries", {
                    count: undoResult.kept_count,
                  }),
                })
              : ""}
            .
          </p>
          {undoResult.kept.length > 0 && (
            <ul>
              {undoResult.kept.map((item) => (
                <li key={item.id}>
                  {item.label} — {bulkCareKeptReasonLabels[item.reason]}
                </li>
              ))}
            </ul>
          )}
          <div className="form-actions">
            <button type="button" className="button--quiet" onClick={onDismiss}>
              {t("bulkCare.dismiss")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
