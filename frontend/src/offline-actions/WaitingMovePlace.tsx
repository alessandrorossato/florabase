import { StatusBadge } from "../components/WorkspaceUI";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import type { MoveKind } from "../move/api";
import { effectiveMoveLocation, useWaitingMoves } from "./useActions";

const t = getT(offlineActionsCatalog);

/**
 * Displays a record's current location link, overlaid with any waiting move and a "Waiting to
 * send" badge without altering the underlying cached copy.
 */
export function RecordLocationLink({
  kind,
  id,
  locationId,
  locationLabel,
  fallbackLabel,
  emptyLabel,
}: {
  kind: MoveKind;
  id: string;
  locationId: string | null;
  locationLabel: string | null;
  fallbackLabel?: string;
  emptyLabel?: string;
}) {
  const waitingMoves = useWaitingMoves();
  const effective = effectiveMoveLocation(
    waitingMoves,
    kind,
    id,
    locationId,
    locationLabel,
  );
  if (!effective.locationId) return emptyLabel ? <>{emptyLabel}</> : null;
  return (
    <>
      <a href={`#/locations/${effective.locationId}`}>
        {effective.locationLabel ?? fallbackLabel ?? effective.locationId}
      </a>
      {effective.waitingStatus === "waiting" && (
        <>
          {" "}
          <StatusBadge>{t("waiting.toSend")}</StatusBadge>
        </>
      )}
    </>
  );
}

/** Inline badge for directory rows when a record has a move waiting to send. */
export function WaitingMoveBadge({
  kind,
  id,
}: {
  kind: MoveKind;
  id: string;
}) {
  const waitingMoves = useWaitingMoves();
  const pending = waitingMoves.get(`${kind}:${id}`);
  if (!pending || pending.status !== "waiting") return null;
  return (
    <>
      {" "}
      <StatusBadge>
        {pending.locationLabel
          ? `${pending.locationLabel} · ${t("waiting.toSend")}`
          : t("waiting.toSend")}
      </StatusBadge>
    </>
  );
}
