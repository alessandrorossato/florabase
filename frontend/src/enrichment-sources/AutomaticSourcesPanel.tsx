import { useEffect, useId, useMemo, useRef, useState } from "react";

import { activeCsrfToken, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import {
  SettingRow,
  SettingsGroup,
  SettingToggle,
} from "../settings/SettingsPage";
import { activeLocale, getT, languageName } from "../i18n";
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

const MAX_LANGUAGES = 10;

const OFFERED_LANGUAGE_CODES = [
  "en",
  "it",
  "de",
  "fr",
  "es",
  "pt",
  "ca",
  "gl",
  "eu",
  "nl",
  "pl",
  "cs",
  "sk",
  "hu",
  "ro",
  "sl",
  "hr",
  "sr",
  "bg",
  "el",
  "sv",
  "da",
  "no",
  "fi",
  "et",
  "lv",
  "lt",
  "uk",
  "ru",
  "tr",
  "ar",
  "he",
  "fa",
  "hi",
  "id",
  "vi",
  "th",
  "ja",
  "ko",
  "zh",
] as const;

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

  const [sources, setSources] = useState<SourceSetting[] | null>(null);
  const [onlineSettings, setOnlineSettings] =
    useState<OnlineEnrichmentSettings | null>(null);
  const [languagesDraft, setLanguagesDraft] = useState<string[]>(["en"]);
  const [selectedToAdd, setSelectedToAdd] = useState("");
  const [languageAnnouncement, setLanguageAnnouncement] = useState<
    string | null
  >(null);
  const [languagesStatus, setLanguagesStatus] = useState<string | null>(null);
  const [languagesError, setLanguagesError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const addSelectId = useId();
  const limitHintId = useId();
  const addSelectRef = useRef<HTMLSelectElement | null>(null);
  const removeButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocusRef = useRef<
    { kind: "remove"; code: string } | { kind: "add" } | null
  >(null);

  const availableOptions = useMemo(() => {
    const chosen = new Set(languagesDraft);
    const locale = activeLocale();
    return OFFERED_LANGUAGE_CODES.filter((code) => !chosen.has(code))
      .map((code) => ({ code, name: languageName(code) }))
      .sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [languagesDraft]);

  const effectiveSelectedToAdd = availableOptions.some(
    (option) => option.code === selectedToAdd,
  )
    ? selectedToAdd
    : (availableOptions[0]?.code ?? "");

  const atLimit = languagesDraft.length >= MAX_LANGUAGES;

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    if (target.kind === "remove") {
      const button = removeButtonRefs.current.get(target.code);
      if (button && !button.disabled) {
        button.focus();
        return;
      }
    }
    addSelectRef.current?.focus();
  }, [languagesDraft]);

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
        setLanguagesDraft(value.languages);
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
      setLanguagesDraft(updated.languages);
      const refreshed = await listEnrichmentSources(capability);
      if (Array.isArray(refreshed)) setSources(refreshed);
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught))
        setError(t("settings.saveFailed"));
    } finally {
      setSaving(null);
    }
  }

  function addLanguage() {
    if (
      atLimit ||
      !effectiveSelectedToAdd ||
      languagesDraft.includes(effectiveSelectedToAdd)
    )
      return;
    const code = effectiveSelectedToAdd;
    setLanguagesDraft((prev) => [...prev, code]);
    setLanguagesError(null);
    setLanguagesStatus(null);
    setLanguageAnnouncement(
      t("settings.languageAdded", { language: languageName(code) }),
    );
  }

  function moveLanguageFirst(code: string) {
    const index = languagesDraft.indexOf(code);
    if (index <= 0) return;
    pendingFocusRef.current = { kind: "remove", code };
    setLanguagesDraft((prev) => [
      code,
      ...prev.filter((item) => item !== code),
    ]);
    setLanguagesError(null);
    setLanguagesStatus(null);
    setLanguageAnnouncement(
      t("settings.languageMovedFirst", { language: languageName(code) }),
    );
  }

  function removeLanguage(code: string) {
    if (languagesDraft.length <= 1) return;
    const index = languagesDraft.indexOf(code);
    if (index < 0) return;
    const next = languagesDraft.filter((item) => item !== code);
    if (next.length <= 1) {
      pendingFocusRef.current = { kind: "add" };
    } else {
      const focusCode = next[Math.min(index, next.length - 1)];
      pendingFocusRef.current = focusCode
        ? { kind: "remove", code: focusCode }
        : { kind: "add" };
    }
    setLanguagesDraft(next);
    setLanguagesError(null);
    setLanguagesStatus(null);
    setLanguageAnnouncement(
      t("settings.languageRemoved", { language: languageName(code) }),
    );
  }

  async function saveLanguages(event: React.SyntheticEvent) {
    event.preventDefault();
    if (
      !token ||
      languagesDraft.length < 1 ||
      languagesDraft.length > MAX_LANGUAGES
    )
      return;
    setSaving("languages");
    setLanguagesError(null);
    setLanguagesStatus(null);
    setError(null);
    try {
      const updated = await updateOnlineEnrichmentSettings(
        { languages: languagesDraft },
        token,
        capability,
      );
      setOnlineSettings(updated);
      setLanguagesDraft(updated.languages);
      setLanguagesStatus(t("settings.languagesSaved"));
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught))
        setLanguagesError(t("settings.saveFailed"));
    } finally {
      setSaving(null);
    }
  }

  return (
    <SettingsGroup
      title={t("settings.title")}
      description={t("settings.intro")}
    >
      {error && <p role="alert">{error}</p>}
      {onlineSettings && (
        <>
          <SettingRow
            layout="toggle"
            label={t("settings.onlineSwitchLabel")}
            description={t("settings.onlineSwitchHelp")}
            scope="server"
          >
            {(control) => (
              <SettingToggle
                control={control}
                checked={onlineSettings.enabled}
                disabled={effectiveReadOnly || saving !== null}
                onChange={(enabled) => {
                  void toggleOnline(enabled);
                }}
              />
            )}
          </SettingRow>
          <SettingRow
            layout="stacked"
            group
            label={t("settings.languagesLabel")}
            description={t("settings.languagesHelp")}
            scope="server"
            error={languagesError}
            status={languagesStatus}
          >
            {() => (
              <form
                className="automatic-sources__languages"
                onSubmit={(event) => {
                  void saveLanguages(event);
                }}
              >
                <p role="status" className="sr-only">
                  {languageAnnouncement}
                </p>
                <ol className="automatic-sources__language-list">
                  {languagesDraft.map((code, index) => {
                    const name = languageName(code);
                    return (
                      <li
                        key={code}
                        className="automatic-sources__language-item"
                      >
                        <span className="automatic-sources__language-name">
                          <span>{name}</span>
                          {index === 0 && (
                            <span className="automatic-sources__language-badge">
                              {t("settings.languageOpensFirst")}
                            </span>
                          )}
                        </span>
                        {!effectiveReadOnly && (
                          <span className="automatic-sources__language-actions">
                            {index > 0 && (
                              <button
                                type="button"
                                className="button--secondary"
                                disabled={saving !== null}
                                aria-label={t(
                                  "settings.languageMoveFirstLabel",
                                  {
                                    language: name,
                                  },
                                )}
                                onClick={() => {
                                  moveLanguageFirst(code);
                                }}
                              >
                                {t("settings.languageMoveFirst")}
                              </button>
                            )}
                            <button
                              ref={(element) => {
                                if (element) {
                                  removeButtonRefs.current.set(code, element);
                                } else {
                                  removeButtonRefs.current.delete(code);
                                }
                              }}
                              type="button"
                              className="button--secondary"
                              disabled={
                                languagesDraft.length <= 1 || saving !== null
                              }
                              aria-label={t("settings.languageRemoveLabel", {
                                language: name,
                              })}
                              onClick={() => {
                                removeLanguage(code);
                              }}
                            >
                              {t("settings.languageRemove")}
                            </button>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ol>
                {!effectiveReadOnly && (
                  <>
                    <div className="automatic-sources__language-add">
                      <div className="automatic-sources__language-add-field">
                        <label htmlFor={addSelectId}>
                          {t("settings.languageAddLabel")}
                        </label>
                        <select
                          ref={addSelectRef}
                          id={addSelectId}
                          value={effectiveSelectedToAdd}
                          disabled={
                            atLimit ||
                            saving !== null ||
                            availableOptions.length === 0
                          }
                          aria-describedby={atLimit ? limitHintId : undefined}
                          onChange={(event) => {
                            setSelectedToAdd(event.currentTarget.value);
                          }}
                        >
                          {availableOptions.map((option) => (
                            <option key={option.code} value={option.code}>
                              {option.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        className="button--secondary"
                        disabled={
                          atLimit || saving !== null || !effectiveSelectedToAdd
                        }
                        onClick={addLanguage}
                      >
                        {t("settings.languageAdd")}
                      </button>
                    </div>
                    {atLimit && (
                      <p className="field-help" id={limitHintId}>
                        {t("settings.languagesLimit")}
                      </p>
                    )}
                    <div className="automatic-sources__language-footer">
                      <button
                        type="submit"
                        className="button--secondary"
                        disabled={saving !== null}
                      >
                        {saving === "languages"
                          ? t("settings.languagesSaving")
                          : t("settings.languagesSave")}
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}
          </SettingRow>
        </>
      )}
      {!sources && !error && <p role="status">{t("panel.loading")}</p>}
      {sources?.map((source) => {
        const unavailable = availabilityLabel(source.availability);
        return (
          <SettingRow
            key={source.key}
            layout="toggle"
            label={sourceName(source.key)}
            scope="server"
            description={
              <>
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
              </>
            }
          >
            {(control) => (
              <SettingToggle
                control={control}
                name={t("settings.toggle", { name: sourceName(source.key) })}
                checked={source.enabled}
                disabled={effectiveReadOnly || saving !== null}
                onChange={(enabled) => {
                  void toggle(source.key, enabled);
                }}
              />
            )}
          </SettingRow>
        );
      })}
    </SettingsGroup>
  );
}
