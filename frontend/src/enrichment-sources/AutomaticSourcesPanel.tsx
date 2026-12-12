import { useEffect, useState } from "react";

import { activeCsrfToken, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import {
  listEnrichmentSources,
  setEnrichmentSourceEnabled,
  type SourceSetting,
} from "./api";
import { availabilityLabel, sourceFills, sourceName } from "./labels";
const t = getT(enrichmentSourcesCatalog);

/** Settings → Data sources: one switch per automatic enrichment source (ENRICHMENT-005). */
export function AutomaticSourcesPanel({ readOnly }: { readOnly: boolean }) {
  const auth = useAuth();
  const { capability } = auth;
  const token = activeCsrfToken(auth.state);
  const [sources, setSources] = useState<SourceSetting[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listEnrichmentSources(capability, controller.signal)
      .then((value) => {
        // An unexpected answer (older server) must not break the Data sources page.
        if (!Array.isArray(value)) throw new TypeError("sources");
        setSources(value);
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(caught))
          return;
        setError(t("settings.loadFailed"));
      });
    return () => {
      controller.abort();
    };
  }, [capability]);

  async function toggle(key: string, enabled: boolean) {
    if (!token) return;
    setSaving(key);
    setError(null);
    try {
      setSources(
        await setEnrichmentSourceEnabled(key, enabled, token, capability),
      );
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught))
        setError(t("settings.saveFailed"));
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="settings-panel" aria-labelledby="sources-automatic">
      <h3 id="sources-automatic">{t("settings.title")}</h3>
      <p>{t("settings.intro")}</p>
      {error && <p role="alert">{error}</p>}
      {!sources && !error && <p role="status">{t("panel.loading")}</p>}
      {sources && (
        <ul className="automatic-sources">
          {sources.map((source) => {
            const unavailable = availabilityLabel(source.availability);
            return (
              <li key={source.key}>
                <label>
                  <input
                    type="checkbox"
                    checked={source.enabled}
                    disabled={readOnly || saving !== null}
                    aria-label={t("settings.toggle", {
                      name: sourceName(source.key),
                    })}
                    onChange={(event) => {
                      void toggle(source.key, event.currentTarget.checked);
                    }}
                  />{" "}
                  <strong>{sourceName(source.key)}</strong>
                </label>
                <span className="field-help">
                  {sourceFills(source.key)} · {t("settings.local")}
                  {unavailable && (
                    <>
                      {" · "}
                      {unavailable}. {t("settings.loadDataset")}
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
