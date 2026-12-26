import { SwipeActions } from "../components/SwipeActions";
import { mobileNativeCatalog } from "../i18n/catalogs/mobileNative";
import { ActionButton } from "../components/Action";
import { ScheduleTargetLabel } from "./ScheduleTargetLabel";
import { OverflowMenu } from "../components/ReferenceUI";
import { StatusBadge } from "../components/WorkspaceUI";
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
  const tone = activityTone(item, today);
  const lookOnly = useLookOnly();
  const canQueue = useActionSaver() !== null;
  const done = useCompletionsToDraw().get(item.id);
  const planned = owner && item.status === "planned" && !done;
  const canComplete = planned && (!lookOnly || canQueue);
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
        {/* The distance already says overdue or due today; finished work says its state. */}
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
