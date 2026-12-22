import { useEffect, useState } from "react";

import { useAuth } from "../auth/context";
import { getApplicationSettings } from "../settings/api";

/** The server's default currency for a new Order; without an answer there is simply none. */
export function useDefaultCurrency(enabled: boolean): string {
  const { capability } = useAuth();
  const [currency, setCurrency] = useState("");
  useEffect(() => {
    if (!enabled || !capability.isAuthorized()) return;
    const controller = new AbortController();
    void getApplicationSettings(capability, controller.signal)
      .then((settings) => {
        if (!controller.signal.aborted)
          setCurrency(settings.default_currency ?? "");
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, [capability, enabled]);
  return currency;
}
