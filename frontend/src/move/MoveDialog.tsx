/**
 * MOVE-001 shared Move dialog. Contract (also used by MOBILE-005's scan sheet):
 * `targets: Array<{kind, id}>` and `onDone()`. Every move is dated (Today by default, partial
 * dates allowed) and may carry a reason; the dialog previews the selection, applies it
 * atomically and shows the per-record result before `onDone`.
 */
import { useEffect, useId, useRef, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { FieldLabel } from "../components/FieldLabel";
import { TaskDialog } from "../components/TaskDialog";
import { OccurrenceDateChoice } from "../events/OccurrenceDateChoice";
import { listLocations, type LocationResponse } from "../locations/api";
import { localDay } from "../schedule/calendar";
import { hasDateDraft, invalidDateControls } from "../seed-lots/dateControls";
import type { PartialDate } from "../seed-lots/api";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  createMove,
  MOVE_SCOPES,
  previewMove,
  type MovePreview,
  type MoveResult,
  type MoveTarget,
} from "./api";
import { getT } from "../i18n";
import { moveCatalog } from "../i18n/catalogs/move";
const t = getT(moveCatalog);

const NOUN: Record<MoveTarget["kind"], string> = {
  seed_lot: t("moveDialog.seedLot"),
  sowing: t("moveDialog.sowing"),
  plant: t("moveDialog.plant"),
  plant_group: t("moveDialog.plantGroup"),
  harvest_inventory: t("moveDialog.storedMaterial"),
  vegetative_lot: t("moveDialog.cuttingsLot"),
};

function todayDate(): PartialDate {
  const [year, month, day] = localDay().split("-").map(Number);
  return { precision: "day", year, month, day };
}

export function MoveDialog({
  targets,
  onDone,
  onCancel,
  title = t("moveDialog.moveToLocation"),
}: {
  targets: MoveTarget[];
  /** Called after a successful move, once the person closes the result. */
  onDone: (result?: MoveResult) => void;
  /** Closing without moving; defaults to `onDone()` with no result. */
  onCancel?: () => void;
  title?: string;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const errorId = useId();
  const dateId = useId();
  const reasonId = useId();
  const dateForm = useRef<HTMLFormElement>(null);
  const [occurredOn, setOccurredOn] = useState<PartialDate | null>(todayDate);
  const [reason, setReason] = useState("");
  const [locations, setLocations] = useState<LocationResponse[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [target, setTarget] = useState("");
  const [preview, setPreview] = useState<MovePreview | null>(null);
  const [result, setResult] = useState<MoveResult | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState("");
  const [conflicts, setConflicts] = useState<string[]>([]);
  const controller = useRef<AbortController | null>(null);
  const cancel =
    onCancel ??
    (() => {
      onDone();
    });
  useEffect(() => {
    if (!authorized) return;
    const abort = new AbortController();
    void listLocations(capability, abort.signal)
      .then(setLocations)
      .catch((failure: unknown) => {
        if (abort.signal.aborted || isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError(t("moveDialog.couldNotLoadLocationsRetry"));
      });
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [attempt, authorized, capability, sessionExpired]);
  const choices =
    locations
      ?.filter(
        (row) =>
          !row.retired_at &&
          targets.every((ref) =>
            row.usage_scopes.includes(MOVE_SCOPES[ref.kind]),
          ),
      )
      .map((row) => ({ id: row.id, label: row.display_path })) ?? [];
  const token = activeCsrfToken(auth.state);
  const single = targets.length === 1;
  const showError = (failure: unknown) => {
    if (isExpectedAuthCancellation(failure)) return;
    if (failure instanceof ApiError && failure.status === 401) {
      sessionExpired();
      return;
    }
    if (failure instanceof ApiError && failure.status === 403) {
      setError(t("moveDialog.sessionProtectionChangedNoRecords"));
      setConflicts([]);
      setPreview(null);
      return;
    }
    const detail =
      failure instanceof ApiError
        ? (
            failure.body as
              | {
                  detail?: {
                    message?: string;
                    rows?: { label: string; message?: string | null }[];
                  };
                }
              | undefined
          )?.detail
        : undefined;
    setError(detail?.message ?? t("moveDialog.couldNotCompleteTheMove"));
    setConflicts(
      detail?.rows?.map(
        (row) =>
          `${row.label}${row.message ? `: ${row.message}` : t("moveDialog.changedSincePreview")}`,
      ) ?? [],
    );
    setPreview(null);
  };

  if (result) {
    return (
      <TaskDialog
        title={title}
        className="bulk-move-dialog move-dialog"
        onClose={() => {
          onDone(result);
        }}
      >
        <h2 className="bulk-move-title">{title}</h2>
        <section
          className="bulk-preview"
          aria-label={t("moveDialog.moveResult")}
        >
          <p role="status">
            {t("moveDialog.moved", { moved_count: String(result.moved_count) })}
            {result.unchanged_count
              ? t("moveDialog.alreadyThere", {
                  unchanged_count: String(result.unchanged_count),
                })
              : ""}
          </p>
          <ul>
            {result.results.map((row) => (
              <li key={`${row.kind}:${row.id}`}>
                <strong>{row.label}</strong>
                <small>{NOUN[row.kind]}</small>
                <span>
                  {row.from_location?.display_path ??
                    t("moveDialog.locationNotRecorded")}{" "}
                  → {row.to_location.display_path}
                </span>
                <span>
                  {row.status === "moved"
                    ? t("moveDialog.movedPlain")
                    : t("moveDialog.alreadyAtThisLocation")}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <div className="form-actions">
          <button
            className="button--primary"
            type="button"
            onClick={() => {
              onDone(result);
            }}
          >
            {t("moveDialog.done")}
          </button>
        </div>
      </TaskDialog>
    );
  }

  return (
    <TaskDialog
      title={title}
      className="bulk-move-dialog move-dialog"
      dismissOnBackdrop
      onClose={() => {
        if (busy !== "apply") cancel();
      }}
    >
      <h2 className="bulk-move-title">{title}</h2>
      <p>
        {single
          ? t("moveDialog.moveThisAndRecordIt", {
              value: NOUN[targets[0].kind],
            })
          : t("moveDialog.selectedReviewBeforeApplyingEach", {
              length: String(targets.length),
            })}
      </p>
      <ReferencePicker
        label={t("moveDialog.targetLocation")}
        value={target}
        choices={choices}
        disabled={Boolean(busy) || !locations}
        required
        onChange={(value) => {
          setTarget(value);
          setPreview(null);
          setError("");
          setConflicts([]);
        }}
      />
      <form
        ref={dateForm}
        className="bulk-move-date"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <OccurrenceDateChoice
          id={dateId}
          value={occurredOn}
          disabled={busy === "apply"}
          initialChoice="today"
          unknownUnavailable={t("moveDialog.aMoveIsAlwaysDated")}
          onChange={setOccurredOn}
        />
        <div className="field">
          <FieldLabel htmlFor={reasonId}>{t("moveDialog.reason")}</FieldLabel>
          <input
            id={reasonId}
            type="text"
            maxLength={2000}
            value={reason}
            disabled={busy === "apply"}
            placeholder={t("moveDialog.optionalEGMovedFor")}
            onChange={(event) => {
              setReason(event.currentTarget.value);
            }}
          />
        </div>
      </form>
      {!locations && !error && (
        <p role="status">{t("moveDialog.loadingLocations")}</p>
      )}
      {!locations && error && (
        <button
          type="button"
          onClick={() => {
            setError("");
            setAttempt((value) => value + 1);
          }}
        >
          {t("moveDialog.retryLocations")}
        </button>
      )}
      {locations && !choices.length && (
        <p role="status">{t("moveDialog.noActiveLocationSupportsEvery")}</p>
      )}
      {error && (
        <div role="alert" id={errorId} tabIndex={-1}>
          <p>{error}</p>
          {conflicts.length > 0 && (
            <ul>
              {conflicts.map((row, index) => (
                <li key={index}>{row}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {preview && (
        <section
          className="bulk-preview"
          aria-label={t("moveDialog.movePreview")}
        >
          <p role="status">
            {t("moveDialog.willMoveAlreadyThereSelected", {
              move_count: String(preview.move_count),
              unchanged_count: String(preview.unchanged_count),
              selected_count: String(preview.selected_count),
            })}
          </p>
          <p>
            {t.rich("moveDialog.target", {
              target_location: preview.target_location,
              strong: (chunks) => <strong>{chunks}</strong>,
            })}
          </p>
          <ul>
            {preview.rows.map((row) => (
              <li key={`${row.kind}:${row.id}`}>
                <strong>{row.label}</strong>
                <small>{NOUN[row.kind]}</small>
                <span>
                  {row.current_location ?? t("moveDialog.locationNotRecorded")}{" "}
                  → {preview.target_location}
                </span>
                <span>
                  {row.status === "unchanged"
                    ? t("moveDialog.alreadyAtThisLocation")
                    : row.status === "conflict"
                      ? row.message
                      : t("moveDialog.willMove")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="button--secondary"
          disabled={busy === "apply"}
          onClick={cancel}
        >
          {t("moveDialog.cancel")}
        </button>
        <button
          type="button"
          className={preview ? "button--secondary" : "button--primary"}
          disabled={!target || Boolean(busy)}
          aria-describedby={error ? errorId : undefined}
          onClick={() => {
            setBusy("preview");
            setError("");
            setConflicts([]);
            controller.current?.abort();
            const abort = new AbortController();
            controller.current = abort;
            void previewMove(targets, target, token, capability, abort.signal)
              .then((value) => {
                if (!abort.signal.aborted) setPreview(value);
              })
              .catch((failure: unknown) => {
                if (!abort.signal.aborted) showError(failure);
              })
              .finally(() => {
                if (!abort.signal.aborted) setBusy(null);
              });
          }}
        >
          {busy === "preview"
            ? t("moveDialog.previewing")
            : preview
              ? t("moveDialog.refreshPreview")
              : t("moveDialog.previewMove")}
        </button>
        <button
          className="button--primary"
          type="button"
          disabled={!preview?.can_apply || Boolean(busy)}
          onClick={() => {
            if (!preview) return;
            if (dateForm.current) {
              const invalid = invalidDateControls(dateForm.current);
              if (
                invalid.length > 0 ||
                hasDateDraft(dateForm.current) ||
                !occurredOn
              ) {
                setError(t("moveDialog.chooseWhenTheMoveHappened"));
                setConflicts([]);
                invalid[0]?.focus();
                return;
              }
            }
            if (!occurredOn) return;
            setBusy("apply");
            setError("");
            void createMove(preview, occurredOn, reason, token, capability)
              .then(setResult)
              .catch(showError)
              .finally(() => {
                setBusy(null);
              });
          }}
        >
          {busy === "apply"
            ? t("moveDialog.moving")
            : t("moveDialog.applyMove", {
                value: preview ? ` (${String(preview.move_count)})` : "",
              })}
        </button>
      </div>
    </TaskDialog>
  );
}
