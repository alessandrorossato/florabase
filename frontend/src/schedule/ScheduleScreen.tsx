import { Icon } from "../components/Icon";
import { isLeavingPage } from "../shell/shownPage";
import { LoadingRegion, TimelineSkeleton } from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { FieldLabel } from "../components/FieldLabel";
import { ScheduleTargetLabel } from "./ScheduleTargetLabel";
import { useCallback, useEffect, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ActionLink } from "../components/Action";
import { FormActions } from "../components/ReferenceUI";
import { PageFrame } from "../components/PageFrame";
import { ActivityChoices } from "../events/ActivityFilters";
import { selectionLabel } from "../events/filterSelection";
import { ActivityTools } from "../events/ActivityTools";
import {
  activityEyebrow,
  activityPageTitles,
} from "../events/activityPageMeta";
import "../events/activity.css";
import { ScheduleNavigation } from "./ScheduleNavigation";
import { ScheduleCalendar } from "./ScheduleCalendar";
import { ScheduleActivityRow } from "./ScheduleActivityRow";
import { TaskDialog } from "../components/TaskDialog";
import {
  getActivity,
  getTarget,
  listSchedule,
  listCalendar,
  transitionActivity,
  writeActivity,
  type Activity,
  type ScheduleEvent,
  type SchedulePage,
  type Target,
} from "./api";
import { useLookOnly } from "../components/lookOnly";
import { newIdempotencyKey } from "../field-capture/api";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import { useActionSaver } from "../offline-actions/useActions";
import { canQueueEvent, completeActivity } from "./completeActivity";
import { ScheduleTargetPicker } from "./ScheduleTargetPicker";
import {
  activityLabels,
  defaultState,
  localDay,
  readScheduleState,
  scheduleHash,
  targetHref,
  targetLabels,
  statusLabels,
  windowLabels,
  type ActivityKind,
  type ScheduleState,
  type TargetKind,
} from "./state";
import "./schedule.css";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
import { formatDateTime } from "../i18n/format";
const t = getT(scheduleCatalog);
const tOffline = getT(offlineActionsCatalog);

interface Dialog {
  action: "create" | "edit" | "complete" | "cancel" | "inspect";
  item: Activity | null;
  target: Target | null;
  due?: string;
  /** One for each opened dialog, so that a completion is recorded once. */
  key?: string;
}
const eventKinds: Partial<Record<ActivityKind, ScheduleEvent["kind"][]>> = {
  repot: ["repotting"],
  move: ["movement"],
  inspect: ["observation"],
  follow_up: ["observation", "other"],
};
function message(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409)
      return t("scheduleScreen.thisActivityChangedOrIts");
    const body = error.body as { detail?: { message?: string } } | undefined;
    if (body?.detail?.message) return body.detail.message;
  }
  return t("scheduleScreen.florabaseCouldNotSaveThis");
}

export function ActivityDialog({
  dialog,
  busy,
  error,
  onClose,
  onSave,
  onTransition,
  onReload,
}: {
  dialog: Dialog;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (payload: Parameters<typeof writeActivity>[1]) => void;
  onTransition: (event: ScheduleEvent | null) => void;
  onReload: () => void;
}) {
  const item = dialog.item;
  const lookOnly = useLookOnly();
  const [title, setTitle] = useState(item?.title ?? "");
  const [kind, setKind] = useState<ActivityKind>(
    item?.activity_kind ??
      (dialog.target?.kind === "vegetative_lot" ||
      dialog.target?.kind === "propagation_attempt"
        ? "check_rooting"
        : "inspect"),
  );
  const [due, setDue] = useState(item?.due_on ?? dialog.due ?? localDay());
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [targetKind, setTargetKind] = useState<TargetKind | "">(
    (item?.target ?? dialog.target)?.kind ?? "",
  );
  const [targetId, setTargetId] = useState(
    (item?.target ?? dialog.target)?.id ?? "",
  );
  // Completing active plant work adds a Journal entry unless the operator opts out.
  // Targets without a compatible event kind keep the complete-only flow.
  const possible =
    item &&
    (item.target?.kind === "plant" || item.target?.kind === "plant_group") &&
    item.target.lifecycle === "active"
      ? eventKinds[item.activity_kind]?.filter(
          (kind) => !lookOnly || kind !== "movement",
        )
      : undefined;
  const [recordEvent, setRecordEvent] = useState(
    dialog.action === "complete" && Boolean(possible?.length),
  );
  const [eventKind, setEventKind] = useState<ScheduleEvent["kind"]>(
    possible?.[0] ?? "observation",
  );
  const [actual, setActual] = useState(localDay());
  const [eventNotes, setEventNotes] = useState("");
  const [destination, setDestination] = useState("");
  const values = JSON.stringify([
    title,
    kind,
    due,
    notes,
    targetKind,
    targetId,
    recordEvent,
    eventKind,
    actual,
    eventNotes,
    destination,
  ]);
  const [initialValues] = useState(values);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  function dismiss() {
    if (busy) return;
    if (values === initialValues) onClose();
    else setConfirmDiscard(true);
  }
  const heading =
    dialog.action === "create"
      ? t("scheduleScreen.scheduleActivity")
      : dialog.action === "edit"
        ? t("scheduleScreen.editRescheduleActivity")
        : dialog.action === "complete"
          ? t("scheduleScreen.completeActivity")
          : dialog.action === "cancel"
            ? t("scheduleScreen.cancelActivity")
            : t("scheduleScreen.scheduledActivity");
  return (
    <>
      <TaskDialog
        title={heading}
        className="schedule-activity-dialog"
        dismissOnBackdrop
        onClose={dismiss}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            if (dialog.action === "create" || dialog.action === "edit") {
              if (targetKind && !targetId) return;
              onSave({
                activity_kind: kind,
                title,
                due_on: due,
                notes: notes.trim() || null,
                target: targetKind ? { kind: targetKind, id: targetId } : null,
                ...(item ? { expected_version: item.version } : {}),
              });
            } else
              onTransition(
                recordEvent
                  ? {
                      kind: eventKind,
                      occurred_on: actual,
                      notes: eventNotes.trim() || null,
                      destination_location_id:
                        eventKind === "movement" ? destination : null,
                    }
                  : null,
              );
          }}
        >
          <header className="schedule-dialog-header">
            <h3>{heading}</h3>
          </header>
          <div className="schedule-dialog-content">
            {error && (
              <div role="alert">
                <p>{error}</p>
                {item && (
                  <button type="button" disabled={busy} onClick={onReload}>
                    {t("scheduleScreen.reloadCurrentActivity")}
                  </button>
                )}
              </div>
            )}
            {dialog.action === "create" || dialog.action === "edit" ? (
              <fieldset disabled={busy} className="schedule-edit-fields">
                <label className="field schedule-field-full">
                  <FieldLabel as="span" required>
                    {t("scheduleScreen.title")}
                  </FieldLabel>
                  <input
                    required
                    maxLength={255}
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                    }}
                  />
                </label>
                <label className="field">
                  <FieldLabel as="span" required>
                    {t("scheduleScreen.activityKind")}
                  </FieldLabel>
                  <select
                    aria-required="true"
                    value={kind}
                    onChange={(e) => {
                      setKind(e.target.value as ActivityKind);
                    }}
                  >
                    {Object.entries(activityLabels).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <FieldLabel as="span" required>
                    {t("scheduleScreen.dueDate")}
                  </FieldLabel>
                  <input
                    required
                    type="date"
                    value={due}
                    onChange={(e) => {
                      setDue(e.target.value);
                    }}
                  />
                </label>
                <p className="schedule-guidance schedule-field-full">
                  {t("scheduleScreen.dateOnlyOverdueWorkStays")}
                </p>
                <label className="field schedule-field-full">
                  {t("scheduleScreen.targetType")}
                  <select
                    value={targetKind}
                    onChange={(e) => {
                      setTargetKind(e.target.value as TargetKind | "");
                      setTargetId("");
                    }}
                  >
                    <option value="">
                      {t("scheduleScreen.wholeCollectionNoSpecificRecord")}
                    </option>
                    {Object.entries(targetLabels).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {targetKind && (
                  <ScheduleTargetPicker
                    key={targetKind}
                    kind={targetKind}
                    value={targetId}
                    selected={
                      (item?.target ?? dialog.target)?.kind === targetKind
                        ? (item?.target ?? dialog.target)
                        : null
                    }
                    onChange={setTargetId}
                  />
                )}
                <label className="field schedule-field-full">
                  {t("scheduleScreen.planningNotes")}
                  <textarea
                    maxLength={20000}
                    value={notes}
                    onChange={(e) => {
                      setNotes(e.target.value);
                    }}
                  />
                </label>
              </fieldset>
            ) : (
              <>
                <p>
                  <strong>{item?.title}</strong> {t("scheduleScreen.due")}{" "}
                  {item?.due_on}
                </p>
                {item?.target && (
                  <p>
                    {targetLabels[item.target.kind]}:{" "}
                    <a href={targetHref(item.target)}>
                      <ScheduleTargetLabel target={item.target} />
                    </a>
                    {item.target.lifecycle && item.target.lifecycle !== "active"
                      ? ` (${item.target.lifecycle})`
                      : ""}
                  </p>
                )}
                {dialog.action === "inspect" ? (
                  <>
                    <p>
                      {t("scheduleScreen.status")} {item?.status}
                    </p>
                    {item?.notes && (
                      <p className="schedule-notes">{item.notes}</p>
                    )}
                    {item?.completed_at && (
                      <p>
                        {t("scheduleScreen.completed", {
                          localeString: formatDateTime(
                            new Date(item.completed_at),
                            undefined,
                            "device",
                          ),
                        })}
                      </p>
                    )}
                    {item?.cancelled_at && (
                      <p>
                        {t("scheduleScreen.cancelled", {
                          localeString: formatDateTime(
                            new Date(item.cancelled_at),
                            undefined,
                            "device",
                          ),
                        })}
                      </p>
                    )}
                    {item?.linked_event_id && item.target && (
                      <a href={`${targetHref(item.target)}?tab=events`}>
                        {t("scheduleScreen.viewLinkedJournalEntry")}
                      </a>
                    )}
                    {item?.status === "completed" && !item.linked_event_id && (
                      <p>{t("scheduleScreen.completedWithoutAJournalEntry")}</p>
                    )}
                  </>
                ) : dialog.action === "cancel" ? (
                  <p>{t("scheduleScreen.cancelThisPlannedActivity")}</p>
                ) : (
                  <fieldset disabled={busy}>
                    {possible?.length ? (
                      <>
                        <p>
                          {t("scheduleScreen.completionAddsToJournalByDefault")}
                        </p>
                        <label>
                          <input
                            type="radio"
                            name="completion"
                            checked={recordEvent}
                            onChange={() => {
                              setRecordEvent(true);
                            }}
                          />{" "}
                          {t("scheduleScreen.markDoneAndAddToJournal")}
                        </label>
                        <label>
                          <input
                            type="radio"
                            name="completion"
                            checked={!recordEvent}
                            onChange={() => {
                              setRecordEvent(false);
                            }}
                          />{" "}
                          {t("scheduleScreen.markDoneOnly")}
                        </label>
                      </>
                    ) : (
                      // One outcome only: no lone radio; the submit button says "Mark done only".
                      <p>{t("scheduleScreen.thisTargetOrActivityUses")}</p>
                    )}
                    {recordEvent && (
                      <>
                        <label className="field">
                          {t("scheduleScreen.journalEntryKind")}
                          <select
                            value={eventKind}
                            onChange={(e) => {
                              setEventKind(
                                e.target.value as ScheduleEvent["kind"],
                              );
                            }}
                          >
                            {possible?.map((k) => (
                              <option key={k} value={k}>
                                {k}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="field">
                          <FieldLabel as="span" required>
                            {t("scheduleScreen.actualOccurrenceDate")}
                          </FieldLabel>
                          <input
                            required
                            type="date"
                            value={actual}
                            onChange={(e) => {
                              setActual(e.target.value);
                            }}
                          />
                        </label>
                        <p className="muted">
                          {t("scheduleScreen.confirmTheActualDayIndependently")}
                        </p>
                        {eventKind === "movement" && (
                          <ScheduleTargetPicker
                            kind="location"
                            value={destination}
                            selected={null}
                            onChange={setDestination}
                          />
                        )}
                        <label className="field">
                          {t("scheduleScreen.journalEntryNotes")}
                          <textarea
                            value={eventNotes}
                            maxLength={20000}
                            onChange={(e) => {
                              setEventNotes(e.target.value);
                            }}
                          />
                        </label>
                        {eventKind === "movement" && (
                          <p>
                            {t(
                              "scheduleScreen.recordingThisMovementAlsoUpdates",
                            )}
                          </p>
                        )}
                      </>
                    )}
                  </fieldset>
                )}
              </>
            )}
          </div>
          <FormActions>
            <button
              type="button"
              className="button--secondary"
              disabled={busy}
              onClick={dismiss}
            >
              {dialog.action === "inspect"
                ? t("scheduleScreen.close")
                : t("scheduleScreen.cancel")}
            </button>
            {dialog.action !== "inspect" && (
              <button
                type="submit"
                disabled={
                  busy ||
                  ((dialog.action === "create" || dialog.action === "edit") &&
                    Boolean(targetKind) &&
                    !targetId) ||
                  (recordEvent && eventKind === "movement" && !destination)
                }
              >
                {busy
                  ? t("scheduleScreen.saving")
                  : dialog.action === "create" || dialog.action === "edit"
                    ? t("scheduleScreen.saveActivity")
                    : dialog.action === "cancel"
                      ? t("scheduleScreen.confirmCancellation")
                      : recordEvent
                        ? t("scheduleScreen.markDoneAndAddToJournal")
                        : t("scheduleScreen.markDoneOnly")}
              </button>
            )}
          </FormActions>
        </form>
      </TaskDialog>
      {confirmDiscard && (
        <TaskDialog
          title={t("scheduleScreen.discardUnsavedActivityChanges")}
          className="schedule-discard-dialog"
          dismissOnBackdrop
          onClose={() => {
            setConfirmDiscard(false);
          }}
        >
          <h3>{t("scheduleScreen.discardUnsavedActivityChanges")}</h3>
          <p>{t("scheduleScreen.yourEntriesWillBeLost")}</p>
          <FormActions>
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setConfirmDiscard(false);
              }}
            >
              {t("scheduleScreen.continueEditing")}
            </button>
            <button type="button" className="button--danger" onClick={onClose}>
              {t("scheduleScreen.discardChanges")}
            </button>
          </FormActions>
        </TaskDialog>
      )}
    </>
  );
}

/** An empty filtered page alone cannot prove that its filters removed existing work. */
function EmptyScheduleList({
  state,
  onExpire,
}: {
  state: ScheduleState;
  onExpire: () => void;
}) {
  const auth = useAuth();
  const { capability } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const filterHash = scheduleHash(state);
  const narrowed = Boolean(
    state.window !== "all" ||
    state.activity_kind.length ||
    state.target_kind.length ||
    state.target_id ||
    state.q,
  );
  const [baseline, setBaseline] = useState<{
    hash: string;
    total: number;
  } | null>(null);
  useEffect(() => {
    if (!narrowed || !authorized) return;
    const c = new AbortController();
    const status = readScheduleState(filterHash).status;
    void listSchedule({ ...defaultState, status }, 0, 1, capability, c.signal)
      .then((page) => {
        if (!c.signal.aborted)
          setBaseline({ hash: filterHash, total: page.total });
      })
      .catch((error: unknown) => {
        if (c.signal.aborted || isExpectedAuthCancellation(error)) return;
        if (error instanceof ApiError && error.status === 401) onExpire();
      });
    return () => {
      c.abort();
    };
  }, [filterHash, narrowed, onExpire, authorized, capability]);
  const total = baseline?.hash === filterHash ? baseline.total : null;
  const filtered = narrowed && total !== 0;
  return (
    <div className="schedule-list-empty" role="status">
      <p>
        {filtered
          ? t("scheduleScreen.noActivitiesMatchTheseFilters")
          : state.status.length === 1
            ? state.status[0] === "planned"
              ? t("scheduleScreen.noPlannedActivitiesYet")
              : t("scheduleScreen.noActivities", { value: state.status[0] })
            : t("scheduleScreen.noScheduledActivitiesYet")}
      </p>
    </div>
  );
}

function savedNotice(saved: Activity): string {
  return t("scheduleScreen.activitySavedNotice", {
    status: saved.status,
    linked: saved.linked_event_id ? "yes" : "no",
  });
}

export function ScheduleScreen() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const lookOnly = useLookOnly();
  const saveAction = useActionSaver();
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [state, setState] = useState(readScheduleState);
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    page: SchedulePage | null;
    failures: number;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [day, setDay] = useState(localDay);
  const csrf = activeCsrfToken(auth.state);
  const owner =
    auth.state.status === "authenticated" && auth.state.session.owner;
  const expire = useCallback(() => {
    sessionExpired();
  }, [sessionExpired]);
  const queryHash = scheduleHash({
    ...state,
    date: state.view === "calendar" ? "" : state.date,
  });
  // A re-read of the same question (after a save, or Retry) keeps the answer on screen; other
  // filters, another page and another local day are other questions.
  const key = JSON.stringify([queryHash, offset, day]);
  const current = result?.key === key ? result : null;
  const page = current?.page;
  const failures = current?.failures ?? 0;
  const loadError = failures > 0 && !page;
  const projectionDay = page?.today ?? day;
  useEffect(() => {
    const timer = window.setInterval(() => {
      setDay(localDay());
    }, 30000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (!authorized) return;
    const c = new AbortController();
    const queryState = readScheduleState(queryHash);
    void (
      queryState.view === "calendar"
        ? listCalendar(queryState, capability, c.signal)
        : listSchedule(
            queryState,
            offset,
            50,
            capability,
            c.signal,
            queryState.date || undefined,
          )
    )
      .then((value) => {
        if (c.signal.aborted) return;
        if (queryState.view === "list" && offset > 0 && !value.items.length)
          setOffset(0);
        else setResult({ key, page: value, failures: 0 });
      })
      .catch((e: unknown) => {
        if (c.signal.aborted || isExpectedAuthCancellation(e)) return;
        if (e instanceof ApiError && e.status === 401) expire();
        else
          setResult((previous) => {
            const same = previous?.key === key ? previous : null;
            return {
              key,
              page: same?.page ?? null,
              failures: (same?.failures ?? 0) + 1,
            };
          });
      });
    return () => {
      c.abort();
    };
  }, [queryHash, offset, key, attempt, expire, authorized, capability]);
  const route = useCallback(() => {
    setState((previous) => {
      const next = readScheduleState();
      return scheduleHash(previous) === scheduleHash(next) ? previous : next;
    });
    setOffset(0);
    const [path, query = ""] = window.location.hash.split("?", 2);
    const p = new URLSearchParams(query);
    const id = path.split("/")[2];
    setError("");
    setDialog(null);
    const c = new AbortController();
    if (!authorized) {
      return () => {
        c.abort();
      };
    }
    if (id) {
      void getActivity(id, capability, c.signal)
        .then((item) => {
          if (!c.signal.aborted)
            setDialog({ action: "inspect", item, target: item.target });
        })
        .catch((e: unknown) => {
          if (c.signal.aborted || isExpectedAuthCancellation(e)) return;
          if (e instanceof ApiError && e.status === 401) expire();
          else setNotice(t("scheduleScreen.couldNotLoadThisScheduled"));
        });
    } else if (p.get("action") === "create") {
      const parsed = readScheduleState();
      if (parsed.target_kind.length === 1 && parsed.target_id)
        void getTarget(
          parsed.target_kind[0],
          parsed.target_id,
          capability,
          c.signal,
        )
          .then((target) => {
            if (!c.signal.aborted)
              setDialog({ action: "create", item: null, target });
          })
          .catch((e: unknown) => {
            if (c.signal.aborted || isExpectedAuthCancellation(e)) return;
            if (e instanceof ApiError && e.status === 401) expire();
            else setNotice(t("scheduleScreen.theSelectedTargetCouldNot"));
          });
      else setDialog({ action: "create", item: null, target: null });
    }
    return () => {
      c.abort();
    };
  }, [authorized, capability, expire]);
  useEffect(() => {
    let disposed = false;
    let clean: (() => void) | undefined;
    queueMicrotask(() => {
      if (!disposed) clean = route();
    });
    const sync = () => {
      if (isLeavingPage()) return;
      clean?.();
      clean = route();
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      disposed = true;
      clean?.();
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [route]);
  function update(next: ScheduleState, typing = false) {
    if (typing) window.history.replaceState(null, "", scheduleHash(next));
    else window.history.pushState(null, "", scheduleHash(next));
    setState(next);
    setOffset(0);
  }
  function close() {
    setDialog(null);
    setError("");
    window.history.replaceState(null, "", scheduleHash(state));
  }
  async function save(work: () => Promise<string>) {
    setBusy(true);
    setError("");
    try {
      setNotice(await work());
      close();
      setOffset(0);
      setAttempt((a) => a + 1);
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else setError(lookOnly ? tOffline("queue.saveFailed") : message(e));
    } finally {
      setBusy(false);
    }
  }
  function open(action: Dialog["action"], item: Activity | null = null) {
    setError("");
    setDialog({
      action,
      item,
      target: item?.target ?? null,
      key: newIdempotencyKey(),
    });
  }
  async function reload() {
    if (!dialog?.item) return;
    setBusy(true);
    try {
      const item = await getActivity(dialog.item.id, capability);
      setDialog({
        ...dialog,
        item,
        target: item.target,
        action: item.status === "planned" ? dialog.action : "inspect",
      });
      setError("");
      setAttempt((a) => a + 1);
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else setError(t("scheduleScreen.couldNotReloadTheCurrent"));
    } finally {
      setBusy(false);
    }
  }
  const groups = [
    t("scheduleScreen.overdue"),
    t("scheduleScreen.today"),
    t("scheduleScreen.next7Days"),
    t("scheduleScreen.later"),
    t("scheduleScreen.completedPlain"),
    t("scheduleScreen.cancelledPlain"),
  ];
  // One toggle naming the view it opens, like the directories' List/Gallery toggle.
  const nextView = state.view === "list" ? "calendar" : "list";
  const viewSwitcher = (
    <ActionLink
      className="button-link button--secondary schedule-view-switch"
      icon={nextView === "list" ? "list" : "calendar"}
      href={scheduleHash({ ...state, view: nextView })}
      onClick={(event) => {
        if (
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          event.preventDefault();
          update({ ...state, view: nextView });
        }
      }}
    >
      {nextView === "list"
        ? t("scheduleScreen.agenda")
        : t("scheduleScreen.calendar")}
    </ActionLink>
  );
  function group(item: Activity): string {
    if (item.status !== "planned")
      return item.status === "completed"
        ? t("scheduleScreen.completedPlain")
        : t("scheduleScreen.cancelledPlain");
    if (item.due_on < projectionDay) return t("scheduleScreen.overdue");
    if (item.due_on === projectionDay) return t("scheduleScreen.today");
    const horizon = new Date(`${projectionDay}T12:00:00`);
    horizon.setDate(horizon.getDate() + 7);
    return item.due_on <= localDay(horizon)
      ? t("scheduleScreen.next7Days")
      : t("scheduleScreen.later");
  }
  return (
    <PageFrame
      className="schedule-workspace activity-page"
      titleId="schedule-title"
      eyebrow={activityEyebrow}
      title={activityPageTitles.Schedule}
      description={t("scheduleScreen.futureWorkPlannedForYour")}
      tools={
        <ActivityTools
          name="Schedule"
          query={state.q}
          onSearch={(q) => {
            update({ ...state, q }, true);
          }}
          resetFilters={() => {
            update({
              ...defaultState,
              status: [],
              q: state.q,
              view: state.view,
              month: state.month,
              date: state.date,
            });
          }}
          primaryAction={
            owner &&
            !lookOnly && (
              <button
                type="button"
                className="schedule-create button--primary"
                aria-label={t("scheduleScreen.scheduleActivity")}
                onClick={() => {
                  setDialog({
                    action: "create",
                    item: null,
                    target: null,
                    due: state.date || undefined,
                  });
                }}
              >
                {t("scheduleScreen.scheduleActivityButton")}
              </button>
            )
          }
          activeFilters={[
            ...(state.status.length > 0 && state.status.length < 3
              ? [
                  {
                    label: t("scheduleScreen.statusPlain"),
                    value: selectionLabel(state.status, statusLabels),
                    onRemove: () => {
                      update({ ...state, status: [] });
                    },
                  },
                ]
              : []),
            ...(state.window !== "all"
              ? [
                  {
                    label: t("scheduleScreen.dateWindow"),
                    value: windowLabels[state.window],
                    onRemove: () => {
                      update({ ...state, window: "all" });
                    },
                  },
                ]
              : []),
            ...(state.activity_kind.length > 0 && state.activity_kind.length < 8
              ? [
                  {
                    label: t("scheduleScreen.activityKind"),
                    value: selectionLabel(state.activity_kind, activityLabels),
                    onRemove: () => {
                      update({ ...state, activity_kind: [] });
                    },
                  },
                ]
              : []),
            ...(state.target_kind.length
              ? [
                  {
                    label: t("scheduleScreen.targetType"),
                    value: selectionLabel(state.target_kind, targetLabels),
                    onRemove: () => {
                      update({ ...state, target_kind: [], target_id: "" });
                    },
                  },
                ]
              : []),
            ...(state.target_id
              ? [
                  {
                    label: t("scheduleScreen.target"),
                    value: t("scheduleScreen.selectedRecord"),
                    onRemove: () => {
                      update({ ...state, target_id: "" });
                    },
                  },
                ]
              : []),
          ]}
        >
          <ActivityChoices
            title={t("scheduleScreen.statusPlain")}
            labels={statusLabels}
            selected={state.status}
            onChange={(status) => {
              update({ ...state, status: status.length === 3 ? [] : status });
            }}
          />
          <label className="field activity-window-field">
            {t("scheduleScreen.dateWindow")}
            <select
              value={state.window}
              onChange={(event) => {
                update({
                  ...state,
                  window: event.target.value as ScheduleState["window"],
                });
              }}
            >
              {Object.entries(windowLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <ActivityChoices
            title={t("scheduleScreen.activityKind")}
            labels={activityLabels}
            selected={state.activity_kind}
            onChange={(activity_kind) => {
              update({ ...state, activity_kind });
            }}
          />
          <ActivityChoices
            title={t("scheduleScreen.targetType")}
            labels={targetLabels}
            selected={state.target_kind}
            onChange={(target_kind) => {
              update({ ...state, target_kind, target_id: "" });
            }}
          />
        </ActivityTools>
      }
    >
      <ScheduleNavigation
        state={state}
        today={projectionDay}
        switcher={viewSwitcher}
        onChange={update}
      />
      {page && page.overdue_count > 0 && (
        <p className="schedule-attention">
          <a
            href={scheduleHash({
              ...state,
              view: "list",
              date: "",
              status: ["planned"],
              window: "overdue",
            })}
          >
            {t("scheduleScreen.plannedOverdueActivitiesInThe", {
              count: page.overdue_count,
            })}
          </a>
        </p>
      )}
      {state.view === "list" && page && (
        <p role="status" className="sr-only">
          {t("scheduleScreen.matchingActivities", {
            count: page.total,
          })}
          {state.date
            ? ` ${t("scheduleScreen.onDate", { date: state.date })}`
            : ""}{" "}
          {t("scheduleScreen.countsBelowReferToThis")}
        </p>
      )}
      {state.view === "list" && page && (
        <h2>{t("scheduleScreen.activities", { count: page.total })}</h2>
      )}
      {notice && <p role="status">{notice}</p>}
      {failures > 0 && page && (
        <StaleNotice
          failures={failures}
          onRetry={() => {
            setAttempt((a) => a + 1);
          }}
        />
      )}
      {state.view === "calendar" ? (
        <ScheduleCalendar
          key={state.month}
          state={state}
          navigation={<></>}
          page={page ?? null}
          error={loadError}
          today={projectionDay}
          owner={owner}
          onChange={update}
          onRetry={() => {
            setAttempt((a) => a + 1);
          }}
          onAction={open}
          onCreate={(due) => {
            setError("");
            setDialog({ action: "create", item: null, target: null, due });
          }}
        />
      ) : loadError ? (
        <div role="alert">
          <p>{t("scheduleScreen.florabaseCouldNotLoadSchedule")}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((a) => a + 1);
            }}
          >
            {t("scheduleScreen.retrySchedule")}
          </button>
        </div>
      ) : !page ? (
        <LoadingRegion label={t("scheduleScreen.loadingScheduledActivities")}>
          <TimelineSkeleton />
        </LoadingRegion>
      ) : (
        <>
          {!page.items.length && (
            <EmptyScheduleList state={state} onExpire={expire} />
          )}
          {groups.map((heading) => {
            const items = page.items.filter((item) => group(item) === heading);
            return items.length ? (
              <section
                className={`schedule-group schedule-group--${heading.toLowerCase().replace(/\s+/g, "-")}`}
                key={heading}
                aria-label={heading}
              >
                <div className="schedule-group__header">
                  {heading === t("scheduleScreen.overdue") && (
                    <Icon name="clock" />
                  )}
                  {heading === t("scheduleScreen.today") && <Icon name="sun" />}
                  <h2>{heading}</h2>
                  <span className="schedule-group__count">
                    {t("scheduleScreen.countActivitiesCount", {
                      count: items.length,
                    })}
                  </span>
                  {heading === "Overdue" && (
                    <span className="schedule-group__note">
                      {t("scheduleScreen.plannedNotRecordedAsDone")}
                    </span>
                  )}
                </div>
                <ol className="schedule-list">
                  {items.map((item) => (
                    <li key={item.id}>
                      <ScheduleActivityRow
                        item={item}
                        owner={owner}
                        onAction={open}
                        today={projectionDay}
                      />
                    </li>
                  ))}
                </ol>
              </section>
            ) : null;
          })}
          {page.items.length > 0 && page.total > 50 && (
            <nav
              className="button-row"
              aria-label={t("scheduleScreen.schedulePages")}
            >
              <button
                type="button"
                disabled={!offset}
                onClick={() => {
                  setOffset((o) => Math.max(0, o - 50));
                }}
              >
                {t("scheduleScreen.previous")}
              </button>
              <span>
                {t("scheduleScreen.page", {
                  value: String(Math.floor(offset / 50) + 1),
                })}
              </span>
              <button
                type="button"
                disabled={offset + 50 >= page.total}
                onClick={() => {
                  setOffset((o) => o + 50);
                }}
              >
                {t("scheduleScreen.next")}
              </button>
            </nav>
          )}
        </>
      )}
      {dialog && (
        <ActivityDialog
          key={`${dialog.action}:${dialog.item?.id ?? "new"}:${String(dialog.item?.version ?? 0)}`}
          dialog={dialog}
          busy={busy}
          error={error}
          onClose={close}
          onReload={() => {
            void reload();
          }}
          onSave={(payload) => {
            if (!csrf) return;
            void save(async () =>
              savedNotice(
                await writeActivity(
                  dialog.item?.id ?? null,
                  payload,
                  csrf,
                  capability,
                ),
              ),
            );
          }}
          onTransition={(event) => {
            const { item, action, key: dialogKey } = dialog;
            if (!item) return;
            if (
              action === "complete" &&
              saveAction &&
              dialogKey &&
              canQueueEvent(event)
            )
              void save(async () => {
                const { status, result } = await completeActivity(
                  saveAction,
                  dialogKey,
                  item,
                  event,
                );
                if (status === "waiting") return tOffline("queue.waiting");
                if (result?.entry_not_saved) return tOffline("queue.attention");
                return t("scheduleScreen.activitySavedNotice", {
                  status: "completed",
                  linked: result?.event_ids.length ? "yes" : "no",
                });
              });
            else if (csrf)
              void save(async () =>
                savedNotice(
                  await transitionActivity(
                    item,
                    action === "cancel" ? "cancel" : "complete",
                    csrf,
                    capability,
                    event,
                  ),
                ),
              );
          }}
        />
      )}
    </PageFrame>
  );
}
