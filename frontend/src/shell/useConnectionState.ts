import { useOptionalFieldOutbox } from "../field-capture/outbox/context";
import { getT } from "../i18n";
import { fieldCaptureCatalog } from "../i18n/catalogs/fieldCapture";
import { shellCatalog } from "../i18n/catalogs/shell";

const t = getT(shellCatalog);
const tFieldCapture = getT(fieldCaptureCatalog);

export interface Connection {
  /** "limited": opened without the server, only field capture works. "server": no answer now. */
  problem: "limited" | "server" | null;
  checking: boolean;
  onRetry: () => void;
}

export const outboxHref = "#/field-capture/outbox";

/**
 * How the app is connected and what waits to be sent, for the rail's indicator, the phone's
 * person button and "You and this app".
 */
export function useConnectionState(connection: Connection | undefined) {
  const outbox = useOptionalFieldOutbox();
  const problem = connection?.problem ?? null;
  return {
    offline: problem !== null,
    waiting: outbox?.waitingCount ?? 0,
    sending: outbox?.flushing ?? false,
    /** Why the server does not answer; null while it does. */
    problemText:
      problem === null
        ? null
        : problem === "limited"
          ? tFieldCapture("fieldCaptureOutbox.offlineBanner")
          : t("app.florabaseCannotCurrentlyReachIts"),
    /** Said when the captures waiting need the owner to sign in again. */
    pausedText: outbox?.pausedForAuth
      ? tFieldCapture("fieldCaptureOutbox.authPaused")
      : null,
  };
}
