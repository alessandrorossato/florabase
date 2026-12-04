import { useEffect, type ReactNode } from "react";
import { RawIntlProvider } from "react-intl";

import { appIntl } from "./core";

/**
 * Mounted once at the root by `main.tsx`. It exposes the app-wide formatter to react-intl
 * components and keeps `<html lang>` in step with the active locale.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const intl = appIntl();
  useEffect(() => {
    document.documentElement.lang = intl.locale;
  }, [intl.locale]);
  return <RawIntlProvider value={intl}>{children}</RawIntlProvider>;
}
