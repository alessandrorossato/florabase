import { Icon } from "../components/Icon";
import { isLeavingPage } from "../shell/shownPage";
import { LoadingRegion, TimelineSkeleton } from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import {
  ScheduleActivityRow,
  type ActivityAction,
} from "./ScheduleActivityRow";
import { TaskDialog } from "../components/TaskDialog";
import {
  getActivity,
  getTarget,
  listCalendar,
  listExpected,
  listPlanned,
  listSchedule,
  postponeActivity,
  postponeLateActivities,
  skipActivity,
  stopRoutine,
  transitionActivity,
  undoCompleteActivity,
  writeActivity,
  type Activity,
  type RoutineSummary,
  type ScheduleCompleteResult,
  type ScheduleEvent,
  type ScheduleExpectedOccurrence,
  type SchedulePage,
} from "./api";
import { monthDays, weekStripDays } from "./calendar";
import { useLookOnly } from "../components/lookOnly";
import { newIdempotencyKey } from "../field-capture/api";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import { useActionSaver } from "../offline-actions/useActions";
import {
  canQueueEvent,
  completeActivity,
  completeOrKeep,
} from "./completeActivity";
import { useServerCapability } from "../mobile/capabilities";
import { getApplicationSettings } from "../settings/api";
import {
  DEFAULT_GROWING_SEASON_MONTHS,
  addDaysIso,
  formatShortDay,
} from "./recurrence";
import { ActivityDialog, type ScheduleDialogState } from "./ScheduleFormDialog";
import {
  activityLabels,
  compatibleEventKinds,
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
} from "./state";
import "./schedule.css";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
const t = getT(scheduleCatalog);
const tOffline = getT(offlineActionsCatalog);

export { ActivityDialog } from "./ScheduleFormDialog";

interface CompletionFeedback {
  message: string;
  failed?: boolean;
  completed?: Activity;
  /** The Journal entry sent with it, for "Change details". */
  recorded?: ScheduleEvent | null;
  workflowLink?: { href: string; label: string };
}

/** The server moves at most this many late activities in one request. */
const POSTPONE_LIMIT = 200;

const WORKFLOW_RECORD_KINDS = new Set<ActivityKind>([
  "check_germination",
  "check_rooting",
  "harvest",
]);

function apiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body as { detail?: { message?: string } } | undefined;
    if (body?.detail?.message) return body.detail.message;
    if (error.status === 409)
      return t("scheduleScreen.thisActivityChangedOrIts");
  }
  return t("scheduleScreen.florabaseCouldNotSaveThis");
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
    Boolean(state.target_id) ||
    Boolean(state.routine_id) ||
    Boolean(state.q),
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

function buildCompletionFeedback(
  done: ScheduleCompleteResult,
  supportsRoutines: boolean,
): CompletionFeedback {
  const workflowLink =
    done.target && WORKFLOW_RECORD_KINDS.has(done.activity_kind)
      ? {
          href: targetHref(done.target),
          label: t("scheduleScreen.recordInWorkflow", {
            item: done.target.label,
          }),
        }
      : undefined;

  if (!supportsRoutines) {
    return { message: savedNotice(done), workflowLink };
  }
  if (done.location_empty) {
    return {
      message: t("scheduleScreen.completedLocationEmptyNotice", {
        title: done.title,
      }),
      completed: done,
      workflowLink,
    };
  }
  if (done.next_activity) {
    return {
      message: t("scheduleScreen.completedNextNotice", {
        title: done.title,
        date: formatShortDay(done.next_activity.due_on, {
          yearIfDifferentFrom: localDay(),
        }),
      }),
      completed: done,
      workflowLink,
    };
  }
  if (done.routine_ended_reason) {
    return {
      message: t("scheduleScreen.completedRoutineEndedNotice", {
        title: done.title,
      }),
      completed: done,
      workflowLink,
    };
  }
  return {
    message: savedNotice(done),
    completed: done,
    workflowLink,
  };
}

export function ScheduleScreen() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const lookOnly = useLookOnly();
  const saveAction = useActionSaver();
  const supportsRoutines = useServerCapability("schedule-routines");
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [state, setState] = useState(readScheduleState);
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    page: SchedulePage | null;
    failures: number;
  } | null>(null);
  const [expected, setExpected] = useState<{
    range: string;
    items: ScheduleExpectedOccurrence[];
  } | null>(null);
  const [week, setWeek] = useState<{
    range: string;
    items: Activity[];
  } | null>(null);
  const [doneRecordsJournal, setDoneRecordsJournal] = useState(true);
  const [growingSeasonMonths, setGrowingSeasonMonths] = useState<
    readonly number[]
  >(DEFAULT_GROWING_SEASON_MONTHS);
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<ScheduleDialogState | null>(null);
  const [postponeTarget, setPostponeTarget] = useState<Activity | null>(null);
  const [postponeDate, setPostponeDate] = useState("");
  /** Every late activity to move, also those on other pages of the list. */
  const [lateToPostpone, setLateToPostpone] = useState<Activity[] | null>(null);
  const [postponeAllDate, setPostponeAllDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<CompletionFeedback | null>(null);
  const [day, setDay] = useState(localDay);
  const feedbackRef = useRef<HTMLDivElement>(null);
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

  // Load Activity settings once when server supports routines
  useEffect(() => {
    if (!authorized || !supportsRoutines) return;
    const c = new AbortController();
    void getApplicationSettings(capability, c.signal)
      .then((settings) => {
        if (c.signal.aborted) return;
        if (typeof settings.schedule_done_records_journal === "boolean") {
          setDoneRecordsJournal(settings.schedule_done_records_journal);
        }
        if (
          Array.isArray(settings.growing_season_months) &&
          settings.growing_season_months.length > 0
        ) {
          setGrowingSeasonMonths(settings.growing_season_months);
        }
      })
      .catch(() => {
        // Keep safe defaults if settings endpoint is unavailable.
      });
    return () => {
      c.abort();
    };
  }, [authorized, supportsRoutines, capability]);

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

  // The days on screen: the week strip or the month grid, when planned work is shown.
  const visibleDays =
    supportsRoutines &&
    (!state.status.length || state.status.includes("planned"))
      ? state.view === "calendar"
        ? monthDays(state.month)
        : weekStripDays(state, day)
      : [];
  const rangeFrom = visibleDays[0] ?? "";
  const rangeTo = visibleDays.at(-1) ?? "";
  const rangeKey = rangeFrom ? `${queryHash} ${rangeFrom} ${rangeTo}` : "";
  const expectedItems = useMemo(
    () => (rangeKey && expected?.range === rangeKey ? expected.items : []),
    [expected, rangeKey],
  );

  // Expected routine dates for the visible days
  useEffect(() => {
    if (!authorized || !rangeKey) return;
    const c = new AbortController();
    void listExpected(
      readScheduleState(queryHash),
      rangeFrom,
      rangeTo,
      capability,
      c.signal,
    )
      .then((res) => {
        if (!c.signal.aborted)
          setExpected({ range: rangeKey, items: res.items });
      })
      .catch(() => {
        if (!c.signal.aborted) setExpected(null);
      });
    return () => {
      c.abort();
    };
  }, [
    authorized,
    rangeKey,
    rangeFrom,
    rangeTo,
    queryHash,
    attempt,
    capability,
  ]);

  // The list shows one page, one day or one window, while the strip counts its whole week.
  const listHoldsWeek =
    page !== null &&
    page !== undefined &&
    page.total <= page.items.length &&
    !state.date &&
    state.window === "all";
  const countsWeek = Boolean(
    rangeKey && state.view === "list" && page && !listHoldsWeek,
  );
  useEffect(() => {
    if (!authorized || !countsWeek) return;
    const c = new AbortController();
    void listPlanned(
      readScheduleState(queryHash),
      { from: rangeFrom, to: rangeTo },
      capability,
      c.signal,
    )
      .then((items) => {
        if (!c.signal.aborted) setWeek({ range: rangeKey, items });
      })
      .catch(() => {
        if (!c.signal.aborted) setWeek(null);
      });
    return () => {
      c.abort();
    };
  }, [
    authorized,
    countsWeek,
    rangeKey,
    rangeFrom,
    rangeTo,
    queryHash,
    attempt,
    capability,
  ]);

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
          else
            setFeedback({
              message: t("scheduleScreen.couldNotLoadThisScheduled"),
              failed: true,
            });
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
            else
              setFeedback({
                message: t("scheduleScreen.theSelectedTargetCouldNot"),
                failed: true,
              });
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

  async function save(work: () => Promise<CompletionFeedback>) {
    setBusy(true);
    setError("");
    try {
      setFeedback(await work());
      close();
      setOffset(0);
      setAttempt((a) => a + 1);
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else
        setError(lookOnly ? tOffline("queue.saveFailed") : apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickDone(item: Activity) {
    const possible = compatibleEventKinds(item, supportsRoutines, lookOnly);
    // Movement needs a destination Location first.
    if (
      item.activity_kind === "move" &&
      possible.includes("movement") &&
      !lookOnly
    ) {
      setError("");
      setDialog({
        action: "complete",
        item,
        target: item.target,
        key: newIdempotencyKey(),
      });
      return;
    }

    const autoEvent: ScheduleEvent | null =
      doneRecordsJournal && possible.length > 0 && possible[0] !== "movement"
        ? {
            kind: possible[0],
            occurred_on: projectionDay,
            notes: null,
            destination_location_id: null,
          }
        : null;

    await run(async () => {
      setFeedback(
        await complete(item, autoEvent, projectionDay, newIdempotencyKey()),
      );
      setAttempt((a) => a + 1);
      // The row leaves the list, so the message with Undo takes the focus.
      requestAnimationFrame(() => {
        feedbackRef.current?.focus();
      });
    });
  }

  /** Says a failure where the person is: in the open dialog, otherwise above the list. */
  async function run(work: () => Promise<void>, inDialog = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else {
        const message = lookOnly
          ? tOffline("queue.saveFailed")
          : apiErrorMessage(e);
        if (inDialog) setError(message);
        else setFeedback({ message, failed: true });
      }
    } finally {
      setBusy(false);
    }
  }

  /** The one way this page marks an activity done, with or without a connection. */
  async function complete(
    item: Activity,
    event: ScheduleEvent | null,
    completedOn: string | undefined,
    idempotencyKey: string,
  ): Promise<CompletionFeedback> {
    const keep =
      saveAction && canQueueEvent(event)
        ? async (): Promise<CompletionFeedback> => {
            const saved = await completeActivity(
              saveAction,
              idempotencyKey,
              item,
              event,
              completedOn,
            );
            if (saved.status === "waiting")
              return {
                message: item.routine
                  ? t("scheduleScreen.completedOfflineNextNotice", {
                      title: item.title,
                    })
                  : tOffline("queue.waiting"),
              };
            if (saved.status === "attention")
              return { message: tOffline("queue.attention"), failed: true };
            return {
              message: savedNotice({
                ...item,
                status: "completed",
                linked_event_id: saved.result?.event_ids[0] ?? null,
              }),
            };
          }
        : null;
    if (keep && (lookOnly || !supportsRoutines)) return keep();
    return completeOrKeep(
      async () => ({
        ...buildCompletionFeedback(
          await transitionActivity(
            item,
            "complete",
            csrf,
            capability,
            event,
            ...(completedOn ? [completedOn] : []),
          ),
          supportsRoutines,
        ),
        recorded: event,
      }),
      keep,
    );
  }

  async function handlePostpone(item: Activity, dueOn: string) {
    await run(async () => {
      await postponeActivity(item, dueOn, csrf, capability);
      setPostponeTarget(null);
      setFeedback({
        message: t("scheduleScreen.postponedNotice", {
          title: item.title,
          date: formatShortDay(dueOn, {
            weekday: true,
            yearIfDifferentFrom: localDay(),
          }),
        }),
      });
      setAttempt((a) => a + 1);
    }, postponeTarget !== null);
  }

  async function openPostponeAll() {
    await run(async () => {
      const items =
        page && page.total <= page.items.length
          ? lateItems
          : await listPlanned(
              state,
              {
                window: "overdue",
                from: state.date || undefined,
                to: state.date || undefined,
              },
              capability,
            );
      setPostponeAllDate(addDaysIso(projectionDay, 1) ?? projectionDay);
      setLateToPostpone(items.slice(0, POSTPONE_LIMIT));
    });
  }

  async function handlePostponeAll(items: readonly Activity[]) {
    await run(async () => {
      const res = await postponeLateActivities(
        items,
        postponeAllDate,
        csrf,
        capability,
      );
      setLateToPostpone(null);
      setFeedback({
        message: t("scheduleScreen.postponedAllNotice", {
          count: res.items.length,
          date: formatShortDay(postponeAllDate, {
            weekday: true,
            yearIfDifferentFrom: localDay(),
          }),
        }),
      });
      setAttempt((a) => a + 1);
    }, true);
  }

  async function handleSkip(item: Activity) {
    await run(async () => {
      const res = await skipActivity(item, csrf, capability);
      if (dialog) close();
      setFeedback({
        message: res.next_activity
          ? t("scheduleScreen.skippedNextNotice", {
              title: item.title,
              date: formatShortDay(res.next_activity.due_on, {
                yearIfDifferentFrom: localDay(),
              }),
            })
          : t("scheduleScreen.skippedEndedNotice", { title: item.title }),
      });
      setAttempt((a) => a + 1);
    }, dialog !== null);
  }

  async function handleStopRoutine(routine: RoutineSummary, keepOpen: boolean) {
    await run(async () => {
      await stopRoutine(routine, keepOpen, csrf, capability);
      const title = dialog?.item?.title ?? "";
      close();
      setFeedback({ message: t("routines.stoppedNotice", { title }) });
      setAttempt((a) => a + 1);
    }, true);
  }

  async function handleUndo(completed: Activity) {
    setBusy(true);
    setError("");
    try {
      const reopened = await undoCompleteActivity(completed, csrf, capability);
      close();
      setFeedback({
        message: t("scheduleScreen.undoneNotice", { title: reopened.title }),
      });
      setAttempt((a) => a + 1);
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else {
        const reason = apiErrorMessage(e);
        if (dialog) setError(reason);
        else
          setFeedback({
            message: t("scheduleScreen.undoFailed", { reason }),
            failed: true,
          });
      }
    } finally {
      setBusy(false);
    }
  }

  function handleRowAction(action: ActivityAction, item: Activity) {
    if (action === "quick_done") {
      void handleQuickDone(item);
      return;
    }
    if (action === "postpone_pick") {
      setError("");
      setPostponeTarget(item);
      setPostponeDate(addDaysIso(projectionDay, 1) ?? projectionDay);
      return;
    }
    if (action === "skip") {
      void handleSkip(item);
      return;
    }
    setError("");
    setDialog({
      action,
      item,
      target: item.target,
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
        // A new key opens the form again with the current values.
        key: newIdempotencyKey(),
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

  const lateHeading = supportsRoutines
    ? t("scheduleScreen.late")
    : t("scheduleScreen.overdue");
  const groups = [
    lateHeading,
    t("scheduleScreen.today"),
    t("scheduleScreen.next7Days"),
    t("scheduleScreen.later"),
    t("scheduleScreen.completedPlain"),
    t("scheduleScreen.cancelledPlain"),
  ];

  const nextView = state.view === "list" ? "calendar" : "list";
  const legacyViewSwitcher = (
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

  const segmentedViewSwitcher = (
    <div
      className="segmented-control"
      role="group"
      aria-label={t("scheduleScreen.scheduleView")}
    >
      {(["list", "calendar"] as const).map((view) => (
        <button
          key={view}
          type="button"
          aria-pressed={state.view === view}
          onClick={() => {
            if (state.view !== view) update({ ...state, view });
          }}
        >
          {view === "list"
            ? t("scheduleScreen.agenda")
            : t("scheduleScreen.month")}
        </button>
      ))}
    </div>
  );

  function group(item: Activity): string {
    if (item.status !== "planned")
      return item.status === "completed"
        ? t("scheduleScreen.completedPlain")
        : t("scheduleScreen.cancelledPlain");
    if (item.due_on < projectionDay) return lateHeading;
    if (item.due_on === projectionDay) return t("scheduleScreen.today");
    const horizon = new Date(`${projectionDay}T12:00:00`);
    horizon.setDate(horizon.getDate() + 7);
    return item.due_on <= localDay(horizon)
      ? t("scheduleScreen.next7Days")
      : t("scheduleScreen.later");
  }

  const plannedCounts = useMemo(() => {
    const map = new Map<string, number>();
    const counted = countsWeek
      ? week?.range === rangeKey
        ? week.items
        : []
      : (page?.items ?? []);
    for (const item of counted) {
      if (item.status === "planned") {
        map.set(item.due_on, (map.get(item.due_on) ?? 0) + 1);
      }
    }
    return map;
  }, [page, countsWeek, week, rangeKey]);

  const expectedCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const occ of expectedItems) {
      map.set(occ.expected_on, (map.get(occ.expected_on) ?? 0) + 1);
    }
    return map;
  }, [expectedItems]);

  const lateItems = useMemo(
    () =>
      (page?.items ?? []).filter(
        (item) => item.status === "planned" && item.due_on < projectionDay,
      ),
    [page, projectionDay],
  );

  const isDefaultPlannedOnly =
    state.status.length === 1 && state.status[0] === "planned";
  const showStatusFilterChip =
    state.status.length > 0 &&
    state.status.length < 3 &&
    (!supportsRoutines || !isDefaultPlannedOnly);

  const beta19KindLabels = {
    repot: activityLabels.repot,
    water: activityLabels.water,
    fertilize: activityLabels.fertilize,
    move: activityLabels.move,
    check_germination: activityLabels.check_germination,
    check_rooting: activityLabels.check_rooting,
    inspect: activityLabels.inspect,
    harvest: activityLabels.harvest,
    follow_up: activityLabels.follow_up,
  } as const;
  type Beta19Kind = keyof typeof beta19KindLabels;
  const maxKindCount = supportsRoutines
    ? Object.keys(activityLabels).length
    : Object.keys(beta19KindLabels).length;

  return (
    <PageFrame
      className="schedule-workspace activity-page"
      titleId="schedule-title"
      eyebrow={activityEyebrow}
      title={activityPageTitles.Schedule}
      description={
        supportsRoutines
          ? undefined
          : t("scheduleScreen.futureWorkPlannedForYour")
      }
      tools={
        <ActivityTools
          name="Schedule"
          leading={supportsRoutines ? segmentedViewSwitcher : undefined}
          query={state.q}
          onSearch={(q) => {
            update({ ...state, q }, true);
          }}
          resetFilters={() => {
            update({
              ...defaultState,
              status: supportsRoutines ? ["planned"] : [],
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
                aria-label={
                  supportsRoutines
                    ? t("scheduleScreen.planActivity")
                    : t("scheduleScreen.scheduleActivity")
                }
                onClick={() => {
                  setDialog({
                    action: "create",
                    item: null,
                    target: null,
                    due: state.date || undefined,
                  });
                }}
              >
                {supportsRoutines
                  ? t("scheduleScreen.plan")
                  : t("scheduleScreen.scheduleActivityButton")}
              </button>
            )
          }
          activeFilters={[
            ...(showStatusFilterChip
              ? [
                  {
                    label: t("scheduleScreen.statusPlain"),
                    value: selectionLabel(state.status, statusLabels),
                    onRemove: () => {
                      update({
                        ...state,
                        status: supportsRoutines ? ["planned"] : [],
                      });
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
            ...(state.activity_kind.length > 0 &&
            state.activity_kind.length < maxKindCount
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
            ...(state.routine_id
              ? [
                  {
                    label: t("routines.title"),
                    value: t("scheduleScreen.selectedRecord"),
                    onRemove: () => {
                      update({ ...state, routine_id: "" });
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
          {supportsRoutines ? (
            <ActivityChoices
              title={t("scheduleScreen.activityKind")}
              labels={activityLabels}
              selected={state.activity_kind}
              onChange={(activity_kind) => {
                update({ ...state, activity_kind });
              }}
            />
          ) : (
            <ActivityChoices
              title={t("scheduleScreen.activityKind")}
              labels={beta19KindLabels}
              selected={state.activity_kind.filter(
                (k): k is Beta19Kind => k !== "prune" && k !== "treat",
              )}
              onChange={(activity_kind) => {
                update({ ...state, activity_kind });
              }}
            />
          )}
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
        switcher={supportsRoutines ? undefined : legacyViewSwitcher}
        plannedCounts={supportsRoutines ? plannedCounts : undefined}
        expectedCounts={supportsRoutines ? expectedCounts : undefined}
        onChange={update}
      />
      {!supportsRoutines && page && page.overdue_count > 0 && (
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
      {!supportsRoutines && state.view === "list" && page && (
        <h2>{t("scheduleScreen.activities", { count: page.total })}</h2>
      )}
      {feedback && (
        <div
          ref={feedbackRef}
          tabIndex={-1}
          className={`schedule-feedback-banner${feedback.failed ? " schedule-feedback-banner--failed" : ""}`}
          role={feedback.failed ? "alert" : "status"}
        >
          <span>{feedback.message}</span>
          <div className="schedule-feedback-banner__actions">
            {feedback.completed && supportsRoutines && !lookOnly && owner && (
              <>
                <button
                  type="button"
                  className="button--secondary"
                  disabled={busy}
                  onClick={() => {
                    if (feedback.completed) void handleUndo(feedback.completed);
                  }}
                >
                  {t("scheduleScreen.undo")}
                </button>
                <button
                  type="button"
                  className="button--quiet"
                  disabled={busy}
                  onClick={() => {
                    if (feedback.completed) {
                      setError("");
                      setDialog({
                        action: "complete",
                        item: feedback.completed,
                        target: feedback.completed.target,
                        key: newIdempotencyKey(),
                        recorded: feedback.recorded,
                      });
                    }
                  }}
                >
                  {t("scheduleScreen.changeDetails")}
                </button>
              </>
            )}
            {feedback.workflowLink && (
              <a
                className="button-link button--quiet"
                href={feedback.workflowLink.href}
              >
                {feedback.workflowLink.label}
              </a>
            )}
            <button
              type="button"
              className="button--quiet"
              onClick={() => {
                setFeedback(null);
              }}
            >
              {t("scheduleScreen.dismiss")}
            </button>
          </div>
        </div>
      )}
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
          expected={supportsRoutines ? expectedItems : []}
          error={loadError}
          today={projectionDay}
          owner={owner}
          onChange={update}
          onRetry={() => {
            setAttempt((a) => a + 1);
          }}
          onAction={handleRowAction}
          onPostponeDate={
            supportsRoutines
              ? (item, dueOn) => {
                  void handlePostpone(item, dueOn);
                }
              : undefined
          }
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
            const isLate = heading === lateHeading;
            return items.length ? (
              <section
                className={`schedule-group schedule-group--${isLate ? "overdue" : heading.toLowerCase().replace(/\s+/g, "-")}`}
                key={heading}
                aria-label={heading}
              >
                <div className="schedule-group__header">
                  {!supportsRoutines && isLate && <Icon name="clock" />}
                  {!supportsRoutines &&
                    heading === t("scheduleScreen.today") && (
                      <Icon name="sun" />
                    )}
                  <h2>{heading}</h2>
                  <span className="schedule-group__count">
                    {supportsRoutines
                      ? String(items.length)
                      : t("scheduleScreen.countActivitiesCount", {
                          count: items.length,
                        })}
                  </span>
                  {supportsRoutines && isLate && owner && !lookOnly && (
                    <button
                      type="button"
                      className="button--quiet schedule-group__action"
                      disabled={busy}
                      onClick={() => {
                        void openPostponeAll();
                      }}
                    >
                      {t("scheduleScreen.postponeAll")}
                    </button>
                  )}
                  {!supportsRoutines && heading === "Overdue" && (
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
                        onAction={handleRowAction}
                        onPostponeDate={
                          supportsRoutines
                            ? (targetItem, dueOn) => {
                                void handlePostpone(targetItem, dueOn);
                              }
                            : undefined
                        }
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
          key={
            dialog.key ??
            `${dialog.action}:${dialog.item?.id ?? "new"}:${String(dialog.item?.version ?? 0)}`
          }
          dialog={dialog}
          busy={busy}
          error={error}
          owner={owner}
          defaultRecordJournal={doneRecordsJournal}
          growingSeasonMonths={growingSeasonMonths}
          onClose={close}
          onReload={() => void reload()}
          onSkip={(item) => {
            void handleSkip(item);
          }}
          onStopRoutine={(routine, keepOpen) => {
            void handleStopRoutine(routine, keepOpen);
          }}
          onUndo={(item) => {
            void handleUndo(item);
          }}
          onSave={(payload) =>
            void save(async () => ({
              message: savedNotice(
                await writeActivity(
                  dialog.item?.id ?? null,
                  payload,
                  csrf,
                  capability,
                ),
              ),
            }))
          }
          onTransition={(event, completedOn) => {
            if (dialog.item && dialog.action !== "inspect") {
              const targetItem = dialog.item;
              const keyForSave = dialog.key ?? newIdempotencyKey();
              if (dialog.action === "cancel")
                void save(async () => ({
                  message: savedNotice(
                    await transitionActivity(
                      targetItem,
                      "cancel",
                      csrf,
                      capability,
                      event,
                    ),
                  ),
                }));
              else
                void save(async () => {
                  let current = targetItem;
                  if (targetItem.status === "completed") {
                    // Change details: the first completion goes, then this one takes its place.
                    current = await undoCompleteActivity(
                      targetItem,
                      csrf,
                      capability,
                    );
                    setFeedback(null);
                    setDialog({ ...dialog, item: current });
                    setAttempt((a) => a + 1);
                  }
                  return complete(current, event, completedOn, keyForSave);
                });
            }
          }}
        />
      )}
      {postponeTarget && (
        <TaskDialog
          title={t("scheduleScreen.postponeDialogTitle", {
            title: postponeTarget.title,
          })}
          className="schedule-postpone-dialog"
          dismissOnBackdrop
          onClose={() => {
            if (!busy) setPostponeTarget(null);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && postponeDate) {
                void handlePostpone(postponeTarget, postponeDate);
              }
            }}
          >
            <h3>
              {t("scheduleScreen.postponeDialogTitle", {
                title: postponeTarget.title,
              })}
            </h3>
            {error && (
              <p role="alert" className="schedule-dialog-error">
                {error}
              </p>
            )}
            <label className="field">
              {t("scheduleScreen.newDate")}
              <input
                type="date"
                required
                value={postponeDate}
                onChange={(e) => {
                  setPostponeDate(e.target.value);
                }}
              />
            </label>
            <FormActions>
              <button
                type="button"
                className="button--secondary"
                disabled={busy}
                onClick={() => {
                  setPostponeTarget(null);
                }}
              >
                {t("scheduleScreen.cancel")}
              </button>
              <button type="submit" disabled={busy || !postponeDate}>
                {t("scheduleActivityRow.postpone")}
              </button>
            </FormActions>
          </form>
        </TaskDialog>
      )}
      {lateToPostpone && (
        <TaskDialog
          title={t("scheduleScreen.postponeAllTitle")}
          className="schedule-postpone-dialog"
          dismissOnBackdrop
          onClose={() => {
            if (!busy) setLateToPostpone(null);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handlePostponeAll(lateToPostpone);
            }}
          >
            <h3>{t("scheduleScreen.postponeAllTitle")}</h3>
            {error && (
              <p role="alert" className="schedule-dialog-error">
                {error}
              </p>
            )}
            <p>
              {t("scheduleScreen.postponeAllHelp", {
                count: lateToPostpone.length,
              })}
            </p>
            <label className="field">
              {t("scheduleScreen.newDate")}
              <input
                type="date"
                required
                value={postponeAllDate}
                onChange={(e) => {
                  setPostponeAllDate(e.target.value);
                }}
              />
            </label>
            <FormActions>
              <button
                type="button"
                className="button--secondary"
                disabled={busy}
                onClick={() => {
                  setLateToPostpone(null);
                }}
              >
                {t("scheduleScreen.cancel")}
              </button>
              <button
                type="submit"
                disabled={
                  busy || !postponeAllDate || lateToPostpone.length === 0
                }
              >
                {t("scheduleScreen.postponeAllButton")}
              </button>
            </FormActions>
          </form>
        </TaskDialog>
      )}
    </PageFrame>
  );
}
