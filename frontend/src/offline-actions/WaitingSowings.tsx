import { useLookOnly } from "../components/lookOnly";
import {
  DirectoryRecordContent,
  DirectoryRecords,
  DirectoryRow,
  DirectoryTrigger,
} from "../components/DirectoryPage";
import { StatusBadge } from "../components/WorkspaceUI";
import type { ActionOutboxEntry } from "../field-capture/outbox/types";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import { RecordVisual } from "../photos/RecordVisual";
import { describeAction } from "./describe";

const t = getT(offlineActionsCatalog);

/**
 * New sowings that the list below does not have yet. A waiting one has no record, so nothing can
 * be done with it here: it opens "Waiting to send". A sent one opens its record.
 */
export function WaitingSowings({
  entries,
}: {
  entries: readonly ActionOutboxEntry[];
}) {
  const lookOnly = useLookOnly();
  if (entries.length === 0) return null;
  return (
    <DirectoryRecords view="list" label={t("sowing.list")}>
      {entries.map((entry) => {
        const { id, label, status, result } = entry;
        const content = (
          <DirectoryRecordContent
            visual={<RecordVisual kind="sowing" label={label} compact />}
            name={label}
            secondary={describeAction(entry)}
            status={
              <StatusBadge>
                {t(
                  status === "sent"
                    ? "waiting.sent"
                    : status === "needs_attention"
                      ? "waiting.attention"
                      : "waiting.toSend",
                )}
              </StatusBadge>
            }
          />
        );
        const sentId = status === "sent" ? result?.sowing_id : null;
        return (
          <DirectoryRow key={id}>
            {status === "sent" && (lookOnly || !sentId) ? (
              // This device has no copy of the record yet.
              <div className="ui-directory-trigger">{content}</div>
            ) : (
              <DirectoryTrigger
                href={sentId ? `#/sowings/${sentId}` : "#/field-capture/outbox"}
              >
                {content}
              </DirectoryTrigger>
            )}
          </DirectoryRow>
        );
      })}
    </DirectoryRecords>
  );
}
