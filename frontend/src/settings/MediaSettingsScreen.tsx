import { PageHeader } from "../components/ReferenceUI";
import { Page } from "../components/WorkspaceUI";
import "./settings.css";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

/** Settings → Media: explains Florabase's fixed local-copy media policy. */
export function MediaSettingsScreen() {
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
      </div>
    </Page>
  );
}
