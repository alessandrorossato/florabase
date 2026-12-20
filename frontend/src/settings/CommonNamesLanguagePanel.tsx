import { useContext, useId, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { AuthContext } from "../auth/context";
import {
  assignUnlabelledCommonNamesLanguage,
  previewUnlabelledCommonNames,
  type UnlabelledCommonNamesPreview,
} from "../botanical-identities/api";
import { COMMON_NAME_LANGUAGE_CODES } from "../botanical-identities/names";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";

const t = getT(settingsCatalog);

export function CommonNamesLanguagePanel() {
  const auth = useContext(AuthContext);
  const authorized =
    auth?.state.status === "authenticated" && auth.capability.isAuthorized();
  const token = auth ? activeCsrfToken(auth.state) : null;
  const selectId = useId();
  const [preview, setPreview] = useState<UnlabelledCommonNamesPreview | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [language, setLanguage] = useState<string>("en");
  const [applying, setApplying] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!auth || !authorized) {
    return null;
  }

  const { capability, sessionExpired } = auth;

  async function loadPreview() {
    if (loading) return;
    setLoading(true);
    setError(null);
    setStatusMessage(null);
    try {
      const result = await previewUnlabelledCommonNames(capability);
      setPreview(result);
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      setError(t("commonNamesLanguage.couldNotLoad"));
    } finally {
      setLoading(false);
    }
  }

  async function applyLanguage() {
    if (!token || applying || !preview || preview.unlabelled_count === 0)
      return;
    setApplying(true);
    setError(null);
    setStatusMessage(null);
    try {
      const result = await assignUnlabelledCommonNamesLanguage(
        language,
        token,
        capability,
      );
      setStatusMessage(
        t("commonNamesLanguage.applied", {
          updated: result.updated_count,
          language: result.language.toUpperCase(),
        }),
      );
      const refreshed = await previewUnlabelledCommonNames(capability);
      setPreview(refreshed);
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      setError(t("commonNamesLanguage.couldNotApply"));
    } finally {
      setApplying(false);
    }
  }

  return (
    <section
      className="settings-panel"
      aria-labelledby="common-names-language-heading"
    >
      <h2 id="common-names-language-heading">
        {t("commonNamesLanguage.heading")}
      </h2>
      <p className="settings-panel__description">
        {t("commonNamesLanguage.description")}
      </p>
      {!preview && (
        <div className="common-names-language__controls">
          <button
            type="button"
            className="button--secondary"
            disabled={loading}
            onClick={() => void loadPreview()}
          >
            {loading
              ? t("commonNamesLanguage.loading")
              : t("commonNamesLanguage.previewAction")}
          </button>
        </div>
      )}
      {!loading && preview && (
        <p className="common-names-language__count">
          {preview.unlabelled_count === 0
            ? t("commonNamesLanguage.nonePending")
            : t("commonNamesLanguage.previewCount", {
                count: preview.unlabelled_count,
                identities: preview.affected_identities,
              })}
        </p>
      )}
      {!loading && preview && preview.unlabelled_count > 0 && (
        <div className="common-names-language__controls">
          <div className="field">
            <label htmlFor={selectId}>
              {t("commonNamesLanguage.languageLabel")}
            </label>
            <select
              id={selectId}
              value={language}
              disabled={applying}
              onChange={(event) => {
                setLanguage(event.target.value);
              }}
            >
              {COMMON_NAME_LANGUAGE_CODES.map((code) => (
                <option key={code} value={code}>
                  {code.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
          <button
            className="button--primary"
            type="button"
            disabled={applying || !token}
            onClick={() => void applyLanguage()}
          >
            {applying
              ? t("commonNamesLanguage.applying")
              : t("commonNamesLanguage.applyAction")}
          </button>
        </div>
      )}
      {statusMessage && (
        <p role="status" className="status-message">
          {statusMessage}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
