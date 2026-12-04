import { useEffect, useState, type SyntheticEvent } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { PageHeader } from "../components/ReferenceUI";
import { ErrorState, LoadingState, Page } from "../components/WorkspaceUI";
import { formText } from "../media/helpers";
import {
  getApplicationSettings,
  saveApplicationSettings,
  type ApplicationSettings,
} from "./api";
import "./settings.css";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

type Load =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; settings: ApplicationSettings };

/** Settings → Media: installation-wide defaults for new media. */
export function MediaSettingsScreen() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    getApplicationSettings(capability, controller.signal)
      .then((settings) => {
        setLoad({ status: "ready", settings });
      })
      .catch((failure: unknown) => {
        if (isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setLoad({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [attempt, capability, sessionExpired]);

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = activeCsrfToken(auth.state);
    if (!token || saving) return;
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setMessage("");
    setError("");
    try {
      // Preserve the latest QR and label preferences edited elsewhere.
      const latest = await getApplicationSettings(capability);
      const saved = await saveApplicationSettings(
        {
          ...latest,
          media_save_local_copy_default: form.get("save_local_copy") === "on",
          media_default_attribution: formText(form, "attribution") || null,
          media_default_licence_label: formText(form, "licence_label") || null,
          media_default_licence_url: formText(form, "licence_url") || null,
        },
        token,
        capability,
      );
      setLoad({ status: "ready", settings: saved });
      setMessage(t("mediaSettingsScreen.mediaSettingsSaved"));
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else
        setError(
          failure instanceof ApiError && failure.status === 422
            ? t("mediaSettingsScreen.checkTheDefaultsTheLicence")
            : t("mediaSettingsScreen.couldNotSaveMediaSettings"),
        );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Page className="settings-workspace" titleId="media-settings-heading">
      <PageHeader
        title={t("mediaSettingsScreen.media")}
        titleId="media-settings-heading"
        eyebrow={t("mediaSettingsScreen.settings")}
        description={t("mediaSettingsScreen.defaultsForNewPhotosAnd")}
      />
      <div className="settings-content">
        {load.status === "loading" ? (
          <LoadingState>
            {t("mediaSettingsScreen.loadingMediaSettings")}
          </LoadingState>
        ) : load.status === "error" ? (
          <ErrorState
            onRetry={() => {
              setLoad({ status: "loading" });
              setAttempt((value) => value + 1);
            }}
          >
            {t("mediaSettingsScreen.couldNotLoadMediaSettings")}
          </ErrorState>
        ) : (
          <form
            key={JSON.stringify(load.settings)}
            onSubmit={(event) => {
              void submit(event);
            }}
            className="settings-content"
          >
            <section
              className="settings-panel"
              aria-labelledby="media-settings-copy"
            >
              <h3 id="media-settings-copy">
                {t("mediaSettingsScreen.externalImages")}
              </h3>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  name="save_local_copy"
                  defaultChecked={load.settings.media_save_local_copy_default}
                  disabled={saving}
                />
                {t("mediaSettingsScreen.preSelectSaveALocal")}
              </label>
              <p className="field-help">
                {t("mediaSettingsScreen.thisOnlySetsTheInitial")}
              </p>
            </section>
            <section
              className="settings-panel"
              aria-labelledby="media-settings-credit"
            >
              <h3 id="media-settings-credit">
                {t("mediaSettingsScreen.yourUploads")}
              </h3>
              <p className="field-help">
                {t("mediaSettingsScreen.prefilledWhenYouUploadYour")}
              </p>
              <label htmlFor="media-settings-attribution">
                {t("mediaSettingsScreen.defaultAttribution")}
              </label>
              <textarea
                id="media-settings-attribution"
                name="attribution"
                maxLength={2000}
                defaultValue={load.settings.media_default_attribution ?? ""}
                disabled={saving}
              />
              <label htmlFor="media-settings-licence">
                {t("mediaSettingsScreen.defaultLicenceLabel")}
              </label>
              <input
                id="media-settings-licence"
                name="licence_label"
                maxLength={2000}
                defaultValue={load.settings.media_default_licence_label ?? ""}
                disabled={saving}
              />
              <label htmlFor="media-settings-licence-url">
                {t("mediaSettingsScreen.defaultLicenceUrl")}
              </label>
              <input
                id="media-settings-licence-url"
                name="licence_url"
                type="url"
                inputMode="url"
                maxLength={2048}
                defaultValue={load.settings.media_default_licence_url ?? ""}
                disabled={saving}
              />
            </section>
            {error && (
              <p role="alert" className="notice notice--error">
                {error}
              </p>
            )}
            {message && (
              <p role="status" className="notice notice--success">
                {message}
              </p>
            )}
            <div className="actions">
              <button type="submit" disabled={saving}>
                {saving
                  ? t("mediaSettingsScreen.saving")
                  : t("mediaSettingsScreen.saveMediaSettings")}
              </button>
            </div>
          </form>
        )}
      </div>
    </Page>
  );
}
