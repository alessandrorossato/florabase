import { useRef, useState, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import {
  conflictExistingId,
  createBotanicalIdentity,
  getBotanicalIdentity,
  identityErrorSpec,
  type BotanicalIdentityResponse,
} from "./api";
import { blankIdentityNames, identityNamesPayload } from "./identityNameForm";
import { IdentityNameFields } from "./IdentityNameFields";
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
  // The picker's Create button unmounts when the menu closes; return focus to its input.
  const picker = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement
      ? (document.activeElement
          .closest(".reference-picker")
          ?.querySelector<HTMLElement>("input:not([type='hidden'])") ?? null)
      : null,
  );
  const [names, setNames] = useState(() => blankIdentityNames(initialName));
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const { dismiss, discardDialog } = useFormDismissal({
    busy: saving,
    onClose,
    isDirty: () =>
      JSON.stringify(names) !== JSON.stringify(blankIdentityNames(initialName)),
  });

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    event.stopPropagation();
    if (saving || !token) return;
    const found = collectErrors(event.currentTarget);
    setErrors(found);
    if (found.length) return;
    setSaving(true);
    try {
      const payload = identityNamesPayload(names);
      const identity = await createBotanicalIdentity(
        {
          ...payload,
          common_names: payload.common_names?.length
            ? payload.common_names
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
    <>
      <TaskDialog
        title={t("identityCreateDialog.createBotanicalIdentity")}
        className="seed-context-dialog identity-create-dialog"
        returnFocusTo={picker}
        dismissOnBackdrop
        onClose={dismiss}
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
              onClick={dismiss}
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
          <IdentityNameFields
            values={names}
            onChange={(patch) => {
              setNames((current) => ({ ...current, ...patch }));
            }}
            disabled={saving}
            suggestWith={capability}
          />
        </FormLayout>
      </TaskDialog>
      {discardDialog}
    </>,
    document.body,
  );
}
