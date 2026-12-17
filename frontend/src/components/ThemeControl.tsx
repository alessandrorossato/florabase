import { AppearanceModeControl } from "../appearance/AppearanceModeControl";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
const t = getT(componentsCatalog);

export function ThemeControl() {
  return <AppearanceModeControl compact label={t("themeControl.appearance")} />;
}
