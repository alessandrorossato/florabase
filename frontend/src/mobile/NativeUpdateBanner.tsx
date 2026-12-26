import { useEffect, useState } from "react";

import { useAnnounce } from "../components/announcer/context";
import { ActionButton } from "../components/Action";
import { useWhatsNewBlocker } from "../whats-new/deferral";
import { compareSemver, isSameReleaseSeries } from "./semver";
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
 * Native-only non-blocking banner shown when the connected Florabase server and
 * the installed Android APK have different versions (docs/operate/versioning.md,
 * "Android app and server"). It names the side to update, or says that two
 * release series are not guaranteed to work together.
 * Replaces the web-only `UpdateNotice` (`/release.json` poller).
 */
export function NativeUpdateBanner({
  serverVersion,
  appVersion,
}: NativeUpdateBannerProps) {
  const [dismissed, setDismissed] = useState(false);

  const order = compareSemver(serverVersion, appVersion);
  const visible = order !== null && order !== 0 && !dismissed;
  useWhatsNewBlocker("native-update-banner", visible);

  const versions = { serverVersion, appVersion };
  const [label, message] =
    isSameReleaseSeries(serverVersion, appVersion) === false
      ? [
          t("nativeUpdateBanner.versionCompatibility"),
          t("nativeUpdateBanner.differentReleaseSeries", versions),
        ]
      : order === -1
        ? [
            t("nativeUpdateBanner.florabaseServerUpdate"),
            t("nativeUpdateBanner.thisAppIsNewer", versions),
          ]
        : [
            t("nativeUpdateBanner.florabaseAppUpdate"),
            t("nativeUpdateBanner.yourServerIsRunningFlorabase", versions),
          ];

  const announce = useAnnounce();
  useEffect(() => {
    if (visible) announce(message);
  }, [announce, visible, message]);

  return (
    <>
      {visible && (
        <aside className="native-update-notice" aria-label={label}>
          <p>{message}</p>
          <div className="native-update-notice__actions">
            <a
              className="button-link button--primary"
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
