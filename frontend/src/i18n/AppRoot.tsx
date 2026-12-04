import { StrictMode, type ReactNode } from "react";

import { I18nProvider } from "./I18nProvider";

/** Every production React root renders through this wrapper, so the i18n provider is always mounted. */
export function AppRoot({ children }: { children: ReactNode }) {
  return (
    <StrictMode>
      <I18nProvider>{children}</I18nProvider>
    </StrictMode>
  );
}
