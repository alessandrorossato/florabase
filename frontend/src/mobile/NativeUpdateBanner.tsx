import { useState } from "react";

import { ActionButton } from "../components/Action";
import { useWhatsNewBlocker } from "../whats-new/deferral";
import { compareSemver } from "./semver";
import { getT } from "../i18n";
import { mobileCatalog } from "../i18n/catalogs/mobile";
const t = getT(mobileCatalog);

const GITHUB_RELEASES_URL =
  "https://github.com/alessandrorossato/florabase/releases";

export interface NativeUpdateBannerProps {
  serverVersion: string;
  appVersion: string;
}

/**
 * Native-only non-blocking banner shown when the connected Florabase server is
 * newer than the installed Android APK (`server_version > appVersion`).
 * Replaces the web-only `UpdateNotice` (`/release.json` poller).
 */
export function NativeUpdateBanner({
  serverVersion,
  appVersion,
}: NativeUpdateBannerProps) {
  const [dismissed, setDismissed] = useState(false);

  const serverIsNewer = compareSemver(serverVersion, appVersion) === 1;
  const visible = serverIsNewer && !dismissed;
  useWhatsNewBlocker("native-update-banner", visible);

  const message = t("nativeUpdateBanner.yourServerIsRunningFlorabase", {
    serverVersion,
    appVersion,
  });

  return (
    <>
      <p className="native-update-live" role="status">
        {visible ? message : ""}
      </p>
      {visible && (
        <aside
          className="native-update-notice"
          aria-label={t("nativeUpdateBanner.florabaseAppUpdate")}
        >
          <p>{message}</p>
          <div className="native-update-notice__actions">
            <a
              className="button button--primary"
              href={GITHUB_RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("nativeUpdateBanner.githubReleases")}
            </a>
            <ActionButton
              type="button"
              variant="quiet"
              onClick={() => {
                setDismissed(true);
              }}
            >
              {t("nativeUpdateBanner.later")}
            </ActionButton>
          </div>
        </aside>
      )}
    </>
  );
}
