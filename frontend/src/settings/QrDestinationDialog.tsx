import { useState, type SyntheticEvent } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { TaskDialog } from "../components/TaskDialog";
import {
  publicQrValidationMessage,
  savePublicQrBaseUrl,
  type ApplicationSettings,
} from "./api";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

export function QrDestinationDialog({
  value,
  onSaved,
  onClose,
}: {
  value: string | null;
  onSaved: (settings: ApplicationSettings) => void;
  onClose: () => void;
}) {
  const auth = useAuth();
  const [draft, setDraft] = useState(value ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const dirty = draft !== (value ?? "");
  function dismiss() {
    if (saving) return;
    if (discard) {
      setDiscard(false);
      return;
    }
    if (dirty) setDiscard(true);
    else onClose();
  }
  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = activeCsrfToken(auth.state);
    if (!token) return;
    setSaving(true);
    setError("");
    try {
      const settings = await savePublicQrBaseUrl(draft, token, auth.capability);
      onSaved(settings);
      onClose();
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        auth.sessionExpired();
      else
        setError(
          failure instanceof ApiError && failure.status === 422
            ? publicQrValidationMessage
            : t("qrDestinationDialog.couldNotSaveTheQr"),
        );
    } finally {
      setSaving(false);
    }
  }
  return (
    <TaskDialog
      title={t("qrDestinationDialog.qrDestination")}
      className="qr-destination-dialog"
      onClose={dismiss}
      dismissOnBackdrop
    >
      <h3>{t("qrDestinationDialog.qrDestination")}</h3>
      <form
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <label htmlFor="labels-qr-base-url">
          {t("qrDestinationDialog.publicQrBaseUrl")}
        </label>
        <input
          id="labels-qr-base-url"
          type="url"
          inputMode="url"
          maxLength={200}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setError("");
          }}
          aria-describedby="labels-qr-base-help"
          disabled={saving}
        />
        <p id="labels-qr-base-help" className="field-help">
          {t("qrDestinationDialog.printedQrCodesWillOpen")}
        </p>
        {error && (
          <p role="alert" className="notice notice--error">
            {error}
          </p>
        )}
        {discard ? (
          <div className="qr-discard" role="alert">
            <p>{t("qrDestinationDialog.discardUnsavedQrDestinationChanges")}</p>
            <div className="actions">
              <button
                type="button"
                className="button--secondary"
                onClick={() => {
                  setDiscard(false);
                }}
              >
                {t("qrDestinationDialog.continueEditing")}
              </button>
              <button
                type="button"
                className="button--danger"
                onClick={onClose}
              >
                {t("qrDestinationDialog.discardChanges")}
              </button>
            </div>
          </div>
        ) : (
          <div className="actions">
            <button
              type="button"
              className="button--secondary"
              disabled={saving}
              onClick={dismiss}
            >
              {t("qrDestinationDialog.cancel")}
            </button>
            <button type="submit" disabled={saving || !dirty}>
              {saving
                ? t("qrDestinationDialog.saving")
                : t("qrDestinationDialog.save")}
            </button>
          </div>
        )}
      </form>
    </TaskDialog>
  );
}
