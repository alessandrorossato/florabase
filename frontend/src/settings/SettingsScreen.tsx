import { PageHeader } from "../components/ReferenceUI";
import { Page } from "../components/WorkspaceUI";
import "./settings.css";
import { AppearanceSettings } from "../appearance/AppearanceSettings";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

/**
 * Theme (route #/settings, kept for compatibility): palette and appearance for this
 * browser only. The QR destination lives with Labels, and Labels and Import / Export are
 * reached from the Settings navigation, so this page no longer repeats them (M8 final).
 */
export function SettingsScreen() {
  return (
    <Page className="settings-workspace" titleId="settings-heading">
      <PageHeader
        title={t("settingsScreen.theme")}
        titleId="settings-heading"
        eyebrow={t("settingsScreen.settings")}
        description={t("settingsScreen.paletteAndAppearanceForThis")}
      />
      <div className="settings-content">
        <AppearanceSettings />
      </div>
    </Page>
  );
}
