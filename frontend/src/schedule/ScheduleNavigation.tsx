import type { ReactNode } from "react";
import { calendarDate, dayLabel, monthLabel, shiftMonth } from "./calendar";
import { localDay, type ScheduleState } from "./state";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
import { formatDate } from "../i18n/format";
const t = getT(scheduleCatalog);

export function ScheduleNavigation({
  state,
  today,
  switcher,
  onChange,
}: {
  state: ScheduleState;
  today: string;
  switcher: ReactNode;
  onChange: (state: ScheduleState) => void;
}) {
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
  const monday = calendarDate(selected);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(monday);
    date.setDate(date.getDate() + i);
    return localDay(date);
  }).filter((date) => /^(?!0000)\d{4}-/.test(date));
  return (
    <>
      <nav
        className="schedule-period-bar"
        aria-label={t("scheduleNavigation.planningDates")}
      >
        {/* One compact row: period, navigation and the Agenda/Calendar toggle. */}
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
      </nav>
    </>
  );
}
