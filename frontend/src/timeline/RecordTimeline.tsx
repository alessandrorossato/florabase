import { useCanWrite } from "../auth/useCanWrite";
import { useEffect, useId, useState, type ReactNode } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { type EventResponse, type EventTargetKind } from "../events/api";
import { useJournalReader } from "../events/journalReader";
import {
  eventLabels,
  eventSourceLabel,
  formatPartialDate,
} from "../events/eventData";
import { ActionIcon } from "../components/ActionIcon";
import { activityIcons, eventIcons } from "../events/eventIcons";
import { formatRoutineRhythm } from "../schedule/recurrence";
import { historyHash } from "../history/state";
import { listSchedule, type SchedulePage } from "../schedule/api";
import {
  defaultState,
  localDay,
  scheduleHash,
  type TargetKind,
} from "../schedule/state";
import {
  almanacWindow,
  dayPosition,
  partialMark,
  precisionGroups,
  dueLabel,
} from "./almanac";
import "./record-timeline.css";
import { getT } from "../i18n";
import { timelineCatalog } from "../i18n/catalogs/timeline";
const t = getT(timelineCatalog);

type Loaded<T> =
  { key: string; status: "ready"; value: T } | { key: string; status: "error" };
type Lane<T> = { status: "loading" } | Loaded<T>;

function laneFor<T>(result: Loaded<T> | null, key: string): Lane<T> {
  return result?.key === key ? result : { status: "loading" };
}

/** The record's next three planned activities; refetched when the local day changes. */
function usePlanned(kind: TargetKind, id: string, day: string) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Loaded<SchedulePage> | null>(null);
  const key = JSON.stringify([kind, id, day, attempt]);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listSchedule(
      { ...defaultState, target_kind: [kind], target_id: id },
      0,
      3,
      capability,
      controller.signal,
    )
      .then((value) => {
        if (!controller.signal.aborted)
          setResult({ key, status: "ready", value });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setResult({ key, status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [kind, id, key, authorized, capability, sessionExpired]);
  return [
    laneFor(result, key),
    () => {
      setAttempt((value) => value + 1);
    },
  ] as const;
}

/** A Plant's or Plant group's Journal, latest first as the API orders it. */
function useJournal(target: EventTargetKind | undefined, id: string) {
  const auth = useAuth();
  const reader = useJournalReader();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Loaded<EventResponse[]> | null>(null);
  const key = JSON.stringify([target, id, attempt]);
  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    // Inside a record view the Journal tab reuses this response (JournalScope).
    void reader
      .read(target, id)
      .then((value) => {
        if (!controller.signal.aborted)
          setResult({ key, status: "ready", value });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401)
          auth.sessionExpired();
        else setResult({ key, status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [target, id, key, auth, reader]);
  return [
    laneFor(result, key),
    () => {
      if (target) reader.invalidate(target, id);
      setAttempt((value) => value + 1);
    },
  ] as const;
}

/**
 * The Almanac's first line: the next planned activity with when it is due, or that nothing
 * is planned, with a way to plan something.
 */
export function NextUp({
  item,
  today,
  scheduleHref,
  scheduleLabel = t("recordTimeline.scheduleActivity"),
  emptyText = t("recordTimeline.nothingPlanned"),
  loading = false,
}: {
  item?: {
    id: string;
    title: string;
    due_on: string;
    overdue?: boolean;
  } | null;
  today?: string;
  scheduleHref?: string | null;
  scheduleLabel?: string;
  emptyText?: string;
  loading?: boolean;
}) {
  return (
    <p className="record-timeline__next">
      <span className="record-timeline__next-label">
        {t("recordTimeline.nextUp")}
      </span>{" "}
      {loading ? (
        // The Planned lane below announces loading; this line stays quiet.
        <span>{t("recordTimeline.loading")}</span>
      ) : item && today ? (
        <>
          {/* Plain text: the Planned list below links the same activity. */}
          <strong>{item.title}</strong>
          <span aria-hidden="true"> · </span>
          <span
            className={
              item.overdue
                ? "record-timeline__next-due record-timeline__next-due--overdue"
                : "record-timeline__next-due"
            }
          >
            {dueLabel(item.due_on, today)}
          </span>
        </>
      ) : (
        <>
          {emptyText}
          {scheduleHref && (
            <>
              <span aria-hidden="true"> · </span>
              <a href={scheduleHref}>{scheduleLabel}</a>
            </>
          )}
        </>
      )}
    </p>
  );
}

/**
 * One record's timeline, kept honest by lane: Planned work comes from the Schedule and is
 * never shown as done; Recorded entries come from the Journal with the date precision that
 * was recorded. System history (edits, operations) stays in the Journal's Everything scope.
 */
export function RecordTimeline({
  kind,
  id,
  current = true,
  journal,
  recordedElsewhere,
  className = "",
}: {
  kind: TargetKind;
  id: string;
  /** Inactive records can still show plans but cannot gain new ones. */
  current?: boolean;
  /** Plants and Plant groups: the record's Journal, and how to open its tab. */
  journal?: { target: EventTargetKind; href: string; onOpen?: () => void };
  /** Other records: where their recorded observations are kept instead. */
  recordedElsewhere?: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  const canPlan = useCanWrite() && current;
  const [day, setDay] = useState(localDay);
  useEffect(() => {
    // Overdue is derived from today's date; check the calendar locally, no polling.
    const timer = window.setInterval(() => {
      setDay(localDay());
    }, 30000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  const [planned, retryPlanned] = usePlanned(kind, id, day);
  const [recorded, retryRecorded] = useJournal(journal?.target, id);
  const href = scheduleHash({
    ...defaultState,
    target_kind: [kind],
    target_id: id,
  });
  const history =
    kind === "botanical_identity"
      ? null
      : kind === "location"
        ? "#/history"
        : historyHash({ q: "", category: [], subject_kind: [kind], year: "" });

  const events = recorded.status === "ready" ? recorded.value : [];
  const shown = events.slice(0, 3);
  const plans = planned.status === "ready" ? planned.value.items : [];
  const today = planned.status === "ready" ? planned.value.today : day;
  const range = almanacWindow(
    events.map((event) => event.occurred_on),
    plans.map((item) => item.due_on),
    today,
  );
  const undated = events.filter((event) => !event.occurred_on).length;
  // With very little dated history an axis is mostly empty rule; the lists alone are clearer.
  const dated = events.length - undated + plans.length;
  const showAxis = range !== null && dated >= 3 && range.months.length >= 2;
  const span = range ? range.end - range.start + 1 : 1;
  const todayLeft = range ? dayPosition(range, today) : null;
  return (
    <section
      className={`record-timeline ${className}`}
      aria-labelledby={titleId}
    >
      <h3 id={titleId}>{t("recordTimeline.almanac")}</h3>
      {planned.status !== "error" && (
        <NextUp
          loading={planned.status !== "ready"}
          item={plans[0] ?? null}
          today={today}
          scheduleHref={
            canPlan
              ? `${href}${href.includes("?") ? "&" : "?"}action=create`
              : null
          }
        />
      )}
      {range && showAxis && (
        // A visual summary only; the lists below carry every entry and its precision.
        <div className="almanac-axis" aria-hidden="true">
          {range.months.map((month, index) => (
            <span
              key={month.key}
              className="almanac-axis__month"
              style={{ left: `${String((index / span) * 100)}%` }}
            >
              {month.label}
              {index === 0 || month.label === "Jan"
                ? ` ${String(month.year)}`
                : ""}
            </span>
          ))}
          {todayLeft !== null && (
            <span
              className="almanac-axis__today"
              style={{ left: `${String(todayLeft)}%` }}
            />
          )}
          {events.map((event) => {
            const mark = event.occurred_on
              ? partialMark(range, event.occurred_on)
              : null;
            if (!mark) return null;
            return mark.kind === "day" ? (
              <span
                key={event.id}
                className="almanac-axis__dot"
                style={{ left: `${String(mark.left)}%` }}
              />
            ) : (
              <span
                key={event.id}
                className="almanac-axis__span"
                style={{
                  left: `${String(mark.left)}%`,
                  width: `${String(mark.width)}%`,
                }}
              />
            );
          })}
          {plans.map((item) => {
            const left = dayPosition(range, item.due_on);
            return left === null ? null : (
              <span
                key={item.id}
                className={`almanac-axis__plan${item.overdue ? " almanac-axis__plan--overdue" : ""}`}
                style={{ left: `${String(left)}%` }}
              />
            );
          })}
        </div>
      )}
      {showAxis && undated > 0 && (
        <p className="record-timeline__note almanac-undated">
          {undated === 1
            ? t("recordTimeline.n1JournalEntryHasNo")
            : t("recordTimeline.journalEntriesHaveNoRecorded", {
                undated,
              })}
        </p>
      )}
      <div className="record-timeline__lanes">
        <section
          className="record-timeline__lane record-timeline__lane--planned"
          aria-label={t("recordTimeline.planned")}
        >
          <p className="record-timeline__lane-title" aria-hidden="true">
            {t("recordTimeline.planned")}{" "}
            <span>{t("recordTimeline.inScheduleNotYetDone")}</span>
          </p>
          {planned.status === "error" ? (
            <p role="alert" className="record-timeline__note">
              {t("recordTimeline.couldNotLoadScheduledActivities")}{" "}
              <button
                type="button"
                className="button--quiet"
                onClick={retryPlanned}
              >
                {t("recordTimeline.retryActivities")}
              </button>
            </p>
          ) : planned.status !== "ready" ? (
            <p role="status" className="record-timeline__note">
              {t("recordTimeline.loadingActivities")}
            </p>
          ) : planned.value.items.length ? (
            <ol className="record-timeline__list">
              {planned.value.items.map((item) => (
                <li
                  key={item.id}
                  className={
                    item.overdue
                      ? "record-timeline__item record-timeline__item--overdue"
                      : "record-timeline__item"
                  }
                >
                  <ActionIcon
                    name={activityIcons[item.activity_kind]}
                    outlined
                  />
                  <time dateTime={item.due_on}>{item.due_on}</time>
                  <div>
                    <a href={`#/schedule/${item.id}`}>{item.title}</a>
                    <p>
                      {item.overdue
                        ? t("recordTimeline.overdueNotRecordedAsDone")
                        : item.due_on === planned.value.today
                          ? t("recordTimeline.dueToday")
                          : t("recordTimeline.planned")}
                      {item.routine
                        ? ` · ${formatRoutineRhythm(item.routine)}`
                        : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="record-timeline__note">
              {t("recordTimeline.noPlannedActivities")}
            </p>
          )}
          <p className="record-timeline__links">
            <a href={href}>
              {planned.status === "ready" &&
              planned.value.total > planned.value.items.length
                ? t("recordTimeline.viewAllInSchedule", {
                    total: String(planned.value.total),
                  })
                : t("recordTimeline.viewAllInSchedulePlain")}
            </a>
            {canPlan && (
              <a href={`${href}${href.includes("?") ? "&" : "?"}action=create`}>
                {t("recordTimeline.scheduleActivity")}
              </a>
            )}
          </p>
        </section>

        <section
          className="record-timeline__lane record-timeline__lane--recorded"
          aria-label={t("recordTimeline.recorded")}
        >
          <p className="record-timeline__lane-title" aria-hidden="true">
            {t("recordTimeline.recorded")}{" "}
            <span>
              {journal
                ? t("recordTimeline.inTheJournal")
                : t("recordTimeline.observations")}
            </span>
          </p>
          {!journal ? (
            <p className="record-timeline__note">{recordedElsewhere}</p>
          ) : recorded.status === "error" ? (
            <p role="alert" className="record-timeline__note">
              {t("recordTimeline.couldNotLoadJournalEntries")}{" "}
              <button
                type="button"
                className="button--quiet"
                onClick={retryRecorded}
              >
                {t("recordTimeline.retryJournal")}
              </button>
            </p>
          ) : recorded.status !== "ready" ? (
            <p role="status" className="record-timeline__note">
              {t("recordTimeline.loadingJournal")}
            </p>
          ) : recorded.value.length ? (
            precisionGroups(shown).map((group) => (
              <div key={group.heading} className="almanac-group">
                <h4 className="almanac-group__heading">{group.heading}</h4>
                <ol className="record-timeline__list">
                  {group.entries.map((event) => (
                    <li key={event.id} className="record-timeline__item">
                      <ActionIcon name={eventIcons[event.kind]} />
                      {event.occurred_on ? (
                        <time>{formatPartialDate(event.occurred_on)}</time>
                      ) : (
                        <span className="record-timeline__undated">
                          {t("recordTimeline.dateNotRecorded")}
                        </span>
                      )}
                      <div>
                        <strong>{eventLabels[event.kind]}</strong>
                        <p>
                          {eventSourceLabel(event) ??
                            t("recordAlmanac.journal")}
                          {event.notes?.trim()
                            ? ` · ${event.notes.trim()}`
                            : ""}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            ))
          ) : (
            <p className="record-timeline__note">
              {t("recordTimeline.noJournalEntriesYet")}
            </p>
          )}
          {journal && (
            <p className="record-timeline__links">
              <a href={journal.href} onClick={journal.onOpen}>
                {recorded.status === "ready" && recorded.value.length > 3
                  ? t("recordTimeline.openJournalEntries", {
                      length: recorded.value.length,
                    })
                  : t("recordTimeline.openJournal")}
              </a>
            </p>
          )}
        </section>
      </div>
      {history && (
        <p className="record-timeline__footnote">
          {t.rich("recordTimeline.editsAndCollectionOperationsAre", {
            a: (chunks) => <a href={history}>{chunks}</a>,
          })}
        </p>
      )}
    </section>
  );
}
