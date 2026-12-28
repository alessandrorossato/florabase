import { StatusBadge } from "../components/WorkspaceUI";
import { formatPartialDate } from "../events/eventData";
import { eventKindLabels } from "../events/eventKindLabels";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import type { OfflineAction } from "./api";
import { entryOf } from "./describe";
import { useActionsToDraw } from "./useActions";

const t = getT(offlineActionsCatalog);

function isAbout(
  action: OfflineAction,
  kind: "plant" | "plant_group",
  id: string,
): boolean {
  if (action.type === "journal_entry")
    return action.target_kind === kind && action.target_id === id;
  if (action.type === "care")
    return action.records.some((row) => row.kind === kind && row.id === id);
  if (action.type === "schedule_complete")
    return action.seen_target?.kind === kind && action.seen_target.id === id;
  return false;
}

/** Journal entries of this record that are on this device and not in the list below them yet. */
export function WaitingJournalEntries({
  kind,
  id,
  shownIds,
}: {
  kind: "plant" | "plant_group";
  id: string;
  /** Entries the list already has: an entry is never drawn twice. */
  shownIds: ReadonlySet<string>;
}) {
  const waiting = useActionsToDraw().filter(
    ({ payload, result }) =>
      isAbout(payload.action, kind, id) &&
      !result?.event_ids.some((event) => shownIds.has(event)) &&
      !result?.skipped.some((row) => row.id === id) &&
      !result?.entry_not_saved,
  );
  const rows = waiting.flatMap(({ id: key, payload, status }) => {
    const entry = entryOf(payload.action);
    return entry ? [{ key, status, ...entry }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <ul className="event-timeline" aria-label={t("waiting.list")}>
      {rows.map((row) => (
        <li key={row.key} className="event-item">
          <article className="event-card">
            <div className="event-card-heading">
              <div>
                <h5>{eventKindLabels[row.kind]}</h5>
                <time>{formatPartialDate(row.occurredOn)}</time>{" "}
                {row.status === "needs_attention" ? (
                  <a href="#/field-capture/outbox">{t("waiting.attention")}</a>
                ) : (
                  <StatusBadge>
                    {row.status === "sent"
                      ? t("waiting.sent")
                      : t("waiting.toSend")}
                  </StatusBadge>
                )}
              </div>
            </div>
            {row.notes && <p className="event-notes">{row.notes}</p>}
          </article>
        </li>
      ))}
    </ul>
  );
}
