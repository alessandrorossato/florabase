import { useEffect, useId, useState } from "react";

import { activeCsrfToken, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import {
  getOnlineEnrichmentSettings,
  listEnrichmentSources,
  setEnrichmentSourceEnabled,
  updateOnlineEnrichmentSettings,
  type OnlineEnrichmentSettings,
  type SourceSetting,
} from "./api";
import { availabilityLabel, sourceFills, sourceName } from "./labels";
const t = getT(enrichmentSourcesCatalog);

const LANGUAGE_CODE_RE = /^[a-z]{2,3}$/;

function parseLanguagesInput(raw: string): string[] | null {
  const parts = raw
    .split(/[,\s]+/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const unique: string[] = [];
  for (const code of parts) {
    if (!LANGUAGE_CODE_RE.test(code)) return null;
    if (!unique.includes(code)) unique.push(code);
  }
  if (unique.length < 1 || unique.length > 10) return null;
  return unique;
}

function isOnlineSettings(value: unknown): value is OnlineEnrichmentSettings {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { enabled?: unknown }).enabled === "boolean" &&
    Array.isArray((value as { languages?: unknown }).languages)
  );
}

/** Settings → Data sources: owner online switch, languages, and per-source switches. */
export function AutomaticSourcesPanel({ readOnly }: { readOnly: boolean }) {
  const auth = useAuth();
  const { capability } = auth;
  const token = activeCsrfToken(auth.state);
  const isOwner =
    auth.state.status === "authenticated" &&
    auth.state.session.owner &&
    !auth.state.session.demo_readonly;
  const effectiveReadOnly = readOnly || !isOwner;
  const languagesInputId = useId();

  const [sources, setSources] = useState<SourceSetting[] | null>(null);
  const [onlineSettings, setOnlineSettings] =
    useState<OnlineEnrichmentSettings | null>(null);
  const [languagesDraft, setLanguagesDraft] = useState("en");
  const [languagesStatus, setLanguagesStatus] = useState<string | null>(null);
  const [languagesError, setLanguagesError] = useState<string | null>(null);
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
    getOnlineEnrichmentSettings(capability, controller.signal)
      .then((value) => {
        if (!isOnlineSettings(value)) return;
        setOnlineSettings(value);
        setLanguagesDraft(value.languages.join(", "));
      })
      .catch(() => {
        // Keep the local switches working even if an older backend lacks the online endpoint.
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

  async function toggleOnline(enabled: boolean) {
    if (!token) return;
    setSaving("online");
    setError(null);
    try {
      const updated = await updateOnlineEnrichmentSettings(
        { enabled },
        token,
        capability,
      );
      setOnlineSettings(updated);
      setLanguagesDraft(updated.languages.join(", "));
      const refreshed = await listEnrichmentSources(capability);
      if (Array.isArray(refreshed)) setSources(refreshed);
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught))
        setError(t("settings.saveFailed"));
    } finally {
      setSaving(null);
    }
  }

  async function saveLanguages(event: React.SyntheticEvent) {
    event.preventDefault();
    if (!token) return;
    const parsed = parseLanguagesInput(languagesDraft);
    if (!parsed) {
      setLanguagesError(t("settings.languagesInvalid"));
      setLanguagesStatus(null);
      return;
    }
    setSaving("languages");
    setLanguagesError(null);
    setLanguagesStatus(null);
    setError(null);
    try {
      const updated = await updateOnlineEnrichmentSettings(
        { languages: parsed },
        token,
        capability,
      );
      setOnlineSettings(updated);
      setLanguagesDraft(updated.languages.join(", "));
      setLanguagesStatus(t("settings.languagesSaved"));
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught))
        setLanguagesError(t("settings.saveFailed"));
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="settings-panel" aria-labelledby="sources-automatic">
      <h3 id="sources-automatic">{t("settings.title")}</h3>
      <p>{t("settings.intro")}</p>
      {error && <p role="alert">{error}</p>}
      {onlineSettings && (
        <div className="automatic-sources__online">
          <h4 className="automatic-sources__online-heading">
            {t("settings.onlineSwitchTitle")}
          </h4>
          <label>
            <input
              type="checkbox"
              checked={onlineSettings.enabled}
              disabled={effectiveReadOnly || saving !== null}
              onChange={(event) => {
                void toggleOnline(event.currentTarget.checked);
              }}
            />{" "}
            <strong>{t("settings.onlineSwitchLabel")}</strong>
          </label>
          <p className="field-help">{t("settings.onlineSwitchHelp")}</p>
          <form
            className="automatic-sources__languages"
            onSubmit={(event) => {
              void saveLanguages(event);
            }}
          >
            <label htmlFor={languagesInputId}>
              {t("settings.languagesLabel")}
            </label>
            <div className="automatic-sources__languages-row">
              <input
                id={languagesInputId}
                type="text"
                value={languagesDraft}
                disabled={effectiveReadOnly || saving !== null}
                onChange={(event) => {
                  setLanguagesDraft(event.currentTarget.value);
                  setLanguagesError(null);
                  setLanguagesStatus(null);
                }}
              />
              {!effectiveReadOnly && (
                <button
                  type="submit"
                  className="button--secondary"
                  disabled={saving !== null}
                >
                  {saving === "languages"
                    ? t("settings.languagesSaving")
                    : t("settings.languagesSave")}
                </button>
              )}
            </div>
            <p className="field-help">{t("settings.languagesHelp")}</p>
            {languagesError && <p role="alert">{languagesError}</p>}
            {languagesStatus && <p role="status">{languagesStatus}</p>}
          </form>
        </div>
      )}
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
                    disabled={effectiveReadOnly || saving !== null}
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
                  {sourceFills(source.key)} ·{" "}
                  {source.kind === "online"
                    ? t("settings.online")
                    : t("settings.local")}
                  {unavailable && (
                    <>
                      {" · "}
                      {unavailable}.{" "}
                      {source.availability === "online_disabled"
                        ? t("settings.onlineSwitchOffHint")
                        : t("settings.loadDataset")}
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
