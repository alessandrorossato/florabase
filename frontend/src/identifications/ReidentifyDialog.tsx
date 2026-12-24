import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  listBotanicalIdentities,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { botanicalIdentityChoice } from "../botanical-identities/names";
import { IdentityCreateDialog } from "../botanical-identities/IdentityCreateDialog";
import { FieldHelp } from "../components/ContextualHelp";
import { FieldLabel } from "../components/FieldLabel";
import { BotanicalName } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import type { PartialDate } from "../plants/api";
import { hasDateDraft } from "../seed-lots/dateControls";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  createIdentification,
  identificationErrorMessage,
  updateIdentification,
  type IdentificationBasis,
  type IdentificationQualifier,
  type IdentificationResponse,
  type IdentificationTargetKind,
} from "./api";
import {
  BASIS_OPTIONS,
  formatQualifiedName,
  QUALIFIER_OPTIONS,
  isGenusLevelName,
  VERIFICATION_LEVEL_OPTIONS,
} from "./format";
import { getT } from "../i18n";
import { identificationsCatalog } from "../i18n/catalogs/identifications";
const t = getT(identificationsCatalog);

export interface ReidentifyDialogProps {
  kind: IdentificationTargetKind;
  recordId: string;
  recordLabel?: string;
  /** Pre-filled taxon for re-identify (R4: supports confirming a cf. to the same taxon). */
  currentIdentityId: string;
  /** Optional list of identities already loaded by the parent screen. */
  identities?: BotanicalIdentityResponse[];
  /** When set, opens in metadata-only correction mode for the current identification row. */
  editing?: IdentificationResponse | null;
  returnFocusTo?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onSaved: (saved: IdentificationResponse) => void;
  onIdentityCreated?: (identity: BotanicalIdentityResponse) => void;
}

const SP_HINT = t("reidentifyDialog.spNeedsAGenusLevel");

export function ReidentifyDialog({
  kind,
  recordId,
  recordLabel,
  currentIdentityId,
  identities: providedIdentities,
  editing = null,
  returnFocusTo,
  onClose,
  onSaved,
  onIdentityCreated,
}: ReidentifyDialogProps) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const csrfToken = activeCsrfToken(auth.state);
  const isEditMode = editing !== null;

  const [loadedIdentities, setLoadedIdentities] = useState<
    BotanicalIdentityResponse[]
  >(providedIdentities ?? []);
  const [createdIdentities, setCreatedIdentities] = useState<
    BotanicalIdentityResponse[]
  >([]);
  const [loadingIdentities, setLoadingIdentities] = useState(
    !isEditMode && providedIdentities === undefined,
  );
  const [creatingQuery, setCreatingQuery] = useState<string | null>(null);

  const [identityId, setIdentityId] = useState(
    editing?.botanical_identity_id ?? currentIdentityId,
  );
  const [qualifier, setQualifier] = useState<IdentificationQualifier>(
    editing?.qualifier ?? "none",
  );
  const [basis, setBasis] = useState<IdentificationBasis>(
    editing?.basis ?? "morphology",
  );
  const [determinedOn, setDeterminedOn] = useState<PartialDate | null>(
    editing?.determined_on ?? null,
  );
  const [determinedBy, setDeterminedBy] = useState(
    editing?.determined_by ?? "",
  );
  const [verificationLevel, setVerificationLevel] = useState<string>(
    editing?.verification_level !== null &&
      editing?.verification_level !== undefined
      ? String(editing.verification_level)
      : "",
  );
  const [receivedAs, setReceivedAs] = useState(editing?.received_as ?? false);
  const [remarks, setRemarks] = useState(editing?.remarks ?? "");
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const draft = JSON.stringify({
    identityId,
    qualifier,
    basis,
    determinedOn,
    determinedBy,
    verificationLevel,
    receivedAs,
    remarks,
  });
  const [baseline] = useState(draft);
  const { dismiss, discardDialog } = useFormDismissal({
    busy: saving || creatingQuery !== null,
    onClose,
    isDirty: () => draft !== baseline || hasDateDraft(form.current),
  });
  const [error, setError] = useState<string | null>(null);

  const ids = {
    identity: useId(),
    qualifier: useId(),
    basis: useId(),
    date: useId(),
    determinedBy: useId(),
    vlev: useId(),
    receivedAs: useId(),
    remarks: useId(),
    error: useId(),
  };

  useEffect(() => {
    if (isEditMode || providedIdentities !== undefined) return;
    const controller = new AbortController();
    void listBotanicalIdentities(capability, controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) {
          setLoadedIdentities(items);
          setLoadingIdentities(false);
        }
      },
      (failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401) {
          sessionExpired();
          return;
        }
        setLoadingIdentities(false);
        setError(t("reidentifyDialog.couldNotLoadBotanicalIdentities"));
      },
    );
    return () => {
      controller.abort();
    };
  }, [capability, isEditMode, providedIdentities, sessionExpired]);

  const allIdentities = useMemo(() => {
    const base = providedIdentities ?? loadedIdentities;
    const byId = new Map<string, BotanicalIdentityResponse>();
    for (const item of base) byId.set(item.id, item);
    for (const item of createdIdentities) byId.set(item.id, item);
    return Array.from(byId.values());
  }, [providedIdentities, loadedIdentities, createdIdentities]);

  const choices = useMemo(
    () => allIdentities.map((item) => botanicalIdentityChoice(item)),
    [allIdentities],
  );

  const selectedIdentity = allIdentities.find((item) => item.id === identityId);
  const previewName = isEditMode
    ? formatQualifiedName(editing.botanical_identity.display_label, qualifier)
    : selectedIdentity
      ? formatQualifiedName(selectedIdentity.display_label, qualifier)
      : null;

  // `sp.` means "species undetermined": it only fits a genus-level (one-word) name.
  const targetScientificName = isEditMode
    ? editing.botanical_identity.scientific_name
    : selectedIdentity?.scientific_name;
  const spAllowed =
    targetScientificName !== undefined &&
    isGenusLevelName(targetScientificName);
  const spBlocked = qualifier === "sp" && !spAllowed;
  // "Inherited from parent" is a system value for derived records, not a user choice.
  const basisOptions = BASIS_OPTIONS.filter(
    (option) =>
      option.value !== "lineage_default" ||
      (isEditMode && editing.basis === "lineage_default"),
  );

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (saving || !csrfToken) return;
    if (!isEditMode && !identityId) {
      setError(t("reidentifyDialog.chooseABotanicalIdentityBefore"));
      return;
    }
    if (spBlocked) {
      setError(SP_HINT);
      return;
    }
    setSaving(true);
    setError(null);
    const parsedVlev =
      verificationLevel === "" ? null : Number(verificationLevel);
    try {
      const saved = isEditMode
        ? await updateIdentification(
            kind,
            recordId,
            editing.id,
            {
              basis,
              qualifier,
              determined_on: determinedOn,
              determined_by: determinedBy.trim() || null,
              verification_level: parsedVlev,
              received_as: receivedAs,
              remarks: remarks.trim() || null,
            },
            csrfToken,
            capability,
          )
        : await createIdentification(
            kind,
            recordId,
            {
              botanical_identity_id: identityId,
              basis,
              qualifier,
              determined_on: determinedOn,
              determined_by: determinedBy.trim() || null,
              verification_level: parsedVlev,
              received_as: receivedAs,
              remarks: remarks.trim() || null,
            },
            csrfToken,
            capability,
          );
      onSaved(saved);
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      setError(identificationErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  const dialogTitle = isEditMode
    ? t("reidentifyDialog.editCurrentIdentificationDetails")
    : t("reidentifyDialog.reIdentifyRecord");

  return (
    <>
      {createPortal(
        <>
          <TaskDialog
            title={dialogTitle}
            className="seed-context-dialog reidentify-dialog"
            returnFocusTo={returnFocusTo}
            dismissOnBackdrop
            onClose={dismiss}
          >
            <h3>{dialogTitle}</h3>
            {recordLabel && (
              <p className="field-help">
                {isEditMode
                  ? t("reidentifyDialog.correctingMetadataForTheLatest", {
                      recordLabel,
                    })
                  : t("reidentifyDialog.recordANewBotanicalDetermination", {
                      recordLabel,
                    })}
              </p>
            )}
            <form
              ref={form}
              onSubmit={(event) => void submit(event)}
              noValidate
            >
              {isEditMode ? (
                <div className="field">
                  <span className="field-label">
                    {t("reidentifyDialog.botanicalIdentity")}
                  </span>
                  <div className="identification-readonly-field">
                    <BotanicalName
                      label={formatQualifiedName(
                        editing.botanical_identity.display_label,
                        qualifier,
                      )}
                    />
                  </div>
                </div>
              ) : (
                <ReferencePicker
                  id={ids.identity}
                  label={t("reidentifyDialog.botanicalIdentity")}
                  required
                  disabled={saving || loadingIdentities}
                  openOnFocus={false}
                  placeholder={
                    loadingIdentities
                      ? t("reidentifyDialog.loadingBotanicalIdentities")
                      : t("reidentifyDialog.searchBotanicalIdentities")
                  }
                  choices={choices}
                  value={identityId}
                  onChange={(nextId) => {
                    setIdentityId(nextId);
                  }}
                  onCreate={(query) => {
                    setCreatingQuery(query);
                  }}
                  createLabel={t("reidentifyDialog.createBotanicalIdentity")}
                  help={t("reidentifyDialog.preFilledWithTheCurrent")}
                />
              )}

              {previewName && (
                <p className="field-help" aria-live="polite">
                  {t("reidentifyDialog.displayedAs")}{" "}
                  <BotanicalName label={previewName} />
                </p>
              )}

              <div className="reidentify-dialog__grid">
                <div className="field">
                  <FieldLabel htmlFor={ids.qualifier} required>
                    {t("reidentifyDialog.qualifier")}
                  </FieldLabel>
                  <select
                    id={ids.qualifier}
                    value={qualifier}
                    disabled={saving}
                    onChange={(event) => {
                      setQualifier(
                        event.currentTarget.value as IdentificationQualifier,
                      );
                    }}
                  >
                    {QUALIFIER_OPTIONS.map((option) => (
                      <option
                        key={option.value}
                        value={option.value}
                        disabled={
                          option.value === "sp" &&
                          !spAllowed &&
                          qualifier !== "sp"
                        }
                      >
                        {option.label}
                      </option>
                    ))}
                  </select>
                  {spBlocked && (
                    <p className="field-help" role="status">
                      {SP_HINT}
                    </p>
                  )}
                </div>

                <div className="field">
                  <FieldLabel htmlFor={ids.basis} required>
                    {t("reidentifyDialog.basis")}
                  </FieldLabel>
                  <select
                    id={ids.basis}
                    value={basis}
                    disabled={saving}
                    onChange={(event) => {
                      setBasis(
                        event.currentTarget.value as IdentificationBasis,
                      );
                    }}
                  >
                    {basisOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <PartialDateField
                id={ids.date}
                label={t("reidentifyDialog.determinedOn")}
                hidePrecisionLabel
                value={determinedOn}
                disabled={saving}
                onChange={(nextDate) => {
                  setDeterminedOn(nextDate);
                }}
              />

              <div className="reidentify-dialog__grid">
                <div className="field">
                  <label htmlFor={ids.determinedBy}>
                    {t("reidentifyDialog.determinedBy")}
                  </label>
                  <input
                    id={ids.determinedBy}
                    type="text"
                    maxLength={200}
                    value={determinedBy}
                    disabled={saving}
                    placeholder={t("reidentifyDialog.optionalPersonOrSource")}
                    onChange={(event) => {
                      setDeterminedBy(event.currentTarget.value);
                    }}
                  />
                </div>

                <div className="field">
                  <label htmlFor={ids.vlev}>
                    {t("reidentifyDialog.verificationLevelItf2")}
                  </label>
                  <select
                    id={ids.vlev}
                    value={verificationLevel}
                    disabled={saving}
                    onChange={(event) => {
                      setVerificationLevel(event.currentTarget.value);
                    }}
                  >
                    <option value="">
                      {t("reidentifyDialog.notRecorded")}
                    </option>
                    {VERIFICATION_LEVEL_OPTIONS.map((option) => (
                      <option key={option.value} value={String(option.value)}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="field">
                <label className="checkbox-label" htmlFor={ids.receivedAs}>
                  <input
                    id={ids.receivedAs}
                    type="checkbox"
                    checked={receivedAs}
                    disabled={saving}
                    onChange={(event) => {
                      setReceivedAs(event.currentTarget.checked);
                    }}
                  />
                  <span>
                    {t("reidentifyDialog.receivedUnderThisNameVendor")}
                  </span>
                </label>
              </div>

              <div className="field">
                <label htmlFor={ids.remarks}>
                  {t("reidentifyDialog.remarks")}
                </label>
                <textarea
                  id={ids.remarks}
                  rows={3}
                  maxLength={20000}
                  value={remarks}
                  disabled={saving}
                  placeholder={t(
                    "reidentifyDialog.diagnosticFeaturesFlowerCharactersKey",
                  )}
                  onChange={(event) => {
                    setRemarks(event.currentTarget.value);
                  }}
                />
                <FieldHelp id={`${ids.remarks}-help`}>
                  {t("reidentifyDialog.optionalNotesRetainedOnThis")}
                </FieldHelp>
              </div>

              {error && (
                <p id={ids.error} className="form-error" role="alert">
                  {error}
                </p>
              )}

              <div className="dialog-actions">
                <button
                  type="button"
                  className="button--secondary"
                  disabled={saving}
                  onClick={dismiss}
                >
                  {t("reidentifyDialog.cancel")}
                </button>
                <button type="submit" disabled={saving || !csrfToken}>
                  {saving
                    ? t("reidentifyDialog.saving")
                    : isEditMode
                      ? t("reidentifyDialog.saveDetails")
                      : t("reidentifyDialog.saveIdentification")}
                </button>
              </div>
            </form>
          </TaskDialog>
          {discardDialog}
        </>,
        document.body,
      )}

      {creatingQuery !== null && (
        <IdentityCreateDialog
          initialName={creatingQuery}
          onClose={() => {
            setCreatingQuery(null);
          }}
          onCreated={(created) => {
            setCreatedIdentities((prev) => [...prev, created]);
            setIdentityId(created.id);
            setCreatingQuery(null);
            onIdentityCreated?.(created);
          }}
        />
      )}
    </>
  );
}
