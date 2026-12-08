import { useId, useRef, useState, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { FieldLabel } from "../components/FieldLabel";
import { TaskDialog } from "../components/TaskDialog";
import {
  conflictExistingId,
  createBotanicalIdentity,
  getBotanicalIdentity,
  validationMessages,
  type BotanicalIdentityResponse,
} from "./api";
import { CommonNamesField } from "./CommonNamesField";
import { type CommonNameDraft, commonNamesToPayload } from "./names";
import { WfoNameInput } from "./WfoNameInput";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
const t = getT(botanicalIdentitiesCatalog);

/**
 * UX-ENTRY-002: create a botanical identity from inside a record form's identity picker.
 * An exact duplicate resolves to the existing identity instead of failing.
 */
export function IdentityCreateDialog({
  initialName,
  onClose,
  onCreated,
}: {
  initialName: string;
  onClose: () => void;
  onCreated: (identity: BotanicalIdentityResponse, existing: boolean) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const token = activeCsrfToken(auth.state);
  const ids = {
    name: useId(),
    cultivar: useId(),
    cultivarGroup: useId(),
    tradeName: useId(),
    authorship: useId(),
    common: useId(),
    error: useId(),
  };
  // The picker's Create button unmounts when the menu closes; return focus to its input.
  const picker = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement
      ? (document.activeElement
          .closest(".reference-picker")
          ?.querySelector<HTMLElement>("input") ?? null)
      : null,
  );
  const [commonNames, setCommonNames] = useState<CommonNameDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (saving || !token) return;
    const data = new FormData(event.currentTarget);
    const value = (name: string) => {
      const item = data.get(name);
      return typeof item === "string" ? item : "";
    };
    setSaving(true);
    setError(null);
    try {
      const structuredCommonNames = commonNamesToPayload(commonNames);
      const identity = await createBotanicalIdentity(
        {
          scientific_name: value("scientific_name"),
          cultivar_name: value("cultivar_name") || null,
          cultivar_group: value("cultivar_group") || null,
          trade_name: value("trade_name") || null,
          authorship: value("authorship") || null,
          common_name: structuredCommonNames.length > 0 ? null : null,
          common_names:
            structuredCommonNames.length > 0
              ? structuredCommonNames
              : undefined,
        },
        token,
        capability,
      );
      onCreated(identity, false);
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      const existing =
        failure instanceof ApiError && failure.status === 409
          ? conflictExistingId(failure)
          : null;
      if (existing) {
        try {
          onCreated(await getBotanicalIdentity(existing, capability), true);
          return;
        } catch {
          setError(
            t("identityCreateDialog.thatBotanicalIdentityAlreadyExists"),
          );
        }
      } else if (failure instanceof ApiError && failure.status === 409) {
        setError(
          t("identityCreateDialog.thatBotanicalIdentityAlreadyExistsSearch"),
        );
      } else if (failure instanceof ApiError && failure.status === 422) {
        setError(validationMessages(failure).join(" "));
      } else {
        setError(t("identityCreateDialog.florabaseCouldNotCreateThis"));
      }
    } finally {
      setSaving(false);
    }
  }

  // Portalled so its form is never nested inside the record form that opened it.
  return createPortal(
    <TaskDialog
      title={t("identityCreateDialog.createBotanicalIdentity")}
      className="seed-context-dialog identity-create-dialog"
      returnFocusTo={picker}
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      <h3>{t("identityCreateDialog.createBotanicalIdentity")}</h3>
      <form
        aria-describedby={error ? ids.error : undefined}
        onSubmit={(event) => void submit(event)}
      >
        <div className="field">
          <FieldLabel required htmlFor={ids.name}>
            {t("identityCreateDialog.scientificName")}
          </FieldLabel>
          <WfoNameInput
            id={ids.name}
            name="scientific_name"
            required
            disabled={saving}
            defaultValue={initialName}
            capability={capability}
          />
        </div>
        <div className="field">
          <label htmlFor={ids.cultivar}>
            {t("identityCreateDialog.cultivar")}
          </label>
          <input id={ids.cultivar} name="cultivar_name" disabled={saving} />
        </div>
        <div className="field">
          <label htmlFor={ids.cultivarGroup}>{t("names.cultivarGroup")}</label>
          <input
            id={ids.cultivarGroup}
            name="cultivar_group"
            maxLength={120}
            placeholder={t("names.cultivarGroupPlaceholder")}
            disabled={saving}
          />
        </div>
        <div className="field">
          <label htmlFor={ids.tradeName}>{t("names.tradeName")}</label>
          <input
            id={ids.tradeName}
            name="trade_name"
            maxLength={120}
            placeholder={t("names.tradeNamePlaceholder")}
            disabled={saving}
          />
        </div>
        <div className="field">
          <label htmlFor={ids.authorship}>{t("names.authorship")}</label>
          <input
            id={ids.authorship}
            name="authorship"
            maxLength={255}
            placeholder={t("names.authorshipPlaceholder")}
            disabled={saving}
          />
        </div>
        <CommonNamesField
          idPrefix={ids.common}
          value={commonNames}
          onChange={setCommonNames}
          disabled={saving}
        />
        {error && (
          <p role="alert" id={ids.error}>
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="submit" disabled={saving}>
            {saving
              ? t("identityCreateDialog.creating")
              : t("identityCreateDialog.createIdentity")}
          </button>
          <button
            type="button"
            className="button--secondary"
            disabled={saving}
            onClick={onClose}
          >
            {t("identityCreateDialog.cancel")}
          </button>
        </div>
      </form>
    </TaskDialog>,
    document.body,
  );
}
