import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { BotanicalNativeRangeManager } from "../botanical-profiles/BotanicalNativeRangeManager";
import { BotanicalProfilePanel } from "../botanical-profiles/BotanicalProfilePanel";
import { ActionButton } from "../components/Action";
import { EditWorkspace } from "../components/EditWorkspace";
import { FormLayout, FormSection } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import { componentsCatalog } from "../i18n/catalogs/components";
import { BotanicalIdentityCover } from "../photos/BotanicalIdentityCover";
import {
  identityErrorSpec,
  updateBotanicalIdentity,
  type BotanicalIdentityResponse,
} from "./api";
import {
  identityNames,
  identityNamesPayload,
  type IdentityNameSuggestion,
} from "./identityNameForm";
import {
  identityEditorParts,
  type IdentityEditorPart,
} from "./identityEditorParts";
import { IdentityNameFields } from "./IdentityNameFields";
const t = getT(botanicalIdentitiesCatalog);
const tComponents = getT(componentsCatalog);

const partLabels: Record<IdentityEditorPart, string> = {
  identity: t("botanicalIdentityScreen.identity"),
  reference: t("botanicalIdentityScreen.reference"),
  "native-range": t("botanicalIdentityScreen.nativeRange"),
  media: t("botanicalIdentityScreen.media"),
};
type EditState = (dirty: boolean, pending: boolean) => void;

const nameErrorSpec = {
  ...identityErrorSpec,
  codeMessages: {
    botanical_identity_conflict: t(
      "botanicalIdentityScreen.anotherBotanicalIdentityAlreadyUses",
    ),
  },
  fallback: t("botanicalIdentityScreen.florabaseCouldNotSaveThis"),
};

function NamesForm({
  identity,
  csrfToken,
  suggestion,
  onSaved,
  onEditStateChange,
}: {
  identity: BotanicalIdentityResponse;
  csrfToken: string;
  suggestion?: IdentityNameSuggestion | null;
  onSaved: (identity: BotanicalIdentityResponse) => Promise<void>;
  onEditStateChange: EditState;
}) {
  const { capability, sessionExpired } = useAuth();
  const [values, setValues] = useState(() =>
    identityNames(identity, suggestion),
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const dirty =
    JSON.stringify(identityNamesPayload(values)) !==
    JSON.stringify(identityNamesPayload(identityNames(identity)));
  useEffect(() => {
    onEditStateChange(dirty, saving);
  }, [dirty, saving, onEditStateChange]);

  async function save(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (saving) return;
    setSaved(false);
    const found = collectErrors(event.currentTarget);
    setErrors(found);
    if (found.length) return;
    setSaving(true);
    try {
      const updated = await updateBotanicalIdentity(
        identity.id,
        identityNamesPayload(values),
        csrfToken,
        capability,
      );
      await onSaved(updated);
      setValues(identityNames(updated));
      setSaved(true);
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) sessionExpired();
      else setErrors(formErrorsFrom(error, nameErrorSpec));
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormLayout
      errors={errors}
      pending={saving}
      onSubmit={(event) => void save(event)}
      header={
        saved && (
          <p role="status">
            {t("botanicalIdentityScreen.botanicalIdentitySaved")}
          </p>
        )
      }
      cancel={
        <button
          className="button--secondary"
          type="button"
          disabled={saving}
          onClick={() => {
            setValues(identityNames(identity));
            setErrors([]);
            setSaved(false);
          }}
        >
          {t("botanicalIdentityScreen.resetIdentityChanges")}
        </button>
      }
      submit={
        <button className="button--primary" type="submit" disabled={saving}>
          {saving
            ? t("botanicalIdentityScreen.saving")
            : t("botanicalIdentityScreen.saveChanges")}
        </button>
      }
    >
      <FormSection
        id="names"
        title={t("botanicalIdentityScreen.botanicalName")}
      >
        <IdentityNameFields
          values={values}
          disabled={saving}
          onChange={(patch) => {
            setSaved(false);
            setValues((current) => ({ ...current, ...patch }));
          }}
        />
      </FormSection>
    </FormLayout>
  );
}

/**
 * Four forms that save on their own, one shown at a time. All stay mounted, so unsaved values
 * survive moving between them and the list marks the parts that hold some.
 */
export function IdentityEditor({
  identity,
  csrfToken,
  initialPart,
  reviewWcvp = false,
  suggestion,
  onSaved,
  onClose,
  onEditStateChange,
  returnFocusTo,
}: {
  identity: BotanicalIdentityResponse;
  csrfToken: string;
  initialPart: IdentityEditorPart;
  /** Start with the Kew name search open. */
  reviewWcvp?: boolean;
  suggestion?: IdentityNameSuggestion | null;
  onSaved: (identity: BotanicalIdentityResponse) => Promise<void>;
  onClose: () => void;
  onEditStateChange: EditState;
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const [active, setActive] = useState(initialPart);
  const [states, setStates] = useState<
    Partial<Record<IdentityEditorPart, { dirty: boolean; pending: boolean }>>
  >({});
  const report = useCallback(
    (part: IdentityEditorPart, dirty: boolean, pending: boolean) => {
      setStates((current) => ({ ...current, [part]: { dirty, pending } }));
    },
    [],
  );
  const namesState = useCallback<EditState>(
    (dirty, pending) => {
      report("identity", dirty, pending);
    },
    [report],
  );
  const referenceState = useCallback<EditState>(
    (dirty, pending) => {
      report("reference", dirty, pending);
    },
    [report],
  );
  const rangeState = useCallback<EditState>(
    (dirty, pending) => {
      report("native-range", dirty, pending);
    },
    [report],
  );
  const mediaState = useCallback<EditState>(
    (dirty, pending) => {
      report("media", dirty, pending);
    },
    [report],
  );
  const dirty = Object.values(states).some((state) => state.dirty);
  const pending = Object.values(states).some((state) => state.pending);
  useEffect(() => {
    onEditStateChange(dirty, pending);
  }, [dirty, pending, onEditStateChange]);

  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const current = document.activeElement;
      if (
        current?.matches("input, select, textarea") &&
        root.current?.contains(current)
      )
        return;
      root.current
        ?.querySelector<HTMLElement>(
          `[data-part="${initialPart}"] :is(input:not([type='hidden']), select, textarea, button)`,
        )
        ?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [initialPart]);

  const content: Record<IdentityEditorPart, ReactNode> = {
    identity: (
      <NamesForm
        identity={identity}
        csrfToken={csrfToken}
        suggestion={suggestion}
        onSaved={onSaved}
        onEditStateChange={namesState}
      />
    ),
    reference: (
      <BotanicalProfilePanel
        identityId={identity.id}
        includeNativeRange={false}
        startEditing
        onEditStateChange={referenceState}
      />
    ),
    "native-range": (
      <BotanicalNativeRangeManager
        identityId={identity.id}
        scientificName={identity.scientific_name}
        reviewWcvp={reviewWcvp}
        onEditStateChange={rangeState}
      />
    ),
    media: (
      <BotanicalIdentityCover
        csrfToken={csrfToken}
        onEditStateChange={mediaState}
        identityId={identity.id}
        identityLabel={identity.display_label}
      />
    ),
  };

  return (
    <EditWorkspace
      title={t("botanicalIdentityScreen.editBotanicalIdentity")}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <section
        className="identity-editor"
        ref={root}
        aria-label={t(
          "botanicalIdentityScreen.editBotanicalIdentityDisplayLabel",
          { display_label: identity.display_label },
        )}
      >
        <div className="identity-editor-dialog-header">
          <h2>{t("botanicalIdentityScreen.editBotanicalIdentity")}</h2>
          <ActionButton
            icon="close"
            variant="quiet"
            disabled={pending}
            onClick={onClose}
          >
            {tComponents("bottomSheet.close")}
          </ActionButton>
        </div>
        <nav
          className="identity-editor__parts"
          aria-label={t(
            "botanicalIdentityScreen.botanicalIdentityEditSections",
          )}
        >
          <ul>
            {identityEditorParts.map((id) => (
              <li key={id}>
                <button
                  type="button"
                  aria-current={id === active || undefined}
                  disabled={pending}
                  onClick={() => {
                    setActive(id);
                  }}
                >
                  {partLabels[id]}{" "}
                  {states[id]?.dirty && (
                    <span className="identity-editor__unsaved">
                      {t("botanicalIdentityScreen.unsaved")}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {identityEditorParts.map((id) => (
          <div
            key={id}
            className="identity-editor__part"
            data-part={id}
            hidden={id !== active}
          >
            {content[id]}
          </div>
        ))}
      </section>
    </EditWorkspace>
  );
}
