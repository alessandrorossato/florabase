import { useState } from "react";

import { SettingRow, SettingsGroup, SettingsPage } from "./SettingsPage";
import { localScope } from "./settingScope";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
import {
  PHOTO_SIZES,
  readPhotoSize,
  writePhotoSize,
  type PhotoSize,
} from "../photos/resizePhoto";
const t = getT(settingsCatalog);

const photoSizeLabels: Record<PhotoSize, string> = {
  original: t("mediaSettingsScreen.photoSizeOriginal"),
  large: t("mediaSettingsScreen.photoSizeLarge"),
  standard: t("mediaSettingsScreen.photoSizeStandard"),
  small: t("mediaSettingsScreen.photoSizeSmall"),
};

/** Settings → Photo storage: photo size on this device and the fixed local-copy policy. */
export function MediaSettingsScreen() {
  const [photoSize, setPhotoSize] = useState<PhotoSize>(readPhotoSize);
  return (
    <SettingsPage
      title={t("mediaSettingsScreen.photoStorage")}
      titleId="media-settings-heading"
      description={t("mediaSettingsScreen.howPhotosAreSaved")}
    >
      <SettingsGroup title={t("mediaSettingsScreen.newPhotos")}>
        <SettingRow
          label={t("mediaSettingsScreen.photoSize")}
          description={t("mediaSettingsScreen.photoSizeHelp")}
          scope={localScope()}
        >
          {(control) => (
            <select
              {...control}
              value={photoSize}
              onChange={(event) => {
                const next = event.currentTarget.value as PhotoSize;
                setPhotoSize(next);
                writePhotoSize(next);
              }}
            >
              {PHOTO_SIZES.map((size) => (
                <option key={size} value={size}>
                  {photoSizeLabels[size]}
                </option>
              ))}
            </select>
          )}
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup
        title={t("mediaSettingsScreen.externalImages")}
        description={t("mediaSettingsScreen.externalImagesAlwaysSavedLocally")}
      >
        <p className="field-help">
          {t("mediaSettingsScreen.existingMetadataReadOnly")}
        </p>
      </SettingsGroup>
    </SettingsPage>
  );
}
