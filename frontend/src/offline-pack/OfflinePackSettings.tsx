import { useState } from "react";

import { useOptionalAuth } from "../auth/context";
import { getT } from "../i18n";
import { mobileNativeCatalog } from "../i18n/catalogs/mobileNative";
import { formatDateTime, formatNumber } from "../i18n/format";
import { useServerCapability } from "../mobile/capabilities";
import {
  SettingRow,
  SettingsGroup,
  SettingToggle,
} from "../settings/SettingsPage";
import {
  arePhotosAllowedOnMobileData,
  isPackEnabled,
  setPackEnabled,
  setPhotosOnMobileData,
  updateNow,
  usePackStatus,
  type PackStatus,
} from "./update";

const t = getT(mobileNativeCatalog);

function recordsText({ phase, readAt }: PackStatus): string {
  if (phase === "records") return t("offlinePack.updating");
  return readAt === null
    ? t("offlinePack.notYet")
    : t("offlinePack.updated", {
        when: formatDateTime(new Date(readAt), {
          dateStyle: "medium",
          timeStyle: "short",
        }),
      });
}

function photosText(status: PackStatus): string {
  const { photos, photosWanted, photoBytes, photosWaitForWifi } = status;
  const size = formatNumber(photoBytes / 1_000_000, {
    maximumFractionDigits: 1,
  });
  const kept =
    photosWanted === null
      ? t("offlinePack.photosKept", { count: photos, size })
      : t("offlinePack.photosKeptOf", {
          count: photos,
          total: photosWanted,
          size,
        });
  return photosWaitForWifi
    ? `${kept} ${t("offlinePack.photosWaitForWifi")}`
    : kept;
}

const PROBLEMS = {
  storage: t("offlinePack.problemStorage"),
  connection: t("offlinePack.problemConnection"),
  server: t("offlinePack.problemServer"),
};

/** Settings of the phone's own copy of the collection; only in the Android app. */
export function OfflinePackSettings() {
  const status = usePackStatus();
  const connected = useOptionalAuth()?.state.status === "authenticated";
  const available = useServerCapability("offline-details");
  const [enabled, setEnabled] = useState(isPackEnabled);
  const [mobilePhotos, setMobilePhotos] = useState(
    arePhotosAllowedOnMobileData,
  );
  const busy = status.phase !== "idle";
  if (!available) return null;
  return (
    <SettingsGroup title={t("offlinePack.title")}>
      <SettingRow
        label={t("offlinePack.keep")}
        description={t("offlinePack.keepHelp")}
        scope="device"
        layout="toggle"
        status={enabled ? recordsText(status) : undefined}
        error={enabled && status.problem ? PROBLEMS[status.problem] : undefined}
      >
        {(control) => (
          <SettingToggle
            control={control}
            checked={enabled}
            onChange={(checked) => {
              setEnabled(checked);
              void setPackEnabled(checked);
            }}
          />
        )}
      </SettingRow>
      {enabled && (
        <>
          <SettingRow
            label={t("offlinePack.mobilePhotos")}
            description={t("offlinePack.mobilePhotosHelp")}
            scope="device"
            layout="toggle"
            status={photosText(status)}
          >
            {(control) => (
              <SettingToggle
                control={control}
                checked={mobilePhotos}
                onChange={(checked) => {
                  setMobilePhotos(checked);
                  setPhotosOnMobileData(checked);
                }}
              />
            )}
          </SettingRow>
          <button
            type="button"
            className="button--secondary"
            disabled={!connected}
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) void updateNow();
            }}
          >
            {busy ? t("offlinePack.updating") : t("offlinePack.updateNow")}
          </button>
        </>
      )}
    </SettingsGroup>
  );
}
