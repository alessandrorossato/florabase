import {
  appearanceLabels,
  paletteLabels,
  useAppearance,
  type Appearance,
  type Palette,
} from "./theme";
import { getT } from "../i18n";
import { appearanceCatalog } from "../i18n/catalogs/appearance";
const t = getT(appearanceCatalog);

const palettes: Palette[] = ["field-ledger", "herbarium", "mineral"];
const appearances: Appearance[] = ["system", "light", "dark"];

export function AppearanceSettings() {
  const {
    palette,
    appearance,
    effectiveAppearance,
    persistent,
    setPalette,
    setAppearance,
  } = useAppearance();
  return (
    <section
      className="settings-panel appearance-settings"
      aria-labelledby="settings-appearance-heading"
    >
      <h3 id="settings-appearance-heading">
        {t("appearanceSettings.appearance")}
      </h3>
      <p className="field-help">
        {t("appearanceSettings.appliesImmediatelyToThisBrowser")}
      </p>
      <fieldset>
        <legend>{t("appearanceSettings.colorTheme")}</legend>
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
              {palette === value && (
                <span className="appearance-selected" aria-hidden="true">
                  {t("appearanceSettings.selected")}
                </span>
              )}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>{t("appearanceSettings.appearance")}</legend>
        <div className="appearance-options">
          {appearances.map((value) => (
            <label key={value} className="appearance-option">
              <input
                type="radio"
                name="appearance"
                value={value}
                checked={appearance === value}
                onChange={() => {
                  setAppearance(value);
                }}
              />
              <span>{appearanceLabels[value]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="field-help" role="status">
        {appearance === "system"
          ? t("appearanceSettings.systemCurrently", {
              value: appearanceLabels[effectiveAppearance],
            })
          : t("appearanceSettings.namedAppearance", {
              value: appearanceLabels[appearance],
            })}
        {!persistent &&
          t("appearanceSettings.thisPreferenceIsTemporaryBecause")}
      </p>
    </section>
  );
}
