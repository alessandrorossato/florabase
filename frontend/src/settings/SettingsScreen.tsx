import { PageFrame } from "../components/PageFrame";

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
    <section
      className="workspace ui-page settings-workspace"
      aria-labelledby="settings-heading"
    >
      <PageFrame
        title={t("settingsScreen.theme")}
        titleId="settings-heading"
        eyebrow={t("settingsScreen.settings")}
        description={t("settingsScreen.paletteAndAppearanceForThis")}
      />
      <div className="settings-content">
        <AppearanceSettings />
      </div>
    </section>
  );
}
