import { useOptionalFieldOutbox } from "./context";
import type { OutboxEntryStatus } from "./types";
import { getT } from "../../i18n";
import { fieldCaptureCatalog } from "../../i18n/catalogs/fieldCapture";
import "./outbox-status-strip.css";

const t = getT(fieldCaptureCatalog);

const STATUS_ORDER: readonly OutboxEntryStatus[] = [
  "needs_attention",
  "sending",
  "photo_pending",
  "pending",
  "sent",
];

function statusLabel(status: OutboxEntryStatus): string {
  switch (status) {
    case "pending":
      return t("fieldCaptureOutbox.statusPending");
    case "sending":
      return t("fieldCaptureOutbox.statusSending");
    case "photo_pending":
      return t("fieldCaptureOutbox.statusPhotoPending");
    case "sent":
      return t("fieldCaptureOutbox.statusSent");
    case "needs_attention":
      return t("fieldCaptureOutbox.statusNeedsAttention");
  }
}

/**
 * MOBILE-UX-001 slice d: shared 5-state Field capture outbox strip subscribing directly to
 * `useOptionalFieldOutbox()` (no duplicate IndexedDB logic). Renders on Field capture, Today
 * and Activity whenever outbox entries exist.
 */
export function OutboxStatusStrip({ compact = false }: { compact?: boolean }) {
  const outbox = useOptionalFieldOutbox();
  if (!outbox || outbox.entries.length === 0) return null;

  const counts: Record<OutboxEntryStatus, number> = {
    pending: 0,
    sending: 0,
    photo_pending: 0,
    sent: 0,
    needs_attention: 0,
  };
  for (const entry of outbox.entries) {
    counts[entry.status] += 1;
  }

  const activeStatuses = STATUS_ORDER.filter((status) => counts[status] > 0);
  if (activeStatuses.length === 0) return null;

  const hasAttention = counts.needs_attention > 0;
  const canSendNow =
    outbox.waitingCount > 0 && !outbox.flushing && !outbox.pausedForAuth;

  return (
    <section
      className={`outbox-strip${compact ? " outbox-strip--compact" : ""}${hasAttention ? " outbox-strip--attention" : ""}`}
      aria-label={t("fieldCaptureOutbox.stripLabel")}
      role="region"
    >
      <div className="outbox-strip__badges" role="list">
        {activeStatuses.map((status) => (
          <span
            key={status}
            role="listitem"
            data-outbox-status={status}
            className={`outbox-strip__badge outbox-strip__badge--${status}`}
          >
            <span className="outbox-strip__count">{counts[status]}</span>{" "}
            <span>{statusLabel(status)}</span>
          </span>
        ))}
      </div>
      <div className="outbox-strip__actions">
        {canSendNow && (
          <button
            type="button"
            className="button--secondary outbox-strip__action"
            onClick={() => {
              void outbox.sendNow();
            }}
          >
            {t("fieldCaptureOutbox.sendNow")}
          </button>
        )}
        <a
          href="#/field-capture/outbox"
          className="button-link button--secondary outbox-strip__action"
        >
          {t("fieldCaptureOutbox.openQueue")}
        </a>
      </div>
    </section>
  );
}
