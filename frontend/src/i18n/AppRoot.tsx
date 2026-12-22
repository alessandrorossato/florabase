import { StrictMode, type ReactNode } from "react";

import { AnnouncerProvider } from "../components/announcer/AnnouncerProvider";
import { I18nProvider } from "./I18nProvider";

/** Every production React root renders through this wrapper, so the i18n provider and
 * the announcer's live region are always mounted. */
export function AppRoot({ children }: { children: ReactNode }) {
  return (
    <StrictMode>
      <I18nProvider>
        <AnnouncerProvider>{children}</AnnouncerProvider>
      </I18nProvider>
    </StrictMode>
  );
}
