import { useId, useState } from "react";

import { PageHeader } from "../components/ReferenceUI";
import { Page } from "../components/WorkspaceUI";
import "./settings.css";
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

/** Settings → Media: explains Florabase's fixed local-copy media policy. */
export function MediaSettingsScreen() {
  const photoSizeId = useId();
  const [photoSize, setPhotoSize] = useState<PhotoSize>(readPhotoSize);
  return (
    <Page className="settings-workspace" titleId="media-settings-heading">
      <PageHeader
        title={t("mediaSettingsScreen.media")}
        titleId="media-settings-heading"
        eyebrow={t("mediaSettingsScreen.settings")}
        description={t("mediaSettingsScreen.defaultsForNewPhotosAnd")}
      />
      <div className="settings-content">
        <section
          className="settings-panel"
          aria-labelledby="media-settings-copy"
        >
          <h3 id="media-settings-copy">
            {t("mediaSettingsScreen.externalImages")}
          </h3>
          <p>{t("mediaSettingsScreen.externalImagesAlwaysSavedLocally")}</p>
          <p className="field-help">
            {t("mediaSettingsScreen.existingMetadataReadOnly")}
          </p>
        </section>
        <section
          className="settings-panel"
          aria-labelledby="media-settings-device"
        >
          <h3 id="media-settings-device">
            {t("mediaSettingsScreen.thisDevice")}
          </h3>
          <div className="field">
            <label htmlFor={photoSizeId}>
              {t("mediaSettingsScreen.photoSize")}
            </label>
            <select
              id={photoSizeId}
              value={photoSize}
              aria-describedby={`${photoSizeId}-help`}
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
            <p id={`${photoSizeId}-help`} className="field-help">
              {t("mediaSettingsScreen.photoSizeHelp")}
            </p>
          </div>
        </section>
      </div>
    </Page>
  );
}
