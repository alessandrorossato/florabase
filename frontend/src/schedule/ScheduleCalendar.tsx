import { ActionButton } from "../components/Action";
import { ScheduleTargetLabel } from "./ScheduleTargetLabel";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { TaskDialog } from "../components/TaskDialog";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
} from "../components/WorkspaceUI";
import type { Activity, ScheduleExpectedOccurrence, SchedulePage } from "./api";
import { formatRoutineRhythm, formatShortDay } from "./recurrence";
import {
  calendarDate,
  dayLabel,
  monthDays,
  monthLabel,
  shiftMonth,
} from "./calendar";
import {
  ScheduleActivityRow,
  type ActivityAction,
} from "./ScheduleActivityRow";
import {
  activityLabels,
  activityState,
  activityTone,
  type ScheduleState,
} from "./state";
import "./calendar.css";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
const t = getT(scheduleCatalog);

const weekdays = [
  t("scheduleCalendar.monday"),
  t("scheduleCalendar.tuesday"),
  t("scheduleCalendar.wednesday"),
  t("scheduleCalendar.thursday"),
  t("scheduleCalendar.friday"),
  t("scheduleCalendar.saturday"),
  t("scheduleCalendar.sunday"),
];

/** "Water" alone does not say what to water: without its own title, the cell adds the record. */
function cellTitle(
  item: Pick<Activity, "title" | "activity_kind" | "target">,
): string {
  return item.target && item.title === activityLabels[item.activity_kind]
    ? `${item.title} · ${item.target.label}`
    : item.title;
}

export function ScheduleCalendar({
  state,
  viewSwitcher,
  navigation,
  page,
  expected = [],
  error,
  today,
  owner,
  onChange,
  onRetry,
  onAction,
  onPostponeDate,
  onCreate,
  onOpenRoutine,
}: {
  state: ScheduleState;
  viewSwitcher?: ReactNode;
  navigation?: ReactNode;
  page: SchedulePage | null;
  expected?: readonly ScheduleExpectedOccurrence[];
  error: boolean;
  today: string;
  owner: boolean;
  onChange: (state: ScheduleState) => void;
  onRetry: () => void;
  onAction: (action: ActivityAction, item: Activity) => void;
  onPostponeDate?: (item: Activity, dueOn: string) => void;
  onCreate: (day: string) => void;
  onOpenRoutine?: (routineId: string) => void;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Phones (M8 final, D2): the selected day's panel appears only once a day is chosen and
  // can be closed without changing the month, filters or selected date in the address.
  const [dayPanelOpen, setDayPanelOpen] = useState(Boolean(state.date));
  // Each phone selection asks the opened panel to take focus once; opening from the
  // address alone (a reload or shared link) never moves focus.
  const [panelFocusRequest, setPanelFocusRequest] = useState(0);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const month = useRef<HTMLTableElement>(null);
  useEffect(() => {
    const heading = panelHeading.current;
    if (!panelFocusRequest || !heading) return;
    heading.focus({ preventScroll: true });
    const section = heading.closest("section");
    if (section && typeof section.scrollIntoView === "function")
      section.scrollIntoView({
        block: "nearest",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
  }, [panelFocusRequest]);
  const days = monthDays(state.month);
  const selected =
    state.date || (today.startsWith(state.month) ? today : (days[0] ?? ""));
  const byDay = new Map<string, Activity[]>();
  for (const item of page?.items ?? []) {
    const items = byDay.get(item.due_on) ?? [];
    items.push(item);
    byDay.set(item.due_on, items);
  }
  const expectedByDay = new Map<string, ScheduleExpectedOccurrence[]>();
  for (const occ of expected) {
    const list = expectedByDay.get(occ.expected_on) ?? [];
    list.push(occ);
    expectedByDay.set(occ.expected_on, list);
  }
  const routineHref = (routineId: string) =>
    `#/routines?routine=${encodeURIComponent(routineId)}`;
  const leading = (calendarDate(`${state.month}-01`).getDay() + 6) % 7;
  const slots = Array<string | null>(leading).fill(null).concat(days);
  while (slots.length % 7) slots.push(null);
  const weeks = Array.from({ length: slots.length / 7 }, (_, i) =>
    slots.slice(i * 7, i * 7 + 7),
  );
  function select(day: string, forceDrawer = false) {
    onChange({ ...state, date: day });
    if (forceDrawer || !window.matchMedia("(max-width: 48rem)").matches)
      setDrawerOpen(true);
    else {
      setDayPanelOpen(true);
      setPanelFocusRequest((request) => request + 1);
    }
  }
  function closeDayPanel() {
    setDayPanelOpen(false);
    month.current
      ?.querySelector<HTMLButtonElement>(
        `.schedule-day-button[data-day="${selected}"]`,
      )
      ?.focus();
  }
  function navigate(month: string) {
    setDrawerOpen(false);
    setDayPanelOpen(false);
    onChange({ ...state, month, date: "" });
  }
  function detail() {
    const items = byDay.get(selected) ?? [];
    const expectedItems = expectedByDay.get(selected) ?? [];
    return (
      <>
        {owner && (
          <button
            className="button--primary"
            type="button"
            onClick={() => {
              onCreate(selected);
            }}
          >
            {t("scheduleCalendar.addActivity")}
          </button>
        )}
        {error ? (
          <ErrorState onRetry={onRetry}>
            {t("scheduleCalendar.florabaseCouldNotLoadThis")}
          </ErrorState>
        ) : !page ? (
          <LoadingState>
            {t("scheduleCalendar.loadingScheduledActivities")}
          </LoadingState>
        ) : items.length || expectedItems.length ? (
          <>
            {items.length > 0 && (
              <ol className="schedule-list">
                {items.map((item) => (
                  <li key={item.id}>
                    <ScheduleActivityRow
                      item={item}
                      owner={owner}
                      today={today}
                      onAction={onAction}
                      onPostponeDate={onPostponeDate}
                    />
                  </li>
                ))}
              </ol>
            )}
            {expectedItems.length > 0 && (
              <ul className="schedule-expected-list">
                {expectedItems.map((occ) => (
                  <li
                    key={`${occ.routine_id}:${occ.expected_on}`}
                    className="schedule-expected-item"
                  >
                    <div>
                      <strong>{occ.title}</strong>
                      {occ.target && (
                        <span>
                          {" · "}
                          <ScheduleTargetLabel target={occ.target} />
                        </span>
                      )}
                      <p className="schedule-row-context">
                        {t("scheduleScreen.expectedOn", {
                          date: formatShortDay(occ.expected_on, {
                            weekday: true,
                          }),
                          rhythm: formatRoutineRhythm(occ.routine),
                        })}
                      </p>
                    </div>
                    <a
                      className="button-link button--quiet"
                      href={routineHref(occ.routine_id)}
                      onClick={(event) => {
                        if (onOpenRoutine) {
                          event.preventDefault();
                          onOpenRoutine(occ.routine_id);
                        }
                      }}
                    >
                      {t("scheduleScreen.openRoutine")}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <EmptyState>
            {t("scheduleCalendar.noActivitiesMatchTheFilters")}
          </EmptyState>
        )}
      </>
    );
  }
  return (
    <section
      className="schedule-calendar"
      aria-labelledby={navigation === undefined ? "calendar-period" : undefined}
      aria-label={
        navigation === undefined
          ? undefined
          : t("scheduleCalendar.scheduledWork", {
              monthLabel: monthLabel(state.month),
            })
      }
    >
      {navigation ?? (
        <div className="schedule-view-heading">
          <h2 id="calendar-period" aria-live="polite">
            {monthLabel(state.month)}
          </h2>
          <div className="schedule-view-controls">
            {viewSwitcher}
            <nav
              className="schedule-compact-nav"
              aria-label={t("scheduleCalendar.calendarPeriod")}
            >
              <button
                type="button"
                className="button--secondary"
                aria-label={t("scheduleCalendar.previousMonth")}
                disabled={state.month === "0001-01"}
                onClick={() => {
                  navigate(shiftMonth(state.month, -1));
                }}
              >
                <span aria-hidden="true">‹</span>
              </button>
              <button
                type="button"
                className="button--secondary schedule-period-today"
                onClick={() => {
                  setDrawerOpen(false);
                  onChange({ ...state, month: today.slice(0, 7), date: today });
                }}
              >
                {t("scheduleCalendar.today")}
              </button>
              <button
                type="button"
                className="button--secondary"
                aria-label={t("scheduleCalendar.nextMonth")}
                disabled={state.month === "9999-12"}
                onClick={() => {
                  navigate(shiftMonth(state.month, 1));
                }}
              >
                <span aria-hidden="true">›</span>
              </button>
            </nav>
          </div>
        </div>
      )}
      {error ? (
        <ErrorState onRetry={onRetry}>
          {t("scheduleCalendar.florabaseCouldNotLoadCalendar")}
        </ErrorState>
      ) : !page ? (
        <LoadingState>
          {t("scheduleCalendar.loadingScheduledActivities")}
        </LoadingState>
      ) : (
        <>
          <p className="schedule-calendar-summary" role="status">
            {t("scheduleCalendar.activitiesInThisMonth", {
              count: page.items.length,
              value: state.status.length === 1 ? state.status[0] : "scheduled",
            })}
          </p>
          {!page.items.length && (
            <div className="schedule-calendar-empty">
              <EmptyState>
                {t("scheduleCalendar.noActivitiesMatchThisMonth")}
              </EmptyState>
            </div>
          )}
        </>
      )}
      <table
        ref={month}
        className="schedule-month"
        aria-label={t("scheduleCalendar.scheduledWork", {
          monthLabel: monthLabel(state.month),
        })}
        aria-busy={!page && !error}
      >
        <thead>
          <tr>
            {weekdays.map((label) => (
              <th key={label} scope="col">
                <abbr title={label}>{label.slice(0, 3)}</abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, i) => (
            <tr key={i}>
              {week.map((day, j) => {
                const items = day ? (byDay.get(day) ?? []) : [];
                const expectedItems = day ? (expectedByDay.get(day) ?? []) : [];
                const expectedSlots = Math.max(0, 2 - items.length);
                const hidden =
                  Math.max(0, items.length - 2) +
                  Math.max(0, expectedItems.length - expectedSlots);
                return (
                  <td
                    key={day ?? `blank-${String(j)}`}
                    className={`${day === today ? "schedule-day--today " : ""}${day === selected ? "schedule-day--selected " : ""}${items.some((item) => activityTone(item, today) === "overdue") ? "schedule-day--overdue" : ""}`}
                  >
                    {day && (
                      <>
                        <button
                          type="button"
                          className="schedule-day-button"
                          data-day={day}
                          aria-pressed={day === selected}
                          aria-current={day === today ? "date" : undefined}
                          aria-label={`${dayLabel(day)}${day === today ? t("scheduleCalendar.todaySuffix") : ""}${page ? t("scheduleCalendar.activities", { count: items.length, value: state.status.length === 1 ? state.status[0] : "scheduled" }) : ""}${expectedItems.length ? t("scheduleCalendar.expectedCount", { count: expectedItems.length }) : ""}`}
                          onClick={() => {
                            select(day);
                          }}
                        >
                          <time dateTime={day}>{Number(day.slice(-2))}</time>
                          {day === today && (
                            <span className="schedule-day-today">
                              {t("scheduleCalendar.today")}
                            </span>
                          )}
                          {items.length > 0 && (
                            <span
                              className="schedule-day-count"
                              aria-hidden="true"
                            >
                              {items.length}
                            </span>
                          )}
                        </button>
                        <ol className="schedule-cell-items">
                          {items.slice(0, 2).map((item) => (
                            <li key={item.id}>
                              <button
                                type="button"
                                className="schedule-cell-activity"
                                data-tone={activityTone(item, today)}
                                aria-label={`${item.title}, ${activityLabels[item.activity_kind]}, ${item.target?.label ?? t("scheduleCalendar.wholeCollection")}, ${activityState(item, today)}`}
                                onClick={() => {
                                  onAction("inspect", item);
                                }}
                              >
                                <strong>{cellTitle(item)}</strong>
                                <span>
                                  {activityLabels[item.activity_kind]} ·{" "}
                                  {item.target ? (
                                    <ScheduleTargetLabel target={item.target} />
                                  ) : (
                                    t("scheduleCalendar.wholeCollection")
                                  )}
                                </span>
                                {(item.status !== "planned" ||
                                  item.due_on <= today) && (
                                  <StatusBadge attention={item.overdue}>
                                    {activityState(item, today)}
                                  </StatusBadge>
                                )}
                              </button>
                            </li>
                          ))}
                          {expectedItems.slice(0, expectedSlots).map((occ) => (
                            <li
                              key={`exp:${occ.routine_id}:${occ.expected_on}`}
                            >
                              <a
                                href={routineHref(occ.routine_id)}
                                className="schedule-cell-activity schedule-cell-activity--expected"
                                aria-label={`${occ.title}${occ.target ? `, ${occ.target.label}` : ""}. ${t("scheduleScreen.expectedOn", { date: formatShortDay(occ.expected_on, { weekday: true }), rhythm: formatRoutineRhythm(occ.routine) })}`}
                                onClick={(event) => {
                                  if (onOpenRoutine) {
                                    event.preventDefault();
                                    onOpenRoutine(occ.routine_id);
                                  }
                                }}
                              >
                                <strong>{cellTitle(occ)}</strong>
                                <span>{formatRoutineRhythm(occ.routine)}</span>
                              </a>
                            </li>
                          ))}
                        </ol>
                        {hidden > 0 && (
                          <button
                            type="button"
                            className="link-button schedule-day-more"
                            aria-label={t("scheduleCalendar.moreActivitiesOn", {
                              count: hidden,
                              dayLabel: dayLabel(day),
                            })}
                            onClick={() => {
                              select(day, true);
                            }}
                          >
                            {t("scheduleCalendar.more", {
                              value: String(hidden),
                            })}
                          </button>
                        )}
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {dayPanelOpen && (
        <section
          className="schedule-mobile-day"
          aria-label={t("scheduleCalendar.scheduledWorkDayLabel", {
            dayLabel: dayLabel(selected),
          })}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            closeDayPanel();
          }}
        >
          <header className="schedule-mobile-day__header">
            <div>
              <p className="schedule-mobile-day__purpose">
                {t("scheduleCalendar.scheduledWorkPlain")}
              </p>
              <h3 id="schedule-selected-day" ref={panelHeading} tabIndex={-1}>
                {dayLabel(selected)}
              </h3>
            </div>
            <button
              type="button"
              className="button--secondary"
              onClick={closeDayPanel}
            >
              {t("scheduleCalendar.closeDay")}
            </button>
          </header>
          {page && detail()}
        </section>
      )}
      {drawerOpen && (
        <TaskDialog
          title={t("scheduleCalendar.scheduledWorkForDay", {
            dayLabel: dayLabel(selected),
          })}
          className="schedule-day-drawer"
          dismissOnBackdrop
          onClose={() => {
            setDrawerOpen(false);
          }}
        >
          <header className="ui-section-header">
            <h3>{dayLabel(selected)}</h3>
            <ActionButton
              icon="close"
              type="button"
              className="button--secondary"
              onClick={() => {
                setDrawerOpen(false);
              }}
            >
              {t("scheduleCalendar.closeDay")}
            </ActionButton>
          </header>
          <p className="muted">
            {state.status.length === 1
              ? state.status[0][0].toUpperCase() + state.status[0].slice(1)
              : t("scheduleCalendar.scheduled")}{" "}
            {t("scheduleCalendar.workCurrentScheduleFilters")}
          </p>
          {detail()}
        </TaskDialog>
      )}
    </section>
  );
}
