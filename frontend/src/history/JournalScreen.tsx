import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  activeCsrfToken,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { useCanWrite } from "../auth/useCanWrite";
import { ActionLink } from "../components/Action";
import { ActionIcon } from "../components/ActionIcon";
import { ConfirmDialog } from "../components/ConfirmDialog";
import type { ActiveDirectoryFilter } from "../components/DirectoryTools";
import { Icon } from "../components/Icon";
import { PageFrame } from "../components/PageFrame";
import { WriteOnly } from "../components/WriteOnly";
import { LoadingRegion, TimelineSkeleton } from "../components/async/Skeleton";
import { useLookOnly } from "../components/lookOnly";
import {
  bulkCareKeptReasonLabels,
  undoBulkCare,
  type BulkCareKeptEvent,
} from "../bulk/careApi";
import { ActivityChoices } from "../events/ActivityFilters";
import { ActivityTools } from "../events/ActivityTools";
import { EventDialog, EventEntryDialog } from "../events/EventEntryDialog";
import { eventDeleteErrorMessage } from "../events/eventErrors";
import {
  activityEyebrow,
  activityPageTitles,
} from "../events/activityPageMeta";
import {
  deleteEvent,
  getEvent,
  type EventKind,
  type EventResponse,
  type EventTargetKind,
} from "../events/api";
import { entryLabels } from "../events/eventData";
import { eventIcons } from "../events/eventIcons";
import { eventKindLabels } from "../events/eventKindLabels";
import { selectionLabel } from "../events/filterSelection";
import { OutboxStatusStrip } from "../field-capture/outbox/OutboxStatusStrip";
import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";
import { historyCatalog } from "../i18n/catalogs/history";
import { listLocations, type LocationResponse } from "../locations/api";
import { useServerCapability } from "../mobile/capabilities";
import { useActionSaver } from "../offline-actions/useActions";
import { SavedViews } from "../saved-views/SavedViews";
import { getHistory, type HistoryEntry, type HistoryResponse } from "./api";
import {
  JournalCareGroup,
  JournalEntry,
  type JournalEntryActions,
} from "./JournalEntry";
import {
  dayGroups,
  groupDayEntries,
  type CareGroupRow,
} from "./journalPresentation";
import {
  clearedFilters,
  hasActiveDateFilter,
  isJournalHash,
  journalHash,
  journalParams,
  readJournalState,
  savedJournalState,
  withScope,
  type DatePreset,
  type JournalScope,
  type JournalState,
} from "./journalState";
import { categoryLabels, subjectLabels } from "./state";
import "../events/activity.css";
import "./journal.css";

const t = getT(historyCatalog);
const tEvents = getT(eventsCatalog);

const scopeLabels: Record<JournalScope, string> = {
  diary: t("journalScreen.diary"),
  all: t("journalScreen.everything"),
};

interface Result {
  state: JournalState;
  offset: number;
  attempt: number;
  data: HistoryResponse | null;
}

type EditDialogState =
  | { status: "loading"; entry: HistoryEntry }
  | {
      status: "ready";
      entry: HistoryEntry;
      event: EventResponse;
      locations: LocationResponse[];
    }
  | { status: "error"; entry: HistoryEntry };

interface JournalNotice {
  tone: "success" | "error";
  message: string;
  kept?: BulkCareKeptEvent[];
}

function dateFilterChipValue(state: JournalState): string | null {
  if (state.year) return state.year;
  switch (state.datePreset) {
    case "all":
      return null;
    case "this_month":
      return t("dates.thisMonth");
    case "last_3_months":
      return t("dates.last3Months");
    case "this_year":
      return t("dates.thisYear");
    case "custom":
      if (state.from && state.to)
        return t("dates.rangeSummary", { from: state.from, to: state.to });
      if (state.from) return t("dates.fromSummary", { from: state.from });
      if (state.to) return t("dates.toSummary", { to: state.to });
      return null;
  }
}

/**
 * The Journal: the operator's own entries (Diary) or everything recorded across the
 * collection, as one timeline by day.
 */
export function JournalScreen() {
  const auth = useAuth();
  const lookOnly = useLookOnly();
  const canWrite = useCanWrite() && !lookOnly;
  const saveAction = useActionSaver();
  const canAdd = canWrite || (lookOnly && saveAction !== null);
  const hasFieldCapture = useServerCapability("field-capture");
  const hasDates = useServerCapability("history-dates");
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const csrfToken = isPresentationRetainedState(auth.state)
    ? activeCsrfToken(auth.state)
    : null;

  const [requested, setState] = useState(readJournalState);
  // An older server ignores the dates and would show every entry as if it matched.
  const state = useMemo<JournalState>(
    () =>
      hasDates
        ? requested
        : { ...requested, datePreset: "all", from: "", to: "" },
    [hasDates, requested],
  );
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [notice, setNotice] = useState<JournalNotice | null>(null);

  const [editState, setEditState] = useState<EditDialogState | null>(null);
  const [deleting, setDeleting] = useState<HistoryEntry | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [undoing, setUndoing] = useState<{
    batchId: string;
    group: CareGroupRow;
  } | null>(null);
  const [undoPending, setUndoPending] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);

  const triggersRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusKeyRef = useRef<string | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const removedRef = useRef(false);
  const editAbortRef = useRef<AbortController | null>(null);

  const registerTrigger = useCallback(
    (key: string, button: HTMLButtonElement | null) => {
      if (button) triggersRef.current.set(key, button);
      else triggersRef.current.delete(key);
    },
    [],
  );

  const show = useCallback((next: JournalState) => {
    setState(next);
    setOffset(0);
  }, []);

  useEffect(() => {
    const sync = () => {
      if (isJournalHash(window.location.hash)) show(readJournalState());
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [show]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getHistory(journalParams(state), offset, capability, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted)
          setResult({ state, offset, attempt, data });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setResult({ state, offset, attempt, data: null });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, state, offset, attempt, sessionExpired]);

  useEffect(() => {
    return () => {
      editAbortRef.current?.abort();
    };
  }, []);

  const restoreFocusToKey = useCallback((key: string | null) => {
    if (!key) return;
    requestAnimationFrame(() => {
      triggersRef.current.get(key)?.focus();
    });
  }, []);

  // Restore focus to the edited entry's action button once the refreshed list renders.
  useEffect(() => {
    if (
      pendingFocusKeyRef.current &&
      result?.attempt === attempt &&
      result.offset === offset &&
      !editState
    ) {
      const key = pendingFocusKeyRef.current;
      pendingFocusKeyRef.current = null;
      restoreFocusToKey(key);
    }
  }, [result, attempt, offset, editState, restoreFocusToKey]);

  // The removed row took its focused menu button with it: continue from the message.
  useEffect(() => {
    if (!removedRef.current || result?.attempt !== attempt) return;
    removedRef.current = false;
    if (!document.activeElement || document.activeElement === document.body)
      noticeRef.current?.focus();
  }, [result, attempt]);

  function update(next: JournalState, typing = false) {
    const hash = journalHash(next);
    if (window.location.hash !== hash) {
      if (typing) window.history.replaceState(null, "", hash);
      else window.history.pushState(null, "", hash);
    }
    show(next);
  }

  function handleDateSelectChange(value: string) {
    if (value.startsWith("year:")) return;
    const preset = value as DatePreset;
    if (preset === "custom") {
      update({ ...state, year: "", datePreset: "custom" }, true);
    } else {
      update({ ...state, year: "", datePreset: preset, from: "", to: "" });
    }
  }

  const openEdit = useCallback(
    (entry: HistoryEntry) => {
      editAbortRef.current?.abort();
      const controller = new AbortController();
      editAbortRef.current = controller;
      pendingFocusKeyRef.current = entry.key;
      setNotice(null);
      setEditState({ status: "loading", entry });
      const needsLocations = entry.subtype === "movement";
      void Promise.all([
        getEvent(entry.source_id, capability, controller.signal),
        needsLocations
          ? listLocations(capability, controller.signal)
          : Promise.resolve([] as LocationResponse[]),
      ])
        .then(([event, locations]) => {
          if (!controller.signal.aborted) {
            setEditState({ status: "ready", entry, event, locations });
          }
        })
        .catch((failure: unknown) => {
          if (controller.signal.aborted || isExpectedAuthCancellation(failure))
            return;
          if (failure instanceof ApiError && failure.status === 401) {
            setEditState(null);
            sessionExpired();
          } else {
            setEditState({ status: "error", entry });
          }
        });
    },
    [capability, sessionExpired],
  );

  const openDelete = useCallback((entry: HistoryEntry) => {
    setDeleteError(null);
    setNotice(null);
    setDeleting(entry);
  }, []);

  const openUndoBatch = useCallback((batchId: string, group: CareGroupRow) => {
    setUndoError(null);
    setNotice(null);
    setUndoing({ batchId, group });
  }, []);

  async function confirmDelete() {
    if (!deleting || deletePending || !csrfToken) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await deleteEvent(deleting.source_id, csrfToken, capability);
      setDeleting(null);
      setDeletePending(false);
      setNotice({ tone: "success", message: t("entry.deleted") });
      removedRef.current = true;
      setAttempt((value) => value + 1);
    } catch (error: unknown) {
      setDeletePending(false);
      if (isExpectedAuthCancellation(error) || isDemoReadOnlyError(error))
        return;
      if (error instanceof ApiError && error.status === 401) {
        setDeleting(null);
        sessionExpired();
        return;
      }
      setDeleteError(eventDeleteErrorMessage(error));
    }
  }

  async function confirmUndoBatch() {
    if (!undoing || undoPending || !csrfToken) return;
    setUndoPending(true);
    setUndoError(null);
    try {
      const summary = await undoBulkCare(
        undoing.batchId,
        csrfToken,
        capability,
      );
      setUndoing(null);
      setUndoPending(false);
      const message =
        summary.kept_count === 0
          ? t("group.undoDone", { deleted: summary.deleted_count })
          : summary.deleted_count > 0
            ? t("group.undoPartial", {
                deleted: summary.deleted_count,
                kept: summary.kept_count,
              })
            : t("group.undoNone", { kept: summary.kept_count });
      setNotice({
        tone: summary.deleted_count > 0 ? "success" : "error",
        message,
        kept: summary.kept.length ? summary.kept : undefined,
      });
      removedRef.current = true;
      setAttempt((value) => value + 1);
    } catch (error: unknown) {
      setUndoPending(false);
      if (isExpectedAuthCancellation(error) || isDemoReadOnlyError(error))
        return;
      if (error instanceof ApiError && error.status === 401) {
        setUndoing(null);
        sessionExpired();
        return;
      }
      setUndoError(t("group.undoFailed"));
    }
  }

  const entryActions: JournalEntryActions = useMemo(
    () => ({
      canWrite,
      onEdit: openEdit,
      onDelete: openDelete,
      registerTrigger,
    }),
    [canWrite, openEdit, openDelete, registerTrigger],
  );

  const loading =
    result?.state !== state ||
    result.offset !== offset ||
    result.attempt !== attempt;
  // While a search, filter or refresh is being applied the previous entries stay in place;
  // the other list or another page starts from its own placeholder.
  const comparable =
    result?.state.scope === state.scope && result.offset === offset;
  const data = comparable ? result.data : null;
  const failed = !loading && !data;
  const groups = useMemo(
    () =>
      dayGroups(data?.items ?? []).map((group) => ({
        ...group,
        rows: groupDayEntries(group.entries),
      })),
    [data],
  );
  const narrowed =
    Object.keys(savedJournalState(state) ?? {}).length > 0 ||
    hasActiveDateFilter(state);

  const dateChip = dateFilterChipValue(state);
  const dateFilterItem: ActiveDirectoryFilter[] = dateChip
    ? [
        {
          label: state.year ? t("journalScreen.year") : t("dates.label"),
          value: dateChip,
          onRemove: () => {
            update({
              ...state,
              year: "",
              datePreset: "all",
              from: "",
              to: "",
            });
          },
        },
      ]
    : [];

  const activeFilters: ActiveDirectoryFilter[] =
    state.scope === "diary"
      ? [
          ...(state.category.length
            ? [
                {
                  label: t("journalScreen.entryType"),
                  value: selectionLabel(state.category, entryLabels),
                  onRemove: () => {
                    update({ ...state, category: [] });
                  },
                },
              ]
            : []),
          ...dateFilterItem,
        ]
      : [
          ...(state.category.length
            ? [
                {
                  label: t("journalScreen.factType"),
                  value: selectionLabel(state.category, categoryLabels),
                  onRemove: () => {
                    update({ ...state, category: [] });
                  },
                },
              ]
            : []),
          ...(state.subject_kind.length
            ? [
                {
                  label: t("journalScreen.itemType"),
                  value: selectionLabel(state.subject_kind, subjectLabels),
                  onRemove: () => {
                    update({ ...state, subject_kind: [] });
                  },
                },
              ]
            : []),
          ...dateFilterItem,
        ];

  const dateSelectValue = state.year ? `year:${state.year}` : state.datePreset;

  return (
    <PageFrame
      titleId="journal-title"
      className="activity-page journal-page"
      eyebrow={activityEyebrow}
      title={activityPageTitles.Journal}
      description={t("journalScreen.description")}
      tools={
        <ActivityTools
          name="Journal"
          leading={
            <div
              className="segmented-control"
              role="group"
              aria-label={t("journalScreen.show")}
            >
              {(["diary", "all"] as const).map((scope) => (
                <button
                  key={scope}
                  type="button"
                  aria-pressed={state.scope === scope}
                  onClick={() => {
                    if (scope !== state.scope) update(withScope(state, scope));
                  }}
                >
                  {scopeLabels[scope]}
                </button>
              ))}
            </div>
          }
          primaryAction={
            <WriteOnly>
              <ActionLink
                variant="primary"
                icon="add"
                href="#/record?flow=journal"
              >
                {t("journalScreen.addEntry")}
              </ActionLink>
            </WriteOnly>
          }
          query={state.q}
          onSearch={(q) => {
            update({ ...state, q }, true);
          }}
          resetFilters={() => {
            update(clearedFilters(state));
          }}
          savedViews={
            <SavedViews
              key={state.scope}
              surface={state.scope === "diary" ? "events" : "history"}
              state={savedJournalState(state)}
            />
          }
          activeFilters={activeFilters}
        >
          {state.scope === "diary" ? (
            <ActivityChoices
              title={t("journalScreen.entryType")}
              labels={entryLabels}
              selected={state.category}
              onChange={(category) => {
                update({ ...state, category });
              }}
            />
          ) : (
            <>
              <ActivityChoices
                title={t("journalScreen.factType")}
                labels={categoryLabels}
                selected={state.category}
                onChange={(category) => {
                  update({ ...state, category });
                }}
              />
              <ActivityChoices
                title={t("journalScreen.itemType")}
                labels={subjectLabels}
                selected={state.subject_kind}
                onChange={(subject_kind) => {
                  update({ ...state, subject_kind });
                }}
              />
              <YearField
                year={state.year}
                onChange={(year) => {
                  update(
                    {
                      ...state,
                      year,
                      ...(year ? { datePreset: "all", from: "", to: "" } : {}),
                    },
                    true,
                  );
                }}
              />
            </>
          )}
        </ActivityTools>
      }
    >
      {canAdd && (
        <div
          className="journal-quick-line"
          role="region"
          aria-label={t("quickLine.label")}
        >
          <span className="journal-quick-line__prompt">
            <Icon name="journal" />
            <span>{t("quickLine.prompt")}</span>
          </span>
          <div className="journal-quick-line__actions">
            <a
              className="button-link button--secondary journal-quick-line__action"
              href="#/record?flow=journal&kind=observation"
            >
              <ActionIcon name={eventIcons.observation} />
              <span>{t("quickLine.note")}</span>
            </a>
            <a
              className="button-link button--secondary journal-quick-line__action"
              href="#/record?flow=journal&kind=watering"
            >
              <ActionIcon name={eventIcons.watering} />
              <span>{t("quickLine.watered")}</span>
            </a>
            <a
              className="button-link button--secondary journal-quick-line__action"
              href="#/record?flow=journal&kind=feeding"
            >
              <ActionIcon name={eventIcons.feeding} />
              <span>{t("quickLine.fertilized")}</span>
            </a>
            <a
              className="button-link button--secondary journal-quick-line__action"
              href="#/record?flow=journal&kind=repotting"
            >
              <ActionIcon name={eventIcons.repotting} />
              <span>{t("quickLine.repotted")}</span>
            </a>
            {hasFieldCapture && (
              <a
                className="button-link button--secondary journal-quick-line__action"
                href="#/field-capture"
              >
                <ActionIcon name="camera" />
                <span>{t("quickLine.photo")}</span>
              </a>
            )}
          </div>
        </div>
      )}

      <div className="journal-bar">
        <div className="journal-bar__controls">
          {hasDates && (
            <div className="journal-dates">
              <label className="sr-only" htmlFor="journal-date-preset">
                {t("dates.label")}
              </label>
              <select
                id="journal-date-preset"
                aria-label={t("dates.label")}
                value={dateSelectValue}
                onChange={(event) => {
                  handleDateSelectChange(event.currentTarget.value);
                }}
              >
                <option value="all">{t("dates.all")}</option>
                <option value="this_month">{t("dates.thisMonth")}</option>
                <option value="last_3_months">{t("dates.last3Months")}</option>
                <option value="this_year">{t("dates.thisYear")}</option>
                <option value="custom">{t("dates.custom")}</option>
                {state.year && (
                  <option value={`year:${state.year}`}>
                    {t("dates.yearOption", { year: state.year })}
                  </option>
                )}
              </select>
              {state.datePreset === "custom" && !state.year && (
                <div className="journal-dates__range">
                  <label className="journal-dates__field">
                    <span>{t("dates.from")}</span>
                    <input
                      type="date"
                      aria-label={t("dates.from")}
                      value={state.from}
                      onChange={(event) => {
                        update(
                          {
                            ...state,
                            datePreset: "custom",
                            from: event.currentTarget.value,
                          },
                          true,
                        );
                      }}
                    />
                  </label>
                  <label className="journal-dates__field">
                    <span>{t("dates.to")}</span>
                    <input
                      type="date"
                      aria-label={t("dates.to")}
                      value={state.to}
                      onChange={(event) => {
                        update(
                          {
                            ...state,
                            datePreset: "custom",
                            to: event.currentTarget.value,
                          },
                          true,
                        );
                      }}
                    />
                  </label>
                </div>
              )}
            </div>
          )}
        </div>
        {data && (
          <p
            className="directory-results"
            aria-label={t("journalScreen.entriesResults")}
          >
            {data.total !== data.items.length
              ? t("journalScreen.entriesOfTotal", {
                  shown: String(data.items.length),
                  total: data.total,
                })
              : t("journalScreen.entriesCount", { count: data.total })}
          </p>
        )}
      </div>

      {notice && (
        <div
          ref={noticeRef}
          tabIndex={-1}
          className={`notice notice--${notice.tone} journal-notice`}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          <p>{notice.message}</p>
          {notice.kept && notice.kept.length > 0 && (
            <ul className="journal-notice__kept">
              {notice.kept.map((item) => (
                <li key={item.id}>
                  {item.label}: {bulkCareKeptReasonLabels[item.reason]}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <OutboxStatusStrip compact />
      {loading && !data && (
        <LoadingRegion label={t("journalScreen.loading")}>
          <TimelineSkeleton />
        </LoadingRegion>
      )}
      {failed && (
        <div className="notice notice--error" role="alert">
          <p>{t("journalScreen.couldNotLoad")}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            {t("journalScreen.retry")}
          </button>
        </div>
      )}
      {data && (
        <div aria-busy={loading || undefined}>
          {groups.length ? (
            <div className="journal-days">
              {groups.map((group) => (
                <section key={group.key} aria-labelledby={`day-${group.key}`}>
                  <h2 id={`day-${group.key}`}>{group.heading}</h2>
                  <ol>
                    {group.rows.map((row) =>
                      row.type === "care_group" ? (
                        <JournalCareGroup
                          key={row.key}
                          group={row}
                          actions={entryActions}
                          onUndoBatch={openUndoBatch}
                        />
                      ) : (
                        <JournalEntry
                          key={row.entry.key}
                          entry={row.entry}
                          actions={entryActions}
                        />
                      ),
                    )}
                  </ol>
                </section>
              ))}
            </div>
          ) : narrowed || data.total ? (
            <p className="empty-state" role="status">
              {data.total
                ? t("journalScreen.noEntriesOnThisPage")
                : t("journalScreen.noMatches")}
            </p>
          ) : (
            <div className="empty-state">
              <p>
                {t.rich("journalScreen.noEntriesYet", {
                  a: (chunks) => <a href="#/plants">{chunks}</a>,
                  a2: (chunks) => <a href="#/plants?type=group">{chunks}</a>,
                })}
              </p>
            </div>
          )}
          {(offset > 0 || offset + data.items.length < data.total) && (
            <nav
              className="actions history-pagination"
              aria-label={t("journalScreen.pages")}
            >
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => {
                  setOffset(Math.max(0, offset - data.limit));
                }}
              >
                {t("journalScreen.newer")}
              </button>
              <span>
                {t("journalScreen.page", {
                  value: String(Math.floor(offset / data.limit) + 1),
                })}
              </span>
              <button
                type="button"
                disabled={offset + data.items.length >= data.total}
                onClick={() => {
                  setOffset(offset + data.limit);
                }}
              >
                {t("journalScreen.older")}
              </button>
            </nav>
          )}
        </div>
      )}

      {editState?.status === "loading" && (
        <EventDialog
          title={tEvents("eventJournal.editEntry")}
          onClose={() => {
            editAbortRef.current?.abort();
            const key = editState.entry.key;
            setEditState(null);
            restoreFocusToKey(key);
          }}
        >
          <p role="status">{t("entry.loadingForEdit")}</p>
        </EventDialog>
      )}
      {editState?.status === "error" && (
        <EventDialog
          title={tEvents("eventJournal.editEntry")}
          onClose={() => {
            const key = editState.entry.key;
            setEditState(null);
            restoreFocusToKey(key);
          }}
        >
          <div className="notice notice--error" role="alert">
            <p>{t("entry.couldNotLoadForEdit")}</p>
          </div>
          <div className="actions">
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                const key = editState.entry.key;
                setEditState(null);
                restoreFocusToKey(key);
              }}
            >
              {tEvents("eventJournal.close")}
            </button>
            <button
              type="button"
              onClick={() => {
                openEdit(editState.entry);
              }}
            >
              {t("journalScreen.retry")}
            </button>
          </div>
        </EventDialog>
      )}
      {editState?.status === "ready" && (
        <EventEntryDialog
          key={editState.event.id}
          editor={editState.event}
          targetKind={
            editState.entry.primary.kind === "plant"
              ? ("plant" satisfies EventTargetKind)
              : ("group" satisfies EventTargetKind)
          }
          targetId={editState.entry.primary.id}
          targetLabel={editState.entry.primary.label}
          locations={editState.locations}
          onSaved={() => {
            setEditState(null);
            setNotice({ tone: "success", message: t("entry.saved") });
            setAttempt((value) => value + 1);
          }}
          onClose={() => {
            const key = editState.entry.key;
            setEditState(null);
            restoreFocusToKey(key);
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title={tEvents("eventJournal.deleteEntry", {
            value:
              (eventKindLabels as Partial<Record<EventKind, string>>)[
                deleting.subtype as EventKind
              ] ?? deleting.title,
          })}
          description={tEvents("eventJournal.deletingThisEntryRemovesIt")}
          confirmLabel={tEvents("eventJournal.deleteEntryPlain")}
          pendingLabel={tEvents("eventJournal.deleting")}
          cancelLabel={tEvents("eventJournal.cancel")}
          pending={deletePending}
          error={deleteError}
          onConfirm={() => {
            void confirmDelete();
          }}
          onClose={() => {
            setDeleting(null);
            setDeleteError(null);
          }}
        />
      )}

      {undoing && (
        <ConfirmDialog
          title={t("group.undoConfirmTitle")}
          description={t("group.undoConfirmDescription")}
          confirmLabel={t("group.undoConfirmAction")}
          pendingLabel={t("group.undoing")}
          cancelLabel={tEvents("eventJournal.cancel")}
          pending={undoPending}
          error={undoError}
          onConfirm={() => {
            void confirmUndoBatch();
          }}
          onClose={() => {
            setUndoing(null);
            setUndoError(null);
          }}
        />
      )}
    </PageFrame>
  );
}

function YearField({
  year,
  onChange,
}: {
  year: string;
  onChange: (year: string) => void;
}) {
  const [value, setValue] = useState(year);
  const [known, setKnown] = useState(year);
  if (year !== known) {
    // Changed elsewhere (a cleared filter, Back, a saved view), not by typing here.
    setKnown(year);
    if (Number(value) !== Number(year)) setValue(year);
  }
  const invalid = Boolean(
    value && (!/^\d{1,4}$/.test(value) || Number(value) < 1),
  );
  return (
    <div className="field activity-year-field">
      <label htmlFor="journal-year">{t("journalScreen.year")}</label>
      <input
        id="journal-year"
        inputMode="numeric"
        value={value}
        maxLength={4}
        aria-invalid={invalid}
        aria-describedby="journal-year-help"
        onChange={(event) => {
          const next = event.target.value;
          setValue(next);
          if (!next || (/^\d{1,4}$/.test(next) && Number(next) >= 1))
            onChange(next ? String(Number(next)) : "");
        }}
      />
      <span id="journal-year-help" role={invalid ? "alert" : undefined}>
        {invalid
          ? t("journalScreen.enterAYearFrom1")
          : t("journalScreen.leaveEmptyForEveryYear")}
      </span>
    </div>
  );
}
