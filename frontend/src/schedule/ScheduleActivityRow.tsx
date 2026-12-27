import { SwipeActions } from "../components/SwipeActions";
import { mobileNativeCatalog } from "../i18n/catalogs/mobileNative";
import { ActionButton } from "../components/Action";
import { Icon } from "../components/Icon";
import { ScheduleTargetLabel } from "./ScheduleTargetLabel";
import { OverflowMenu } from "../components/ReferenceUI";
import { StatusBadge } from "../components/WorkspaceUI";
import { ActionIcon } from "../components/ActionIcon";
import { activityIcons } from "../events/eventIcons";
import { useServerCapability } from "../mobile/capabilities";
import type { Activity } from "./api";
import {
  addDaysIso,
  formatRoutineRhythm,
  formatShortDay,
  nextOccurrence,
} from "./recurrence";
import {
  activityAge,
  activityLabels,
  activityState,
  activityTone,
  formatDueInWords,
  localDay,
  targetHref,
  targetLabels,
} from "./state";
import { useLookOnly } from "../components/lookOnly";
import {
  useActionSaver,
  useCompletionsToDraw,
} from "../offline-actions/useActions";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
const t = getT(scheduleCatalog);
const tNative = getT(mobileNativeCatalog);
const tOffline = getT(offlineActionsCatalog);

export type ActivityAction =
  | "inspect"
  | "edit"
  | "complete"
  | "quick_done"
  | "postpone_pick"
  | "skip"
  | "cancel";

export function ScheduleActivityRow({
  item,
  owner,
  onAction,
  onPostponeDate,
  today = localDay(),
}: {
  item: Activity;
  owner: boolean;
  today?: string;
  onAction: (action: ActivityAction, item: Activity) => void;
  onPostponeDate?: (item: Activity, dueOn: string) => void;
}) {
  const supportsRoutines = useServerCapability("schedule-routines");
  const tone = activityTone(item, today);
  const lookOnly = useLookOnly();
  const canQueue = useActionSaver() !== null;
  const done = useCompletionsToDraw().get(item.id);
  const planned = owner && item.status === "planned" && !done;
  const canComplete = planned && (!lookOnly || canQueue);

  if (!supportsRoutines) {
    // Legacy beta.19 server layout
    return (
      <div className="schedule-row" data-tone={tone}>
        <div>
          <ActionIcon
            name={activityIcons[item.activity_kind]}
            outlined={item.status !== "completed"}
          />
          <button
            type="button"
            className="link-button schedule-title"
            onClick={() => {
              onAction("inspect", item);
            }}
          >
            {item.title}
          </button>
          <p className="schedule-row__facts">
            <span>{activityLabels[item.activity_kind]}</span>
            {item.target ? (
              <>
                {" · "}
                <a href={targetHref(item.target)}>
                  <ScheduleTargetLabel target={item.target} />
                </a>
                {` · ${targetLabels[item.target.kind]}`}
                {item.target.lifecycle &&
                  item.target.lifecycle !== "active" &&
                  ` (${item.target.lifecycle})`}
              </>
            ) : (
              ` · ${t("scheduleActivityRow.wholeCollection")}`
            )}
          </p>
          {item.notes && (
            <p className="schedule-notes">
              {item.notes.length > 160
                ? `${item.notes.slice(0, 160)}…`
                : item.notes}
            </p>
          )}
          {item.linked_event_id && item.target && (
            <a href={`${targetHref(item.target)}?tab=events`}>
              {t("scheduleActivityRow.linkedJournalEntry")}
            </a>
          )}
          {item.status === "completed" && !item.linked_event_id && (
            <p className="schedule-row-context">
              {t("scheduleActivityRow.completedWithoutAJournalEntry")}
            </p>
          )}
        </div>
        <div className="schedule-row__due">
          <time dateTime={item.due_on}>{item.due_on}</time>
          <StatusBadge attention={tone === "overdue" && !done}>
            {done && item.status === "planned"
              ? tOffline(done === "sent" ? "waiting.doneSent" : "waiting.done")
              : (activityAge(item, today) ?? activityState(item, today))}
          </StatusBadge>
        </div>
        {canComplete && (
          <SwipeActions
            label={item.title}
            actions={[
              {
                label: tNative("rowActions.complete"),
                icon: "check",
                onSelect: () => {
                  onAction("complete", item);
                },
              },
            ]}
          />
        )}
        {canComplete && (
          <div className="schedule-row-actions">
            <button
              type="button"
              className="button--secondary"
              aria-label={t("scheduleActivityRow.completeNamed", {
                title: item.title,
              })}
              onClick={() => {
                onAction("complete", item);
              }}
            >
              {t("scheduleActivityRow.complete")}
            </button>
            {!lookOnly && (
              <OverflowMenu
                label="⋯"
                ariaLabel={t("scheduleActivityRow.actionsFor", {
                  title: item.title,
                })}
              >
                <nav
                  className="schedule-row-menu"
                  aria-label={t("scheduleActivityRow.activityActionsFor", {
                    title: item.title,
                  })}
                >
                  <ActionButton
                    icon="edit"
                    type="button"
                    onClick={() => {
                      onAction("edit", item);
                    }}
                  >
                    {t("scheduleActivityRow.editReschedule")}
                  </ActionButton>
                  <button
                    type="button"
                    className="schedule-cancel-action"
                    onClick={() => {
                      onAction("cancel", item);
                    }}
                  >
                    {t("scheduleActivityRow.cancelActivity")}
                  </button>
                </nav>
              </OverflowMenu>
            )}
          </div>
        )}
      </div>
    );
  }

  const tomorrow = addDaysIso(today, 1) ?? today;
  const in3Days = addDaysIso(today, 3) ?? today;
  const nextWeek = addDaysIso(today, 7) ?? today;
  const skipNextDate = item.routine
    ? nextOccurrence({
        every: item.routine.every,
        unit: item.routine.unit,
        counts_from: item.routine.counts_from,
        months: item.routine.months,
        ends_on: item.routine.ends_on,
        anchor_day: item.routine.anchor_day,
        planned_for: item.planned_for ?? item.due_on,
        done_on: item.due_on >= today ? item.due_on : today,
      })
    : null;

  return (
    <div className="schedule-row schedule-row--v2" data-tone={tone}>
      <div className="schedule-row__lead">
        {canComplete ? (
          <button
            type="button"
            className="schedule-done-circle"
            aria-label={t("scheduleActivityRow.doneNamed", {
              title: item.title,
            })}
            onClick={() => {
              onAction("quick_done", item);
            }}
          >
            <Icon name="check" />
          </button>
        ) : (
          <span
            className={`schedule-done-circle schedule-done-circle--static${
              item.status === "completed" || done
                ? " schedule-done-circle--checked"
                : ""
            }`}
            aria-hidden="true"
          >
            {(item.status === "completed" || done) && <Icon name="check" />}
          </span>
        )}
        <ActionIcon
          name={activityIcons[item.activity_kind]}
          outlined={item.status !== "completed"}
        />
      </div>

      <div className="schedule-row__body">
        <div className="schedule-row__headline">
          <button
            type="button"
            className="link-button schedule-title"
            onClick={() => {
              onAction("inspect", item);
            }}
          >
            {item.title}
          </button>
          {item.target && (
            <a className="schedule-row__target" href={targetHref(item.target)}>
              <ScheduleTargetLabel target={item.target} />
              {item.target.lifecycle &&
                item.target.lifecycle !== "active" &&
                ` (${item.target.lifecycle})`}
            </a>
          )}
        </div>
        {(Boolean(item.routine) || Boolean(item.notes)) && (
          <p className="schedule-row__meta">
            {item.routine && (
              <span className="schedule-row__rhythm">
                <Icon name="repeat" />
                <span>{formatRoutineRhythm(item.routine)}</span>
              </span>
            )}
            {item.notes && (
              <span className="schedule-row__note">
                {item.notes.length > 140
                  ? `${item.notes.slice(0, 140)}…`
                  : item.notes}
              </span>
            )}
          </p>
        )}
        {item.linked_event_id && item.target && (
          <a
            className="schedule-row__linked"
            href={`${targetHref(item.target)}?tab=events`}
          >
            {t("scheduleActivityRow.linkedJournalEntry")}
          </a>
        )}
        {item.linked_batch_id && (
          <p className="schedule-row-context">
            {t("scheduleActivityRow.linkedLocationEntries")}
          </p>
        )}
        {item.status === "completed" &&
          !item.linked_event_id &&
          !item.linked_batch_id && (
            <p className="schedule-row-context">
              {t("scheduleActivityRow.completedWithoutAJournalEntry")}
            </p>
          )}
      </div>

      <div className="schedule-row__trail">
        <span
          className={`schedule-row__due-text${tone === "overdue" && !done ? " schedule-row__due-text--late" : ""}`}
        >
          {done && item.status === "planned"
            ? tOffline(done === "sent" ? "waiting.doneSent" : "waiting.done")
            : item.status === "planned"
              ? formatDueInWords(item, today)
              : activityState(item, today)}
        </span>

        {canComplete && !lookOnly && (
          <div className="schedule-row-actions">
            {onPostponeDate && (
              <OverflowMenu
                label={t("scheduleActivityRow.postpone")}
                triggerContent={<Icon name="clock" />}
                ariaLabel={t("scheduleActivityRow.postponeNamed", {
                  title: item.title,
                })}
              >
                <div
                  className="schedule-postpone-menu"
                  role="group"
                  aria-label={t("scheduleActivityRow.postponeTitle", {
                    title: item.title,
                  })}
                >
                  <p className="schedule-postpone-menu__title">
                    {t("scheduleActivityRow.postponeTitle", {
                      title: item.title,
                    })}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onPostponeDate(item, tomorrow);
                    }}
                  >
                    <span>{t("scheduleActivityRow.tomorrow")}</span>
                    <span className="schedule-postpone-menu__hint">
                      {formatShortDay(tomorrow, { weekday: true })}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onPostponeDate(item, in3Days);
                    }}
                  >
                    <span>{t("scheduleActivityRow.in3Days")}</span>
                    <span className="schedule-postpone-menu__hint">
                      {formatShortDay(in3Days, { weekday: true })}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onPostponeDate(item, nextWeek);
                    }}
                  >
                    <span>{t("scheduleActivityRow.nextWeek")}</span>
                    <span className="schedule-postpone-menu__hint">
                      {formatShortDay(nextWeek, { weekday: true })}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onAction("postpone_pick", item);
                    }}
                  >
                    <span>{t("scheduleActivityRow.pickADate")}</span>
                  </button>
                  {item.routine && (
                    <>
                      <hr className="schedule-postpone-menu__sep" />
                      <button
                        type="button"
                        onClick={() => {
                          onAction("skip", item);
                        }}
                      >
                        <span>{t("scheduleActivityRow.skipThisTime")}</span>
                        {skipNextDate && (
                          <span className="schedule-postpone-menu__hint">
                            {t("scheduleActivityRow.skipNext", {
                              date: formatShortDay(skipNextDate, {
                                yearIfDifferentFrom: today,
                              }),
                            })}
                          </span>
                        )}
                      </button>
                    </>
                  )}
                </div>
              </OverflowMenu>
            )}
            <OverflowMenu
              label="⋯"
              ariaLabel={t("scheduleActivityRow.actionsFor", {
                title: item.title,
              })}
            >
              <nav
                className="schedule-row-menu"
                aria-label={t("scheduleActivityRow.activityActionsFor", {
                  title: item.title,
                })}
              >
                <button
                  type="button"
                  onClick={() => {
                    onAction("complete", item);
                  }}
                >
                  {t("scheduleActivityRow.doneOnAnotherDay")}
                </button>
                <ActionButton
                  icon="edit"
                  type="button"
                  onClick={() => {
                    onAction("edit", item);
                  }}
                >
                  {t("scheduleActivityRow.editReschedule")}
                </ActionButton>
                {item.routine && (
                  <a
                    className="schedule-row-menu__link"
                    href={`#/routines?routine=${encodeURIComponent(item.routine.id)}`}
                  >
                    {t("scheduleActivityRow.viewRoutine")}
                  </a>
                )}
                <button
                  type="button"
                  className="schedule-cancel-action"
                  onClick={() => {
                    onAction("cancel", item);
                  }}
                >
                  {t("scheduleActivityRow.cancelActivity")}
                </button>
              </nav>
            </OverflowMenu>
          </div>
        )}
      </div>

      {canComplete && (
        <SwipeActions
          label={item.title}
          actions={[
            {
              label: tNative("rowActions.complete"),
              icon: "check",
              onSelect: () => {
                onAction("quick_done", item);
              },
            },
          ]}
        />
      )}
    </div>
  );
}
