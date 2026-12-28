import { useEffect, useMemo, useRef, type ReactNode } from "react";

import { AuthContext, useAuth, type AuthContextValue } from "../auth/context";
import { useOfflineCopies } from "../cache/offlineCopies";
import { LookOnlyContext } from "../components/lookOnly";
import { useAnnounce } from "../components/announcer/context";
import { getT } from "../i18n";
import {
  useActionSaver,
  useMaterialActionSaver,
} from "../offline-actions/useActions";
import { mobileNativeCatalog } from "../i18n/catalogs/mobileNative";
import { formatDateTime } from "../i18n/format";
import "./offline-reading.css";

const t = getT(mobileNativeCatalog);

/**
 * OFFLINE-READ-001: while the app is open without its server, the page inside sees a read-only
 * session whose reads come from this device. The real session stays `offline` with its request
 * gate locked for everything else. `demo_readonly` hides the actions a page already hides in the
 * read-only demo; any other write fails like an unreachable server.
 */
export function OfflineReading({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  const auth = useAuth();
  const session = auth.state.status === "offline" ? auth.state.session : null;
  const capability = auth.offlineReading;
  const value = useMemo<AuthContextValue>(
    () =>
      active && session && capability
        ? {
            ...auth,
            capability,
            state: {
              status: "authenticated",
              session: { ...session, demo_readonly: true },
              csrfToken: "",
            },
          }
        : auth,
    [active, auth, capability, session],
  );
  return (
    <LookOnlyContext value={value !== auth}>
      <AuthContext value={value}>{children}</AuthContext>
    </LookOnlyContext>
  );
}

function copyTime(storedAt: number): string {
  const stored = new Date(storedAt);
  return stored.toDateString() === new Date().toDateString()
    ? formatDateTime(stored, { timeStyle: "short" })
    : formatDateTime(stored, { dateStyle: "medium", timeStyle: "short" });
}

/** Says that the page below comes from this device, and how old it is. */
export function OfflineNotice({ onRetry }: { onRetry: () => void }) {
  const { oldest, missing } = useOfflineCopies();
  const offline = useAuth().state.status === "offline";
  const canQueue = useActionSaver() !== null;
  const canQueueMaterial = useMaterialActionSaver() !== null;
  const text =
    oldest !== null
      ? [
          t("offlineNotice.savedCopy", { when: copyTime(oldest) }),
          ...(missing ? [t("offlineNotice.someMissing")] : []),
          ...(offline
            ? [
                t(
                  canQueueMaterial
                    ? "offlineNotice.canAddMaterial"
                    : canQueue
                      ? "offlineNotice.canAdd"
                      : "offlineNotice.lookOnly",
                ),
              ]
            : []),
        ].join(" ")
      : missing
        ? t("offlineNotice.noCopy")
        : null;
  const announce = useAnnounce();
  const said = useRef("");
  useEffect(() => {
    // Back online, the page says less for a moment until its own answer comes: that is no news.
    if (text && !said.current.startsWith(text)) announce(text);
    said.current = text ?? "";
  }, [announce, text]);
  if (!text) return null;
  return (
    <div className="offline-notice">
      <p>{text}</p>
      <button type="button" className="button--secondary" onClick={onRetry}>
        {t("offlineNotice.tryAgain")}
      </button>
    </div>
  );
}
