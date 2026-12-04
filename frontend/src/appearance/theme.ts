import { useSyncExternalStore } from "react";
import { getT } from "../i18n";
import { appearanceCatalog } from "../i18n/catalogs/appearance";
const t = getT(appearanceCatalog);

export type Palette = "field-ledger" | "herbarium" | "mineral";
export type Appearance = "system" | "light" | "dark";
export interface ThemeSnapshot {
  palette: Palette;
  appearance: Appearance;
  effectiveAppearance: "light" | "dark";
  persistent: boolean;
}
interface AppearanceStore {
  getSnapshot: () => ThemeSnapshot;
  subscribe: (listener: () => void) => () => void;
  setPalette: (palette: Palette) => void;
  setAppearance: (appearance: Appearance) => void;
  cycleAppearance: () => void;
  dispose: () => void;
}
declare global {
  interface Window {
    florabaseAppearance: AppearanceStore;
  }
}

export const paletteLabels: Record<Palette, string> = {
  "field-ledger": t("theme.botanical"),
  herbarium: t("theme.herbarium"),
  mineral: t("theme.mineral"),
};
export const appearanceLabels: Record<Appearance, string> = {
  system: t("theme.system"),
  light: t("theme.light"),
  dark: t("theme.dark"),
};

export function useAppearance() {
  const store = window.florabaseAppearance;
  return {
    ...useSyncExternalStore(store.subscribe, store.getSnapshot),
    setPalette: store.setPalette,
    setAppearance: store.setAppearance,
    cycleAppearance: store.cycleAppearance,
  };
}
