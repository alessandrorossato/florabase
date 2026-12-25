import { SwipeActions } from "../components/SwipeActions";
import { mobileNativeCatalog } from "../i18n/catalogs/mobileNative";
import { ActionButton } from "../components/Action";
import { ScheduleTargetLabel } from "./ScheduleTargetLabel";
import { OverflowMenu } from "../components/ReferenceUI";
import { ActionIcon } from "../components/ActionIcon";
import { activityIcons } from "../events/eventIcons";
import type { Activity } from "./api";
import {
  activityAge,
  activityLabels,
  activityState,
  activityTone,
  localDay,
  targetHref,
  targetLabels,
} from "./state";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
const t = getT(scheduleCatalog);
const tNative = getT(mobileNativeCatalog);

export type ActivityAction = "inspect" | "edit" | "complete" | "cancel";
export function ScheduleActivityRow({
  item,
  owner,
  onAction,
  today = localDay(),
}: {
  item: Activity;
  owner: boolean;
  today?: string;
  onAction: (action: ActivityAction, item: Activity) => void;
}) {
  const age = activityAge(item, today);
  return (
    <div className="schedule-row" data-tone={activityTone(item, today)}>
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
        <p>
          <time dateTime={item.due_on}>{item.due_on}</time> ·{" "}
          {activityLabels[item.activity_kind]} ·{" "}
          <strong>
            {activityState(item, today).replace(
              t("scheduleActivityRow.planned"),
              "",
            )}
          </strong>
          {age && <span className="schedule-age">{age}</span>}
        </p>
        {item.target ? (
          <p>
            {targetLabels[item.target.kind]}:{" "}
            <a href={targetHref(item.target)}>
              <ScheduleTargetLabel target={item.target} />
            </a>
            {item.target.lifecycle &&
              item.target.lifecycle !== "active" &&
              ` (${item.target.lifecycle})`}
          </p>
        ) : (
          <p>{t("scheduleActivityRow.wholeCollection")}</p>
        )}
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
      {owner && item.status === "planned" && (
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
      {owner && item.status === "planned" && (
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
        </div>
      )}
    </div>
  );
}
