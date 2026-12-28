import { eventKindLabels } from "../events/eventKindLabels";
import { formatPartialDate } from "../events/eventData";
import type { ActionOutboxEntry } from "../field-capture/outbox/types";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import type { PartialDate } from "../seed-lots/api";
import type {
  GerminationAddAction,
  JournalEntryAction,
  OfflineAction,
  SowingCreateAction,
} from "./api";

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

function sowingQuantity(
  quantity: SowingCreateAction["sowing"]["quantity"],
): string | null {
  if (!quantity) return null;
  const about = quantity.is_approximate ? "~" : "";
  return quantity.kind === "seed_count"
    ? t("card.sowingSeeds", { about, count: Number(quantity.value) })
    : `${about}${String(quantity.value)} ${quantity.unit ?? "g"}`;
}

export function describeCount(action: GerminationAddAction): string {
  const count = action.newly_germinated_count;
  const date = formatPartialDate(dayOf(action.observed_on));
  return typeof action.expected_existing_count === "number"
    ? t("card.germinationAddedTo", {
        count,
        existing: action.expected_existing_count,
        date,
      })
    : t("card.germinationCount", { count, date });
}

export function describeAction(entry: ActionOutboxEntry): string {
  const { action } = entry.payload;
  if (action.type === "move") {
    const items = t("card.moveItems", { count: action.targets.length });
    const date = formatPartialDate(action.occurred_on);
    return [
      entry.destinationLabel
        ? t("card.moveTo", { place: entry.destinationLabel })
        : null,
      t("card.moveSummary", { items, date }),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (action.type === "sowing_create") {
    return [
      entry.sourceLabel
        ? t("card.sowingFrom", { source: entry.sourceLabel })
        : null,
      sowingQuantity(action.sowing.quantity),
      entry.destinationLabel
        ? t("card.sowingIn", { place: entry.destinationLabel })
        : null,
      action.sowing.sowing_date
        ? formatPartialDate(action.sowing.sowing_date)
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (action.type === "germination_add") {
    return describeCount(action);
  }
  const entryLine = entryOf(action);
  const line = entryLine
    ? t("card.kindAndDate", {
        kind: eventKindLabels[entryLine.kind],
        date: formatPartialDate(entryLine.occurredOn),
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
