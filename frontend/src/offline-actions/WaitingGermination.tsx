import { StatusBadge } from "../components/WorkspaceUI";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import { describeCount } from "./describe";
import type { WaitingCount } from "./germination";

const t = getT(offlineActionsCatalog);

/** Counts of this sowing on this device that the history does not have yet. */
export function WaitingGermination({
  counts,
}: {
  counts: readonly WaitingCount[];
}) {
  if (counts.length === 0) return null;
  return (
    <ul className="germination-waiting" aria-label={t("germination.list")}>
      {counts.map(({ id, status, action }) => (
        <li key={id}>
          <span>{describeCount(action)}</span>
          {status === "needs_attention" ? (
            <a href="#/field-capture/outbox">{t("waiting.attention")}</a>
          ) : (
            <StatusBadge>
              {t(status === "sent" ? "waiting.sent" : "waiting.toSend")}
            </StatusBadge>
          )}
        </li>
      ))}
    </ul>
  );
}
