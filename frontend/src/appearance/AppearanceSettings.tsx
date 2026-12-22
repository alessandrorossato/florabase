import { AppearanceModeControl } from "./AppearanceModeControl";
import {
  appearanceLabels,
  paletteLabels,
  useAppearance,
  type Palette,
} from "./theme";
import { SettingRow, SettingsGroup } from "../settings/SettingsPage";
import { localScope } from "../settings/settingScope";
import { getT } from "../i18n";
import { appearanceCatalog } from "../i18n/catalogs/appearance";
const t = getT(appearanceCatalog);

const palettes: Palette[] = ["field-ledger", "herbarium", "mineral"];

export function AppearanceSettings() {
  const { palette, appearance, effectiveAppearance, persistent, setPalette } =
    useAppearance();
  return (
    <SettingsGroup
      title={t("appearanceSettings.appearance")}
      hideTitle
      description={t("appearanceSettings.appliesImmediatelyToThisBrowser")}
    >
      <SettingRow
        group
        layout="stacked"
        label={t("appearanceSettings.colorTheme")}
        scope={localScope()}
      >
        {() => (
          <div className="appearance-options appearance-palettes">
            {palettes.map((value) => (
              <label key={value} className="appearance-option">
                <input
                  type="radio"
                  name="palette"
                  value={value}
                  checked={palette === value}
                  onChange={() => {
                    setPalette(value);
                  }}
                />
                <span
                  className="appearance-preview"
                  data-preview-palette={value}
                  data-preview-appearance={effectiveAppearance}
                  aria-hidden="true"
                >
                  <span>{t("appearanceSettings.aa")}</span>
                  <span className="appearance-preview__accent" />
                </span>
                <span>{paletteLabels[value]}</span>
              </label>
            ))}
          </div>
        )}
      </SettingRow>
      <SettingRow
        group
        layout="stacked"
        label={t("appearanceSettings.lightOrDark")}
        scope={localScope()}
        status={
          <>
            {appearance === "system"
              ? t("appearanceSettings.systemCurrently", {
                  value: appearanceLabels[effectiveAppearance],
                })
              : t("appearanceSettings.namedAppearance", {
                  value: appearanceLabels[appearance],
                })}
            {!persistent &&
              t("appearanceSettings.thisPreferenceIsTemporaryBecause")}
          </>
        }
      >
        {(_control, labelId) => <AppearanceModeControl labelledBy={labelId} />}
      </SettingRow>
    </SettingsGroup>
  );
}
