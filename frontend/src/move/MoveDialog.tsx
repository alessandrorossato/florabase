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
import { Field } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { useLookOnly } from "../components/lookOnly";
import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import { OccurrenceDateChoice } from "../events/OccurrenceDateChoice";
import { newIdempotencyKey } from "../field-capture/api";
import { listLocations, type LocationResponse } from "../locations/api";
import type { MoveActionRecord } from "../offline-actions/api";
import { isUndecided } from "../offline-actions/answers";
import { moveTargetKey } from "../offline-actions/moveOrder";
import type { SavedAction } from "../offline-actions/save";
import {
  useMaterialActionSaver,
  useWaitingMoves,
  type WaitingMove,
} from "../offline-actions/useActions";
import { localDay } from "../schedule/calendar";
import type { PartialDate } from "../seed-lots/api";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  createMove,
  moveErrorSpec,
  MOVE_SCOPES,
  previewMove,
  type MovePreview,
  type MoveResult,
  type MoveTarget,
} from "./api";
import { hasDateDraft } from "../seed-lots/dateControls";
import { getT } from "../i18n";
import { moveCatalog } from "../i18n/catalogs/move";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
const t = getT(moveCatalog);
const tOffline = getT(offlineActionsCatalog);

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

/**
 * The server does not know the moves that wait on this device. An item with one will be at its
 * destination by the time this move is sent, so that is the place it moves from.
 */
function fromWaitingPlaces(
  preview: MovePreview,
  waitingMoves: ReadonlyMap<string, WaitingMove>,
): MovePreview {
  const rows = preview.rows.map((row) => {
    const waiting = waitingMoves.get(moveTargetKey(row.kind, row.id));
    if (waiting?.status !== "waiting" || row.status === "conflict") return row;
    return {
      ...row,
      current_location_id: waiting.locationId,
      current_location: waiting.locationLabel,
      status:
        waiting.locationId === preview.target_location_id
          ? ("unchanged" as const)
          : ("move" as const),
    };
  });
  const moveCount = rows.filter((row) => row.status === "move").length;
  return {
    ...preview,
    rows,
    move_count: moveCount,
    unchanged_count: rows.filter((row) => row.status === "unchanged").length,
    can_apply: moveCount > 0 && rows.every((row) => row.status !== "conflict"),
  };
}

function waitingText(saved: SavedAction & { status: "waiting" }): string {
  return t(
    saved.needsDecision
      ? "moveDialog.savedBehindRefusedMove"
      : "moveDialog.savedOnDevice",
  );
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
  const lookOnly = useLookOnly();
  const saveMaterialAction = useMaterialActionSaver();
  const waitingMoves = useWaitingMoves();
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const allLocationsKnown = targets.every(
    (row) => row.locationId !== undefined,
  );
  const canMoveHere = saveMaterialAction !== null && allLocationsKnown;
  // The connection can also go while the app is open: the first preview without an answer tells.
  const [noAnswer, setNoAnswer] = useState(false);
  const fromCopy = canMoveHere && lookOnly;
  const offlineMode = fromCopy || (canMoveHere && noAnswer);
  const [actionKey, setActionKey] = useState(newIdempotencyKey);
  const dateId = useId();
  const reasonId = useId();
  const [occurredOn, setOccurredOn] = useState<PartialDate | null>(todayDate);
  const [reason, setReason] = useState("");
  const [locations, setLocations] = useState<LocationResponse[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [target, setTarget] = useState("");
  const [preview, setPreview] = useState<MovePreview | null>(null);
  const latestWaitingMoves = useRef(waitingMoves);
  useEffect(() => {
    latestWaitingMoves.current = waitingMoves;
  }, [waitingMoves]);
  // The queue may be read, or another move saved, after the preview came. A place taken from a
  // waiting move stays when that move is sent: the item is there now.
  const [previewedMoves, setPreviewedMoves] = useState(waitingMoves);
  if (previewedMoves !== waitingMoves) {
    setPreviewedMoves(waitingMoves);
    if (preview && saveMaterialAction)
      setPreview(fromWaitingPlaces(preview, waitingMoves));
  }
  const [result, setResult] = useState<MoveResult | null>(null);
  const [waitingNotice, setWaitingNotice] = useState<string | null>(null);
  const [unmovedRecords, setUnmovedRecords] = useState<
    readonly MoveActionRecord[]
  >([]);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [errors, setErrors] = useState<FormError[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const cancel =
    onCancel ??
    (() => {
      onDone();
    });
  const form = useRef<HTMLFormElement>(null);
  const draft = JSON.stringify({ target, occurredOn, reason });
  const [baseline] = useState(draft);
  const { dismiss, discardDialog } = useFormDismissal({
    busy: busy === "apply",
    onClose: cancel,
    isDirty: () => draft !== baseline || hasDateDraft(form.current),
  });
  useEffect(() => {
    if (!authorized && !fromCopy) return;
    const abort = new AbortController();
    void listLocations(capability, abort.signal)
      .then(setLocations)
      .catch((failure: unknown) => {
        if (abort.signal.aborted || isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setLoadFailed(true);
      });
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [attempt, authorized, fromCopy, capability, sessionExpired]);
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
  const chosenChoice = choices.find((row) => row.id === target);
  /** What the page and this device know, for a move the server cannot preview. */
  const knownRows = targets.map((row) => ({
    kind: row.kind,
    id: row.id,
    label: row.label ?? NOUN[row.kind],
    current_location_id: row.locationId ?? null,
    current_location:
      row.locationLabel ??
      locations?.find(({ id }) => id === row.locationId)?.display_path ??
      null,
  }));
  useEffect(() => {
    // The button that was pressed is gone; the one that saves takes its place.
    if (noAnswer)
      form.current
        ?.querySelector<HTMLButtonElement>('button[type="submit"]')
        ?.focus();
  }, [noAnswer]);
  const token = activeCsrfToken(auth.state);
  const single = targets.length === 1;
  const showError = (failure: unknown) => {
    if (isExpectedAuthCancellation(failure)) return;
    if (failure instanceof ApiError && failure.status === 401) {
      sessionExpired();
      return;
    }
    const detail =
      failure instanceof ApiError
        ? (
            failure.body as
              | {
                  detail?: {
                    rows?: { label: string; message?: string | null }[];
                    records?: MoveActionRecord[];
                  };
                }
              | undefined
          )?.detail
        : undefined;
    setErrors([
      ...formErrorsFrom(failure, moveErrorSpec),
      ...(detail?.rows ?? []).map((row) => ({
        field: null,
        message: `${row.label}${row.message ? `: ${row.message}` : t("moveDialog.changedSincePreview")}`,
      })),
      ...(detail?.records ?? [])
        .filter(
          (row) => row.status !== "moved" && row.status !== "already_there",
        )
        .map((row) => ({
          field: null,
          message:
            row.status === "location_changed"
              ? row.current_location
                ? tOffline("card.moveChanged", {
                    label: row.label,
                    place: row.current_location,
                  })
                : tOffline("card.moveChangedUnplaced", { label: row.label })
              : tOffline("card.moveNotMoved", {
                  label: row.label,
                  reason: tOffline(
                    row.status === "missing"
                      ? "card.skippedMissing"
                      : "card.skippedInactive",
                  ),
                }),
        })),
    ]);
    setPreview(null);
    setNoAnswer(false);
    setActionKey(newIdempotencyKey());
  };
  /** Shows what is missing; true when nothing is. */
  const check = (form: HTMLFormElement, applying: boolean) => {
    // The preview needs only the Location; the date can still be changed after it.
    const found = collectErrors(form).filter(
      ({ field }) => applying || field === "target_location_id",
    );
    setErrors(found);
    return !found.length;
  };
  const requestPreview = () => {
    setBusy("preview");
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    void previewMove(
      targets.map(({ kind, id }) => ({ kind, id })),
      target,
      token,
      capability,
      abort.signal,
    )
      .then((value) => {
        if (!abort.signal.aborted)
          setPreview(
            saveMaterialAction
              ? fromWaitingPlaces(value, latestWaitingMoves.current)
              : value,
          );
      })
      .catch((failure: unknown) => {
        if (abort.signal.aborted) return;
        if (canMoveHere && isUndecided(failure, false)) {
          setErrors([]);
          setNoAnswer(true);
        } else showError(failure);
      })
      .finally(() => {
        if (!abort.signal.aborted) setBusy(null);
      });
  };
  const actionLabel = (labels: readonly string[]): string =>
    labels.length === 1
      ? labels[0]
      : tOffline("card.moveItems", { count: labels.length });

  const save = (
    rows: readonly (Omit<(typeof knownRows)[number], "current_location"> & {
      current_location?: string | null;
      updated_at?: string | null;
    })[],
    place: { id: string; label: string },
    date: PartialDate,
  ) => {
    if (!saveMaterialAction) return;
    setBusy("apply");
    void saveMaterialAction({
      key: actionKey,
      label: actionLabel(rows.map((row) => row.label)),
      destinationLabel: place.label,
      action: {
        type: "move",
        targets: rows.map((row) => ({
          kind: row.kind,
          id: row.id,
          seen_location_id: row.current_location_id ?? null,
        })),
        to_location_id: place.id,
        occurred_on: date,
        reason: reason.trim() || null,
      },
    })
      .then((saved) => {
        if (saved.status === "waiting") {
          setWaitingNotice(waitingText(saved));
          return;
        }
        const answer = saved.result.move_records;
        const byKey = new Map(
          rows.map((row) => [`${row.kind}:${row.id}`, row]),
        );
        const movedOrSame = answer.filter(
          (row) => row.status === "moved" || row.status === "already_there",
        );
        const skipped = answer.filter(
          (row) => row.status !== "moved" && row.status !== "already_there",
        );
        setUnmovedRecords(skipped);
        if (saved.status === "attention") {
          setWaitingNotice(tOffline("queue.attention"));
        }
        setResult({
          batch_id: saved.result.batch_id ?? saved.result.id,
          moved_count: answer.filter((row) => row.status === "moved").length,
          unchanged_count: answer.filter(
            (row) => row.status === "already_there",
          ).length,
          results: movedOrSame.map((row) => {
            const prev = byKey.get(`${row.kind}:${row.id}`);
            return {
              kind: row.kind,
              id: row.id,
              label: row.label,
              status: row.status === "already_there" ? "unchanged" : "moved",
              from_location:
                prev?.current_location_id && prev.current_location
                  ? {
                      id: prev.current_location_id,
                      display_path: prev.current_location,
                    }
                  : null,
              to_location: {
                id: place.id,
                display_path: place.label,
              },
              updated_at: prev?.updated_at ?? new Date().toISOString(),
            };
          }),
        });
      })
      .catch((failure: unknown) => {
        if (offlineMode && !(failure instanceof ApiError))
          setErrors([{ field: null, message: tOffline("queue.saveFailed") }]);
        else showError(failure);
      })
      .finally(() => {
        setBusy(null);
      });
  };

  const apply = (reviewed: MovePreview, date: PartialDate) => {
    if (saveMaterialAction) {
      save(
        reviewed.rows,
        { id: reviewed.target_location_id, label: reviewed.target_location },
        date,
      );
      return;
    }
    setBusy("apply");
    void createMove(reviewed, date, reason, token, capability)
      .then(setResult)
      .catch(showError)
      .finally(() => {
        setBusy(null);
      });
  };

  if (result || waitingNotice) {
    return (
      <TaskDialog
        title={title}
        className="bulk-move-dialog move-dialog"
        onClose={() => {
          onDone(result ?? undefined);
        }}
      >
        <h2 className="bulk-move-title">{title}</h2>
        <section
          className="bulk-preview"
          aria-label={t("moveDialog.moveResult")}
        >
          {waitingNotice && <p role="status">{waitingNotice}</p>}
          {result && (
            <>
              <p role="status">
                {t("moveDialog.moved", {
                  moved_count: String(result.moved_count),
                })}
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
                {unmovedRecords.map((row) => (
                  <li key={`${row.kind}:${row.id}`}>
                    <strong>{row.label}</strong>
                    <small>{NOUN[row.kind]}</small>
                    <span>
                      {row.status === "location_changed"
                        ? row.current_location
                          ? tOffline("card.moveChanged", {
                              label: row.label,
                              place: row.current_location,
                            })
                          : tOffline("card.moveChangedUnplaced", {
                              label: row.label,
                            })
                        : tOffline("card.moveNotMoved", {
                            label: row.label,
                            reason: tOffline(
                              row.status === "missing"
                                ? "card.skippedMissing"
                                : "card.skippedInactive",
                            ),
                          })}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        <div className="form-actions">
          <button
            className="button--primary"
            type="button"
            onClick={() => {
              onDone(result ?? undefined);
            }}
          >
            {t("moveDialog.done")}
          </button>
        </div>
      </TaskDialog>
    );
  }

  return (
    <>
      <TaskDialog
        title={title}
        className="bulk-move-dialog move-dialog"
        dismissOnBackdrop
        onClose={dismiss}
      >
        <FormLayout
          formRef={form}
          errors={errors}
          pending={busy !== null}
          onSubmit={(event) => {
            event.preventDefault();
            if (
              busy ||
              !check(event.currentTarget, offlineMode || preview !== null)
            )
              return;
            if (offlineMode) {
              if (occurredOn && chosenChoice)
                save(knownRows, chosenChoice, occurredOn);
            } else if (!preview) {
              requestPreview();
            } else if (preview.can_apply && occurredOn) {
              apply(preview, occurredOn);
            }
          }}
          header={
            <>
              {" "}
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
            </>
          }
          cancel={
            <button
              type="button"
              className="button--secondary"
              disabled={busy === "apply"}
              onClick={dismiss}
            >
              {t("moveDialog.cancel")}
            </button>
          }
          submit={
            offlineMode ? (
              <button
                className="button--primary"
                type="submit"
                disabled={!locations || !chosenChoice || Boolean(busy)}
              >
                {busy === "apply"
                  ? t("moveDialog.moving")
                  : t("moveDialog.applyMove", {
                      value: ` (${String(targets.length)})`,
                    })}
              </button>
            ) : (
              <>
                <button
                  type={preview ? "button" : "submit"}
                  className={preview ? "button--secondary" : "button--primary"}
                  disabled={!locations || Boolean(busy)}
                  onClick={(event) => {
                    const { form } = event.currentTarget;
                    if (preview && form && check(form, false)) requestPreview();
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
                  type={preview ? "submit" : "button"}
                  disabled={!preview?.can_apply || Boolean(busy)}
                >
                  {busy === "apply"
                    ? t("moveDialog.moving")
                    : t("moveDialog.applyMove", {
                        value: preview
                          ? ` (${String(preview.move_count)})`
                          : "",
                      })}
                </button>
              </>
            )
          }
        >
          <ReferencePicker
            fieldName="target_location_id"
            label={t("moveDialog.targetLocation")}
            value={target}
            choices={choices}
            disabled={Boolean(busy) || !locations}
            required
            onChange={(value) => {
              setTarget(value);
              setPreview(null);
            }}
          />
          {!locations && !loadFailed && (
            <p role="status">{t("moveDialog.loadingLocations")}</p>
          )}
          {loadFailed && (
            <div role="alert">
              <p>{t("moveDialog.couldNotLoadLocationsRetry")}</p>
              <button
                type="button"
                className="button--secondary"
                onClick={() => {
                  setLoadFailed(false);
                  setAttempt((value) => value + 1);
                }}
              >
                {t("moveDialog.retryLocations")}
              </button>
            </div>
          )}
          {locations && !choices.length && (
            <p role="status">{t("moveDialog.noActiveLocationSupportsEvery")}</p>
          )}
          <OccurrenceDateChoice
            id={dateId}
            value={occurredOn}
            disabled={busy === "apply"}
            initialChoice="today"
            unknownUnavailable={t("moveDialog.aMoveIsAlwaysDated")}
            onChange={setOccurredOn}
          />
          <Field name="reason" id={reasonId} label={t("moveDialog.reason")}>
            {(control) => (
              <input
                {...control}
                type="text"
                maxLength={2000}
                value={reason}
                disabled={busy === "apply"}
                placeholder={t("moveDialog.optionalEGMovedFor")}
                onChange={(event) => {
                  setReason(event.currentTarget.value);
                }}
              />
            )}
          </Field>
          {offlineMode && chosenChoice && (
            <section
              className="bulk-preview"
              aria-label={t("moveDialog.movePreview")}
            >
              <p role="status">{t("moveDialog.offlineCheckWhenSent")}</p>
              <ul>
                {knownRows.map((row) => (
                  <li key={`${row.kind}:${row.id}`}>
                    <strong>{row.label}</strong>
                    <small>{NOUN[row.kind]}</small>
                    <span>
                      {row.current_location ??
                        t("moveDialog.locationNotRecorded")}{" "}
                      → {chosenChoice.label}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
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
                      {row.current_location ??
                        locations?.find(
                          ({ id }) => id === row.current_location_id,
                        )?.display_path ??
                        t("moveDialog.locationNotRecorded")}{" "}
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
        </FormLayout>
      </TaskDialog>
      {discardDialog}
    </>
  );
}
