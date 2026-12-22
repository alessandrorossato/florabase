import { LoadingRegion, TimelineSkeleton } from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { keepAfterFailedRead } from "../components/async/asyncState";
import { DirectoryResults } from "../components/DirectoryResults";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { useEffect, useMemo, useState } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { ActionLink } from "../components/Action";
import { PageFrame } from "../components/PageFrame";
import { OutboxStatusStrip } from "../field-capture/outbox/OutboxStatusStrip";
import "./activity.css";
import { listGlobalEvents, type EventResponse } from "../collection/api";
import { ActivityTools } from "./ActivityTools";
import { activityEyebrow, activityPageTitles } from "./activityPageMeta";
import { ActivityChoices } from "./ActivityFilters";
import { selectionLabel } from "./filterSelection";
import { EventFeed } from "./EventFeed";
import {
  listJournalRootingObservations,
  type JournalRootingObservation,
} from "./api";
import {
  filteredEvents,
  notebookEvents,
  searchJournal,
  rootingStageLabels,
  type EntryCategory,
  entryLabels,
} from "./eventData";
import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";
const t = getT(eventsCatalog);

type State =
  | { status: "loading" }
  | {
      status: "ready";
      events: EventResponse[];
      rooting: JournalRootingObservation[];
      failures?: number;
    }
  | { status: "error" };

export function GlobalEventsScreen() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [state, setState] = useState<State>({ status: "loading" });
  const view = useDirectoryView("events");
  const filter = view.state.category;
  const setFilter = (value: EntryCategory[]) => {
    view.update("category", value);
  };

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void Promise.all([
      listGlobalEvents(capability, controller.signal),
      listJournalRootingObservations(capability, controller.signal),
    ])
      .then(([events, rooting]) => {
        if (!controller.signal.aborted)
          setState({ status: "ready", events, rooting });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setState(keepAfterFailedRead);
      });
    return () => {
      controller.abort();
    };
  }, [attempt, authorized, capability, sessionExpired]);

  const visible = useMemo(
    () =>
      state.status === "ready"
        ? searchJournal(
            filteredEvents(notebookEvents(state.events), filter),
            view.state.q,
          )
        : [],
    [filter, state, view.state.q],
  );

  const visibleRooting =
    state.status === "ready" &&
    (!filter.length || filter.includes("observations"))
      ? state.rooting.filter((entry) => {
          const query = view.state.q.trim().toLowerCase();
          return [
            t("globalEventsScreen.rootingObservation"),
            rootingStageLabels[entry.stage],
            entry.attempt_label ?? t("globalEventsScreen.rootingAttempt"),
            entry.notes,
          ].some((value) => value?.toLowerCase().includes(query));
        })
      : [];
  const visibleCount = visible.length + visibleRooting.length;

  return (
    <PageFrame
      titleId="global-events-title"
      className="activity-page"
      eyebrow={activityEyebrow}
      title={activityPageTitles.Journal}
      description={t("globalEventsScreen.recordCollectionWorkAndKeep")}
      tools={
        <ActivityTools
          name="Journal"
          primaryAction={
            <ActionLink variant="primary" href="#/record?flow=journal">
              {t("globalEventsScreen.record")}
            </ActionLink>
          }
          query={view.state.q}
          onSearch={(q) => {
            view.update("q", q);
          }}
          resetFilters={() => {
            setFilter([]);
          }}
          savedViews={
            <SavedViews
              presentation="dialog"
              surface="events"
              state={view.savedState}
            />
          }
          activeFilters={
            filter.length
              ? [
                  {
                    label: t("globalEventsScreen.entryType"),
                    value: selectionLabel(filter, entryLabels),
                    onRemove: () => {
                      setFilter([]);
                    },
                  },
                ]
              : []
          }
        >
          <ActivityChoices
            title={t("globalEventsScreen.entryType")}
            labels={entryLabels}
            selected={filter}
            onChange={setFilter}
          />
        </ActivityTools>
      }
    >
      <OutboxStatusStrip compact />
      {state.status === "loading" && (
        <LoadingRegion label={t("globalEventsScreen.loadingJournal")}>
          <TimelineSkeleton />
        </LoadingRegion>
      )}
      {state.status === "error" && (
        <div className="notice notice--error" role="alert">
          <p>{t("globalEventsScreen.florabaseCouldNotLoadJournal")}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            {t("globalEventsScreen.retry")}
          </button>
        </div>
      )}
      {state.status === "ready" && (
        <>
          {state.failures && (
            <StaleNotice
              failures={state.failures}
              onRetry={() => {
                setAttempt((value) => value + 1);
              }}
            />
          )}
          <DirectoryResults count={visibleCount} />
          {notebookEvents(state.events).length === 0 &&
          state.rooting.length === 0 ? (
            <div className="empty-state">
              <p>
                {t.rich("globalEventsScreen.noJournalEntriesYetChoose", {
                  a: (chunks) => <a href="#/plants">{chunks}</a>,
                  a2: (chunks) => <a href="#/plants?type=group">{chunks}</a>,
                })}
              </p>
            </div>
          ) : visibleCount === 0 ? (
            <p className="notice" role="status">
              {t("globalEventsScreen.noJournalEntriesMatchThis")}
            </p>
          ) : (
            <EventFeed
              journal
              periods
              events={visible}
              rootingObservations={visibleRooting}
            />
          )}
        </>
      )}
    </PageFrame>
  );
}
