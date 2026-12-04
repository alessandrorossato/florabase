import { Icon } from "./Icon";
import { Tooltip } from "./Tooltip";
import {
  appearanceLabels,
  paletteLabels,
  useAppearance,
} from "../appearance/theme";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
const t = getT(componentsCatalog);

export function ThemeControl() {
  const { palette, appearance, effectiveAppearance, cycleAppearance } =
    useAppearance();
  const mode = appearanceLabels[appearance];
  const next =
    appearance === "system"
      ? t("themeControl.light")
      : appearance === "light"
        ? t("themeControl.dark")
        : t("themeControl.system");
  const current =
    appearance === "system"
      ? t("themeControl.systemValue", {
          value: appearanceLabels[effectiveAppearance],
        })
      : mode;
  const label = t("themeControl.appearanceSwitchTo", {
    current,
    value: paletteLabels[palette],
    next,
  });
  return (
    <Tooltip
      content={t("themeControl.currentAppearanceSwitchToNext", {
        current,
        next,
      })}
    >
      <button
        type="button"
        className="theme-preview control-icon-button button--quiet"
        aria-label={label}
        onClick={cycleAppearance}
      >
        <Icon
          name={
            appearance === "system"
              ? "monitor"
              : appearance === "light"
                ? "sun"
                : "moon"
          }
          shell
          data-appearance={appearance}
        />
        <span className="control-icon-button__label">
          {t("themeControl.appearance")}
        </span>
      </button>
    </Tooltip>
  );
}
