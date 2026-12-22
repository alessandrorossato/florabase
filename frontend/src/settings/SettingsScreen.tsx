import { AppearanceSettings } from "../appearance/AppearanceSettings";
import { SettingsPage } from "./SettingsPage";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

/** Settings → Appearance (route #/settings, kept for compatibility): palette and light or dark. */
export function SettingsScreen() {
  return (
    <SettingsPage
      title={t("settingsScreen.appearance")}
      titleId="settings-heading"
      description={t("settingsScreen.paletteAndLightOrDark")}
    >
      <AppearanceSettings />
    </SettingsPage>
  );
}
