import { eventKindLabels } from "../events/eventKindLabels";
import { formatPartialDate } from "../events/eventData";
import type { ActionOutboxEntry } from "../field-capture/outbox/types";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import type { PartialDate } from "../seed-lots/api";
import type { JournalEntryAction, OfflineAction } from "./api";

const t = getT(offlineActionsCatalog);

export function dayOf(value: string): PartialDate {
  const [year, month, day] = value.split("-").map(Number);
  return { precision: "day", year, month, day };
}

/** The journal line an action adds, or null when it adds none. */
export function entryOf(action: OfflineAction): {
  kind: JournalEntryAction["event"]["kind"];
  occurredOn: PartialDate | null;
  notes: string | null;
} | null {
  if (action.type === "schedule_complete")
    return action.event
      ? {
          kind: action.event.kind,
          occurredOn: dayOf(action.event.occurred_on),
          notes: action.event.notes ?? null,
        }
      : null;
  if (action.type === "care") {
    return {
      kind: action.kind,
      occurredOn: action.occurred_on ?? null,
      notes: action.notes ?? null,
    };
  }
  if (action.type === "journal_entry") {
    return {
      kind: action.event.kind,
      occurredOn: action.event.occurred_on ?? null,
      notes: action.event.notes ?? null,
    };
  }
  return null;
}

export function describeAction({ payload }: ActionOutboxEntry): string {
  const { action } = payload;
  const entry = entryOf(action);
  const line = entry
    ? t("card.kindAndDate", {
        kind: eventKindLabels[entry.kind],
        date: formatPartialDate(entry.occurredOn),
      })
    : null;
  return [
    line,
    action.type === "care"
      ? t("card.records", { count: action.records.length })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The journal entry left over from an activity that could not be completed. */
export function asJournalEntry(action: OfflineAction): OfflineAction | null {
  if (action.type !== "schedule_complete" || !action.event) return null;
  const target = action.seen_target;
  if (target?.kind !== "plant" && target?.kind !== "plant_group") return null;
  return {
    type: "journal_entry",
    target_kind: target.kind,
    target_id: target.id,
    event: {
      kind: action.event.kind,
      occurred_on: dayOf(action.event.occurred_on),
      notes: action.event.notes,
    },
  };
}
