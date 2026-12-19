import { useId } from "react";

import { AppearanceModeControl } from "./AppearanceModeControl";
import {
  appearanceLabels,
  paletteLabels,
  useAppearance,
  type Palette,
} from "./theme";
import { getT } from "../i18n";
import { appearanceCatalog } from "../i18n/catalogs/appearance";
const t = getT(appearanceCatalog);

const palettes: Palette[] = ["field-ledger", "herbarium", "mineral"];

export function AppearanceSettings() {
  const { palette, appearance, effectiveAppearance, persistent, setPalette } =
    useAppearance();
  const lightOrDarkId = useId();
  return (
    <section
      className="settings-panel appearance-settings"
      aria-label={t("appearanceSettings.appearance")}
    >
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
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend id={lightOrDarkId}>
          {t("appearanceSettings.lightOrDark")}
        </legend>
        <AppearanceModeControl labelledBy={lightOrDarkId} />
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
