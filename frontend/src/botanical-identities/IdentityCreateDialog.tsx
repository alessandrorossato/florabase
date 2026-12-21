import { useId, useRef, useState, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { Field } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { TaskDialog } from "../components/TaskDialog";
import {
  conflictExistingId,
  createBotanicalIdentity,
  getBotanicalIdentity,
  identityErrorSpec,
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
  };
  // The picker's Create button unmounts when the menu closes; return focus to its input.
  const picker = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement
      ? (document.activeElement
          .closest(".reference-picker")
          ?.querySelector<HTMLElement>("input:not([type='hidden'])") ?? null)
      : null,
  );
  const [commonNames, setCommonNames] = useState<CommonNameDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    event.stopPropagation();
    if (saving || !token) return;
    const found = collectErrors(event.currentTarget);
    setErrors(found);
    if (found.length) return;
    const data = new FormData(event.currentTarget);
    const value = (name: string) => {
      const item = data.get(name);
      return typeof item === "string" ? item : "";
    };
    setSaving(true);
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
          setErrors([
            {
              field: "scientific_name",
              message: t(
                "identityCreateDialog.thatBotanicalIdentityAlreadyExists",
              ),
            },
          ]);
        }
      } else if (failure instanceof ApiError && failure.status === 409) {
        setErrors([
          {
            field: "scientific_name",
            message: t(
              "identityCreateDialog.thatBotanicalIdentityAlreadyExistsSearch",
            ),
          },
        ]);
      } else {
        setErrors(
          formErrorsFrom(failure, {
            ...identityErrorSpec,
            fallback: t("identityCreateDialog.florabaseCouldNotCreateThis"),
          }),
        );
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
      <FormLayout
        errors={errors}
        pending={saving}
        onSubmit={(event) => void submit(event)}
        header={<h2>{t("identityCreateDialog.createBotanicalIdentity")}</h2>}
        cancel={
          <button
            type="button"
            className="button--secondary"
            disabled={saving}
            onClick={onClose}
          >
            {t("identityCreateDialog.cancel")}
          </button>
        }
        submit={
          <button type="submit" className="button--primary" disabled={saving}>
            {saving
              ? t("identityCreateDialog.creating")
              : t("identityCreateDialog.createIdentity")}
          </button>
        }
      >
        <Field
          name="scientific_name"
          id={ids.name}
          label={t("identityCreateDialog.scientificName")}
          required
        >
          {(control) => (
            <WfoNameInput
              {...control}
              disabled={saving}
              defaultValue={initialName}
              capability={capability}
            />
          )}
        </Field>
        <Field
          name="cultivar_name"
          id={ids.cultivar}
          label={t("identityCreateDialog.cultivar")}
        >
          {(control) => <input {...control} disabled={saving} />}
        </Field>
        <Field
          name="cultivar_group"
          id={ids.cultivarGroup}
          label={t("names.cultivarGroup")}
        >
          {(control) => (
            <input
              {...control}
              maxLength={120}
              placeholder={t("names.cultivarGroupPlaceholder")}
              disabled={saving}
            />
          )}
        </Field>
        <Field
          name="trade_name"
          id={ids.tradeName}
          label={t("names.tradeName")}
        >
          {(control) => (
            <input
              {...control}
              maxLength={120}
              placeholder={t("names.tradeNamePlaceholder")}
              disabled={saving}
            />
          )}
        </Field>
        <Field
          name="authorship"
          id={ids.authorship}
          label={t("names.authorship")}
        >
          {(control) => (
            <input
              {...control}
              maxLength={255}
              placeholder={t("names.authorshipPlaceholder")}
              disabled={saving}
            />
          )}
        </Field>
        <CommonNamesField
          idPrefix={ids.common}
          fieldName="common_names"
          value={commonNames}
          onChange={setCommonNames}
          disabled={saving}
        />
      </FormLayout>
    </TaskDialog>,
    document.body,
  );
}
