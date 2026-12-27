import type { ReactNode } from "react";
import { useServerCapability } from "../mobile/capabilities";
import { calendarDate, dayLabel, monthLabel, shiftMonth } from "./calendar";
import { addDaysIso } from "./recurrence";
import { localDay, type ScheduleState } from "./state";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
import { formatDate } from "../i18n/format";
const t = getT(scheduleCatalog);

/** Returns the 7 days shown in the week strip (starting from today by default). */
export function weekStripDays(state: ScheduleState, today: string): string[] {
  const selected =
    state.date || (today.startsWith(state.month) ? today : `${state.month}-01`);
  const endOfCurrentWeek = addDaysIso(today, 6) ?? today;
  const start =
    !state.date && today.startsWith(state.month)
      ? today
      : selected >= today && selected <= endOfCurrentWeek
        ? today
        : selected;
  const base = calendarDate(start);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(base);
    d.setDate(d.getDate() + i);
    return localDay(d);
  }).filter((date) => /^(?!0000)\d{4}-/.test(date));
}

export function ScheduleNavigation({
  state,
  today,
  switcher,
  plannedCounts,
  expectedCounts,
  onChange,
}: {
  state: ScheduleState;
  today: string;
  switcher?: ReactNode;
  plannedCounts?: ReadonlyMap<string, number>;
  expectedCounts?: ReadonlyMap<string, number>;
  onChange: (state: ScheduleState) => void;
}) {
  const supportsRoutines = useServerCapability("schedule-routines");
  const selected =
    state.date || (today.startsWith(state.month) ? today : `${state.month}-01`);
  const month = state.view === "calendar";
  function choose(date: string) {
    onChange({ ...state, date, month: date.slice(0, 7) });
  }
  function shift(delta: number) {
    if (month)
      onChange({ ...state, month: shiftMonth(state.month, delta), date: "" });
    else {
      const date = calendarDate(selected);
      date.setDate(date.getDate() + delta * 7);
      choose(localDay(date));
    }
  }
  const days = supportsRoutines
    ? weekStripDays(state, today)
    : (() => {
        const monday = calendarDate(selected);
        monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
        return Array.from({ length: 7 }, (_, i) => {
          const date = new Date(monday);
          date.setDate(date.getDate() + i);
          return localDay(date);
        }).filter((date) => /^(?!0000)\d{4}-/.test(date));
      })();
  return (
    <nav
      className="schedule-period-bar"
      aria-label={t("scheduleNavigation.planningDates")}
    >
      {!month && supportsRoutines ? (
        <>
          <div className="schedule-strip-row">
            <button
              type="button"
              className="button--quiet schedule-strip-arrow"
              aria-label={t("scheduleNavigation.previous", { value: "week" })}
              disabled={selected <= "0001-01-07"}
              onClick={() => {
                shift(-1);
              }}
            >
              ‹
            </button>
            <div className="schedule-date-strip">
              {days.map((date) => {
                const planned = plannedCounts?.get(date) ?? 0;
                const expected = expectedCounts?.get(date) ?? 0;
                const accessible = t("scheduleScreen.weekDayAccessible", {
                  dayLabel: dayLabel(date),
                  planned,
                  expected,
                });
                return (
                  <button
                    type="button"
                    className="schedule-strip-day"
                    key={date}
                    aria-label={accessible}
                    aria-pressed={state.date === date}
                    aria-current={date === today ? "date" : undefined}
                    onClick={() => {
                      if (state.date === date)
                        onChange({ ...state, date: "" });
                      else choose(date);
                    }}
                  >
                    <span className="schedule-strip-day__top">
                      {date === today
                        ? t("scheduleNavigation.today")
                        : formatDate(calendarDate(date), { weekday: "short" })}
                    </span>
                    <strong className="schedule-strip-day__num">
                      {Number(date.slice(-2))}
                    </strong>
                    <span className="schedule-strip-dots" aria-hidden="true">
                      {Array.from({ length: Math.min(planned, 3) }, (_, i) => (
                        <span
                          key={`p-${String(i)}`}
                          className="schedule-strip-dot schedule-strip-dot--planned"
                        />
                      ))}
                      {Array.from({ length: Math.min(expected, 3) }, (_, i) => (
                        <span
                          key={`e-${String(i)}`}
                          className="schedule-strip-dot schedule-strip-dot--expected"
                        />
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="button--quiet schedule-strip-arrow"
              aria-label={t("scheduleNavigation.next", { value: "week" })}
              disabled={selected >= "9999-12-24"}
              onClick={() => {
                shift(1);
              }}
            >
              ›
            </button>
          </div>
          <div className="schedule-strip-secondary">
            <label className="schedule-jump">
              {t("scheduleNavigation.jumpToDate")}
              <input
                type="date"
                min="0001-01-01"
                max="9999-12-31"
                value={selected}
                onChange={(e) => {
                  if (e.target.validity.valid && e.target.value)
                    choose(e.target.value);
                }}
              />
            </label>
            {state.date && (
              <button
                type="button"
                className="button--quiet"
                onClick={() => {
                  onChange({ ...state, date: "" });
                }}
              >
                {t("scheduleNavigation.allDates")}
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="schedule-view-heading">
            <h2>{monthLabel(state.month)}</h2>
            <div className="actions">
              <button
                type="button"
                className="button--secondary"
                disabled={
                  month ? state.month === "0001-01" : selected <= "0001-01-07"
                }
                onClick={() => {
                  shift(-1);
                }}
              >
                {t("scheduleNavigation.previous", {
                  value: month ? "month" : "week",
                })}
              </button>
              <button
                type="button"
                className="button--secondary"
                onClick={() => {
                  choose(today);
                }}
              >
                {t("scheduleNavigation.today")}
              </button>
              <button
                type="button"
                className="button--secondary"
                disabled={
                  month ? state.month === "9999-12" : selected >= "9999-12-24"
                }
                onClick={() => {
                  shift(1);
                }}
              >
                {t("scheduleNavigation.next", {
                  value: month ? "month" : "week",
                })}
              </button>
              <label className="schedule-jump">
                {t("scheduleNavigation.jumpToDate")}
                <input
                  type="date"
                  min="0001-01-01"
                  max="9999-12-31"
                  value={selected}
                  onChange={(e) => {
                    if (e.target.validity.valid && e.target.value)
                      choose(e.target.value);
                  }}
                />
              </label>
              {!month && state.date && (
                <button
                  type="button"
                  className="button--quiet"
                  onClick={() => {
                    onChange({ ...state, date: "" });
                  }}
                >
                  {t("scheduleNavigation.allDates")}
                </button>
              )}
            </div>
            {switcher}
          </div>
          {!month && (
            <div className="schedule-date-strip">
              {days.map((date) => (
                <button
                  type="button"
                  className="button--secondary"
                  key={date}
                  aria-label={dayLabel(date)}
                  aria-pressed={state.date === date}
                  aria-current={date === today ? "date" : undefined}
                  onClick={() => {
                    choose(date);
                  }}
                >
                  <span>
                    {formatDate(calendarDate(date), {
                      weekday: "short",
                    })}
                  </span>
                  <strong>{Number(date.slice(-2))}</strong>
                  <span>
                    {date === today
                      ? t("scheduleNavigation.today")
                      : formatDate(calendarDate(date), {
                          month: "short",
                        })}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </nav>
  );
}
