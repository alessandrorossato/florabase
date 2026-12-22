import { useEffect, useState } from "react";

import { useAnnounce } from "../components/announcer/context";
import { ActionButton } from "../components/Action";
import { useWhatsNewBlocker } from "../whats-new/deferral";
import { watchForNewRelease } from "./releaseWatcher";
import "./update-notice.css";
import { getT } from "../i18n";
import { pwaCatalog } from "../i18n/catalogs/pwa";
const t = getT(pwaCatalog);

const UPDATE_MESSAGE = t("updateNotice.aNewVersionOfFlorabase");

/**
 * Polite, non-blocking notice shown when the server runs a newer Florabase release than the one
 * loaded in this window. Reloading is always the user's choice so unsaved edits are never lost.
 */
export function UpdateNotice({
  watch = watchForNewRelease,
  reload = () => {
    window.location.reload();
  },
}: {
  watch?: typeof watchForNewRelease;
  reload?: () => void;
}) {
  const [available, setAvailable] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(
    () =>
      watch({
        onUpdateAvailable: () => {
          setAvailable(true);
        },
      }),
    [watch],
  );

  const visible = available && !dismissed;
  useWhatsNewBlocker("pwa-update-notice", visible);

  const announce = useAnnounce();
  useEffect(() => {
    if (visible) announce(UPDATE_MESSAGE);
  }, [announce, visible]);

  return (
    <>
      {visible && (
        <aside
          className="pwa-update-notice"
          aria-label={t("updateNotice.florabaseUpdate")}
        >
          <p>{UPDATE_MESSAGE}</p>
          <div className="pwa-update-notice__actions">
            <ActionButton onClick={reload}>
              {t("updateNotice.reloadNow")}
            </ActionButton>
            <ActionButton
              variant="quiet"
              onClick={() => {
                setDismissed(true);
              }}
            >
              {t("updateNotice.later")}
            </ActionButton>
          </div>
        </aside>
      )}
    </>
  );
}
