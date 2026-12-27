import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ActionButton } from "../components/Action";
import { Icon } from "../components/Icon";
import { PageFrame } from "../components/PageFrame";
import { FormActions, OverflowMenu } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { StatusBadge } from "../components/WorkspaceUI";
import { LoadingRegion, TimelineSkeleton } from "../components/async/Skeleton";
import { isLeavingPage } from "../shell/shownPage";
import { useLookOnly } from "../components/lookOnly";
import { activityEyebrow } from "../events/activityPageMeta";
import { activityIcons } from "../events/eventIcons";
import "../events/activity.css";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
import { useServerCapability } from "../mobile/capabilities";
import { getApplicationSettings } from "../settings/api";
import {
  listRoutines,
  pauseRoutine,
  resumeRoutine,
  stopRoutine,
  writeActivity,
  type RoutineListItem,
  type RoutinePage,
  type RoutineState,
} from "./api";
import {
  DEFAULT_GROWING_SEASON_MONTHS,
  formatRoutineRhythm,
  formatShortDay,
} from "./recurrence";
import { ActivityDialog, type ScheduleDialogState } from "./ScheduleFormDialog";
import { ScheduleTargetLabel } from "./ScheduleTargetLabel";
import { activityLabels, localDay, targetHref } from "./state";
import "./schedule.css";

const t = getT(scheduleCatalog);

type GroupMode = "activity" | "place";

const PAGE = 100;

/** The routine a link asks for (#/routines?routine=...). */
function askedRoutine(): string {
  const [path, query = ""] = window.location.hash.split("?", 2);
  return path === "#/routines"
    ? (new URLSearchParams(query).get("routine") ?? "").toLowerCase()
    : "";
}

function apiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body as { detail?: { message?: string } } | undefined;
    if (body?.detail?.message) return body.detail.message;
  }
  return t("scheduleScreen.florabaseCouldNotSaveThis");
}

export function RoutinesScreen() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const lookOnly = useLookOnly();
  const supportsRoutines = useServerCapability("schedule-routines");
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const owner =
    auth.state.status === "authenticated" && auth.state.session.owner;
  const csrf = activeCsrfToken(auth.state);

  const [groupMode, setGroupMode] = useState<GroupMode>("activity");
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState(askedRoutine);
  const askedRow = useRef<HTMLLIElement>(null);
  const shownRoutine = useRef("");
  const [stateFilter, setStateFilter] = useState<RoutineState[]>(
    // A linked routine may have ended meanwhile.
    asked ? ["active", "paused", "ended"] : ["active", "paused"],
  );
  const [page, setPage] = useState<RoutinePage | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pages, setPages] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [growingSeasonMonths, setGrowingSeasonMonths] = useState<
    readonly number[]
  >(DEFAULT_GROWING_SEASON_MONTHS);

  const [dialog, setDialog] = useState<ScheduleDialogState | null>(null);
  const [resumeTarget, setResumeTarget] = useState<RoutineListItem | null>(
    null,
  );
  const [resumeDate, setResumeDate] = useState(localDay());
  const [stopTarget, setStopTarget] = useState<RoutineListItem | null>(null);
  const [stopKeepOpen, setStopKeepOpen] = useState(false);

  const today = page?.today ?? localDay();
  const expire = useCallback(() => {
    sessionExpired();
  }, [sessionExpired]);

  useEffect(() => {
    if (!authorized || !supportsRoutines) return;
    const c = new AbortController();
    void getApplicationSettings(capability, c.signal)
      .then((settings) => {
        if (
          !c.signal.aborted &&
          Array.isArray(settings.growing_season_months) &&
          settings.growing_season_months.length > 0
        ) {
          setGrowingSeasonMonths(settings.growing_season_months);
        }
      })
      .catch(() => {
        // Keep defaults
      });
    return () => {
      c.abort();
    };
  }, [authorized, supportsRoutines, capability]);

  useEffect(() => {
    if (!authorized || !supportsRoutines) return;
    const c = new AbortController();
    const filters = {
      state: stateFilter.length === 3 ? undefined : stateFilter,
      q,
    };
    void (async () => {
      const first = await listRoutines(filters, 0, PAGE, capability, c.signal);
      const items = [...first.items];
      // After "Show more", or until the routine a link asks for is on screen.
      while (
        items.length < first.total &&
        (items.length < pages * PAGE ||
          (asked && !q && !items.some((item) => item.id === asked)))
      ) {
        const next = await listRoutines(
          filters,
          items.length,
          PAGE,
          capability,
          c.signal,
        );
        if (!next.items.length) break;
        items.push(...next.items);
      }
      return { ...first, items };
    })()
      .then((res) => {
        if (!c.signal.aborted) {
          setLoadError(false);
          setPage(res);
        }
      })
      .catch((err: unknown) => {
        if (c.signal.aborted || isExpectedAuthCancellation(err)) return;
        if (err instanceof ApiError && err.status === 401) expire();
        else setLoadError(true);
      });
    return () => {
      c.abort();
    };
  }, [
    authorized,
    supportsRoutines,
    stateFilter,
    q,
    pages,
    asked,
    attempt,
    capability,
    expire,
  ]);

  // A link to one routine moves to it once.
  useEffect(() => {
    if (!page || !asked || shownRoutine.current === asked || !askedRow.current)
      return;
    shownRoutine.current = asked;
    askedRow.current.focus({ preventScroll: true });
    askedRow.current.scrollIntoView({ block: "center" });
  }, [page, asked]);

  useEffect(() => {
    const sync = () => {
      const next = askedRoutine();
      if (isLeavingPage() || !next) return;
      setAsked(next);
      setStateFilter(["active", "paused", "ended"]);
    };
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
    };
  }, []);

  const grouped = useMemo(() => {
    const items = page?.items ?? [];
    const map = new Map<string, RoutineListItem[]>();
    for (const item of items) {
      const groupKey =
        groupMode === "activity"
          ? activityLabels[item.activity_kind]
          : item.target
            ? item.target.label
            : t("routines.wholeCollectionGroup");
      const list = map.get(groupKey) ?? [];
      list.push(item);
      map.set(groupKey, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [page, groupMode]);

  async function handlePause(routine: RoutineListItem) {
    setBusy(true);
    setError("");
    try {
      await pauseRoutine(routine, csrf, capability);
      setNotice(t("routines.pausedNotice", { title: routine.title }));
      setAttempt((a) => a + 1);
    } catch (err) {
      if (isExpectedAuthCancellation(err)) return;
      if (err instanceof ApiError && err.status === 401) expire();
      else setError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleResume() {
    if (!resumeTarget || !resumeDate) return;
    setBusy(true);
    setError("");
    try {
      await resumeRoutine(resumeTarget, resumeDate, csrf, capability);
      setNotice(
        t("routines.resumedNotice", {
          title: resumeTarget.title,
          date: formatShortDay(resumeDate, { yearIfDifferentFrom: today }),
        }),
      );
      setResumeTarget(null);
      setAttempt((a) => a + 1);
    } catch (err) {
      if (isExpectedAuthCancellation(err)) return;
      if (err instanceof ApiError && err.status === 401) expire();
      else setError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleStop() {
    if (!stopTarget) return;
    setBusy(true);
    setError("");
    try {
      await stopRoutine(stopTarget, stopKeepOpen, csrf, capability);
      setNotice(t("routines.stoppedNotice", { title: stopTarget.title }));
      setStopTarget(null);
      setAttempt((a) => a + 1);
    } catch (err) {
      if (isExpectedAuthCancellation(err)) return;
      if (err instanceof ApiError && err.status === 401) expire();
      else setError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const toggleState = (targetState: RoutineState) => {
    setStateFilter((prev) => {
      const next = prev.includes(targetState)
        ? prev.filter((s) => s !== targetState)
        : [...prev, targetState];
      return next.length > 0 ? next : [targetState];
    });
  };

  if (!supportsRoutines)
    return (
      <PageFrame
        className="schedule-workspace routines-workspace activity-page"
        titleId="routines-title"
        eyebrow={activityEyebrow}
        title={t("routines.title")}
        description={t("routines.description")}
      >
        <p className="notice" role="status">
          {t("routines.needsUpdate")}
        </p>
      </PageFrame>
    );

  return (
    <PageFrame
      className="schedule-workspace routines-workspace activity-page"
      titleId="routines-title"
      eyebrow={activityEyebrow}
      title={t("routines.title")}
      description={t("routines.description")}
      tools={
        <div className="routines-toolbar">
          <div
            className="segmented-control"
            role="group"
            aria-label={t("routines.groupBy")}
          >
            {(["activity", "place"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={groupMode === mode}
                onClick={() => {
                  setGroupMode(mode);
                }}
              >
                {mode === "activity"
                  ? t("routines.groupByActivity")
                  : t("routines.groupByPlace")}
              </button>
            ))}
          </div>
          <div className="routines-search">
            <input
              type="search"
              value={q}
              maxLength={200}
              placeholder={t("routines.searchPlaceholder")}
              aria-label={t("routines.searchPlaceholder")}
              onChange={(e) => {
                setQ(e.target.value);
              }}
            />
          </div>
          <div
            className="routines-state-chips"
            role="group"
            aria-label={t("routines.stateFilter")}
          >
            {(["active", "paused", "ended"] as const).map((s) => {
              const active = stateFilter.includes(s);
              const label =
                s === "active"
                  ? t("routines.stateActive")
                  : s === "paused"
                    ? t("routines.statePaused")
                    : t("routines.stateEnded");
              return (
                <button
                  key={s}
                  type="button"
                  className={`schedule-chip-btn${active ? " schedule-chip-btn--active" : ""}`}
                  aria-pressed={active}
                  onClick={() => {
                    toggleState(s);
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {owner && !lookOnly && (
            <button
              type="button"
              className="button--primary"
              onClick={() => {
                setError("");
                setDialog({
                  action: "create",
                  item: null,
                  target: null,
                  defaultRepeats: true,
                });
              }}
            >
              {t("routines.newRoutine")}
            </button>
          )}
        </div>
      }
    >
      {lookOnly && (
        <p className="schedule-row-context" role="status">
          {t("routines.offlineReadOnly")}
        </p>
      )}
      {notice && (
        <div className="schedule-feedback-banner" role="status">
          <span>{notice}</span>
        </div>
      )}
      {error && !dialog && !resumeTarget && !stopTarget && (
        <div role="alert" className="schedule-dialog-error">
          <p>{error}</p>
        </div>
      )}
      {loadError ? (
        <div role="alert">
          <p>{t("routines.loadError")}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((a) => a + 1);
            }}
          >
            {t("routines.retry")}
          </button>
        </div>
      ) : !page ? (
        <LoadingRegion label={t("routines.loading")}>
          <TimelineSkeleton />
        </LoadingRegion>
      ) : grouped.length === 0 ? (
        <div className="schedule-list-empty" role="status">
          <p>
            {q.trim() ? t("routines.emptyFiltered") : t("routines.emptyTitle")}
          </p>
          {!q.trim() && <p>{t("routines.emptyBody")}</p>}
          {owner && !lookOnly && !q.trim() && (
            <button
              type="button"
              className="button--primary"
              onClick={() => {
                setError("");
                setDialog({
                  action: "create",
                  item: null,
                  target: null,
                  defaultRepeats: true,
                });
              }}
            >
              {t("routines.newRoutine")}
            </button>
          )}
        </div>
      ) : (
        grouped.map(([heading, items]) => (
          <section
            key={heading}
            className="schedule-group"
            aria-label={heading}
          >
            <div className="schedule-group__header">
              <h2>{heading}</h2>
              <span className="schedule-group__count">
                {String(items.length)}
              </span>
            </div>
            <ol className="schedule-list">
              {items.map((routine) => (
                <li
                  key={routine.id}
                  ref={routine.id === asked ? askedRow : undefined}
                  tabIndex={routine.id === asked ? -1 : undefined}
                  className={
                    routine.id === asked ? "routine-row--asked" : undefined
                  }
                >
                  <div className="routine-row">
                    <span
                      className="schedule-row__kind-icon"
                      aria-hidden="true"
                    >
                      <Icon name={activityIcons[routine.activity_kind]} />
                    </span>
                    <div className="routine-row__body">
                      <div className="schedule-row__headline">
                        <strong>{routine.title}</strong>
                        {routine.target && (
                          <a
                            className="schedule-row__target"
                            href={targetHref(routine.target)}
                          >
                            <ScheduleTargetLabel target={routine.target} />
                          </a>
                        )}
                        {routine.state !== "active" && (
                          <StatusBadge>
                            {routine.state === "paused"
                              ? t("routines.statePaused")
                              : t("routines.stateEnded")}
                          </StatusBadge>
                        )}
                      </div>
                      <p className="schedule-row__meta">
                        <span className="schedule-row__rhythm">
                          <Icon name="repeat" />
                          <span>{formatRoutineRhythm(routine)}</span>
                        </span>
                        <span>
                          {routine.last_done_on
                            ? t("routines.lastDone", {
                                date: formatShortDay(routine.last_done_on, {
                                  yearIfDifferentFrom: today,
                                }),
                              })
                            : t("routines.neverDone")}
                        </span>
                        <span>
                          {routine.next_activity
                            ? t("routines.nextDue", {
                                date: formatShortDay(
                                  routine.next_activity.due_on,
                                  { weekday: true, yearIfDifferentFrom: today },
                                ),
                              })
                            : t("routines.noNext")}
                        </span>
                      </p>
                    </div>
                    <div className="routine-row__actions">
                      {owner && !lookOnly && routine.state === "active" && (
                        <button
                          type="button"
                          className="button--secondary"
                          disabled={busy}
                          onClick={() => {
                            void handlePause(routine);
                          }}
                        >
                          {t("routines.pause")}
                        </button>
                      )}
                      {owner && !lookOnly && routine.state === "paused" && (
                        <button
                          type="button"
                          className="button--secondary"
                          disabled={busy}
                          onClick={() => {
                            setError("");
                            setResumeTarget(routine);
                            setResumeDate(today);
                          }}
                        >
                          {t("routines.resume")}
                        </button>
                      )}
                      <OverflowMenu
                        label="⋯"
                        ariaLabel={t("scheduleActivityRow.actionsFor", {
                          title: routine.title,
                        })}
                      >
                        <nav className="schedule-row-menu">
                          {owner && !lookOnly && routine.next_activity && (
                            <ActionButton
                              icon="edit"
                              type="button"
                              onClick={() => {
                                if (routine.next_activity) {
                                  setError("");
                                  setDialog({
                                    action: "edit",
                                    item: routine.next_activity,
                                    target: routine.next_activity.target,
                                  });
                                }
                              }}
                            >
                              {t("routines.edit")}
                            </ActionButton>
                          )}
                          {owner && !lookOnly && routine.state !== "ended" && (
                            <button
                              type="button"
                              className="schedule-cancel-action"
                              onClick={() => {
                                setError("");
                                setStopTarget(routine);
                                setStopKeepOpen(false);
                              }}
                            >
                              {t("routines.stopRepeating")}
                            </button>
                          )}
                          <a
                            className="schedule-row-menu__link"
                            href={`#/schedule?routine_id=${encodeURIComponent(routine.id)}&status=planned&status=completed&status=cancelled`}
                          >
                            {t("routines.showHistory")}
                          </a>
                        </nav>
                      </OverflowMenu>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ))
      )}
      {page && !loadError && page.items.length < page.total && (
        <button
          type="button"
          className="button--secondary"
          onClick={() => {
            setPages(Math.ceil(page.items.length / PAGE) + 1);
          }}
        >
          {t("routines.showMore")}
        </button>
      )}

      {dialog && (
        <ActivityDialog
          key={`${dialog.action}:${dialog.item?.id ?? "new"}`}
          dialog={dialog}
          busy={busy}
          error={error}
          owner={owner}
          growingSeasonMonths={growingSeasonMonths}
          onClose={() => {
            setDialog(null);
            setError("");
          }}
          onReload={() => {
            setAttempt((a) => a + 1);
          }}
          onTransition={() => {
            // Routines screen only creates/edits routines.
          }}
          onSave={(payload) => {
            setBusy(true);
            setError("");
            void writeActivity(
              dialog.item?.id ?? null,
              payload,
              csrf,
              capability,
            )
              .then(() => {
                setDialog(null);
                setAttempt((a) => a + 1);
              })
              .catch((err: unknown) => {
                if (isExpectedAuthCancellation(err)) return;
                if (err instanceof ApiError && err.status === 401) expire();
                else setError(apiErrorMessage(err));
              })
              .finally(() => {
                setBusy(false);
              });
          }}
        />
      )}

      {resumeTarget && (
        <TaskDialog
          title={t("routines.resumeTitle", { title: resumeTarget.title })}
          className="schedule-postpone-dialog"
          dismissOnBackdrop
          onClose={() => {
            if (busy) return;
            setResumeTarget(null);
            setError("");
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleResume();
            }}
          >
            <h3>{t("routines.resumeTitle", { title: resumeTarget.title })}</h3>
            {error && (
              <p role="alert" className="schedule-dialog-error">
                {error}
              </p>
            )}
            <label className="field">
              {t("routines.resumeNextDate")}
              <input
                type="date"
                required
                value={resumeDate}
                onChange={(e) => {
                  setResumeDate(e.target.value);
                }}
              />
            </label>
            <FormActions>
              <button
                type="button"
                className="button--secondary"
                disabled={busy}
                onClick={() => {
                  setResumeTarget(null);
                  setError("");
                }}
              >
                {t("scheduleScreen.cancel")}
              </button>
              <button type="submit" disabled={busy || !resumeDate}>
                {t("routines.resumeConfirm")}
              </button>
            </FormActions>
          </form>
        </TaskDialog>
      )}

      {stopTarget && (
        <TaskDialog
          title={t("routines.stopTitle", { title: stopTarget.title })}
          className="schedule-postpone-dialog"
          dismissOnBackdrop
          onClose={() => {
            if (busy) return;
            setStopTarget(null);
            setError("");
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleStop();
            }}
          >
            <h3>{t("routines.stopTitle", { title: stopTarget.title })}</h3>
            {error && (
              <p role="alert" className="schedule-dialog-error">
                {error}
              </p>
            )}
            {stopTarget.next_activity && (
              <label className="schedule-check">
                <input
                  type="checkbox"
                  checked={stopKeepOpen}
                  onChange={(e) => {
                    setStopKeepOpen(e.currentTarget.checked);
                  }}
                />
                <span>{t("routines.stopKeepCheckbox")}</span>
              </label>
            )}
            <FormActions>
              <button
                type="button"
                className="button--secondary"
                disabled={busy}
                onClick={() => {
                  setStopTarget(null);
                  setError("");
                }}
              >
                {t("scheduleScreen.cancel")}
              </button>
              <button type="submit" className="button--danger" disabled={busy}>
                {t("routines.stopConfirm")}
              </button>
            </FormActions>
          </form>
        </TaskDialog>
      )}
    </PageFrame>
  );
}
