import {
  useEffect,
  useId,
  useMemo,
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
import { IdentityCreateDialog } from "../botanical-identities/IdentityCreateDialog";
import { FieldHelp } from "../components/ContextualHelp";
import { FieldLabel } from "../components/FieldLabel";
import { BotanicalName } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import type { PartialDate } from "../plants/api";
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

const SP_HINT =
  "sp. needs a genus-level identity (for example Hoya). Pick the genus, or use cf., aff. or provisional.";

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
        setError("Could not load botanical identities. Close and try again.");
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
    () =>
      allIdentities.map((item) => ({
        id: item.id,
        label: item.display_label,
        scientificName: item.scientific_name,
        description: item.common_name ?? undefined,
      })),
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
      setError("Choose a botanical identity before saving.");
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
    ? "Edit current identification details"
    : "Re-identify record";

  return (
    <>
      {createPortal(
        <TaskDialog
          title={dialogTitle}
          className="seed-context-dialog reidentify-dialog"
          returnFocusTo={returnFocusTo}
          onClose={() => {
            if (!saving && creatingQuery === null) onClose();
          }}
        >
          <h3>{dialogTitle}</h3>
          {recordLabel && (
            <p className="field-help">
              {isEditMode
                ? `Correcting metadata for the latest identification of ${recordLabel}. To change the taxon, use Re-identify instead.`
                : `Record a new botanical determination for ${recordLabel}. Previous identifications stay in history.`}
            </p>
          )}
          <form onSubmit={(event) => void submit(event)} noValidate>
            {isEditMode ? (
              <div className="field">
                <span className="field-label">Botanical identity</span>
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
                label="Botanical identity"
                required
                disabled={saving || loadingIdentities}
                openOnFocus={false}
                placeholder={
                  loadingIdentities
                    ? "Loading botanical identities…"
                    : "Search botanical identities…"
                }
                choices={choices}
                value={identityId}
                onChange={(nextId) => {
                  setIdentityId(nextId);
                }}
                onCreate={(query) => {
                  setCreatingQuery(query);
                }}
                createLabel="Create botanical identity"
                help="Pre-filled with the current identity so you can also confirm a provisional name."
              />
            )}

            {previewName && (
              <p className="field-help" aria-live="polite">
                Displayed as: <BotanicalName label={previewName} />
              </p>
            )}

            <div className="reidentify-dialog__grid">
              <div className="field">
                <FieldLabel htmlFor={ids.qualifier} required>
                  Qualifier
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
                  Basis
                </FieldLabel>
                <select
                  id={ids.basis}
                  value={basis}
                  disabled={saving}
                  onChange={(event) => {
                    setBasis(event.currentTarget.value as IdentificationBasis);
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
              label="Determined on"
              hidePrecisionLabel
              value={determinedOn}
              disabled={saving}
              onChange={(nextDate) => {
                setDeterminedOn(nextDate);
              }}
            />

            <div className="reidentify-dialog__grid">
              <div className="field">
                <label htmlFor={ids.determinedBy}>Determined by</label>
                <input
                  id={ids.determinedBy}
                  type="text"
                  maxLength={200}
                  value={determinedBy}
                  disabled={saving}
                  placeholder="Optional person or source"
                  onChange={(event) => {
                    setDeterminedBy(event.currentTarget.value);
                  }}
                />
              </div>

              <div className="field">
                <label htmlFor={ids.vlev}>Verification level (ITF2)</label>
                <select
                  id={ids.vlev}
                  value={verificationLevel}
                  disabled={saving}
                  onChange={(event) => {
                    setVerificationLevel(event.currentTarget.value);
                  }}
                >
                  <option value="">Not recorded</option>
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
                <span>Received under this name (vendor or donor label)</span>
              </label>
            </div>

            <div className="field">
              <label htmlFor={ids.remarks}>Remarks</label>
              <textarea
                id={ids.remarks}
                rows={3}
                maxLength={20000}
                value={remarks}
                disabled={saving}
                placeholder="Diagnostic features, flower characters, key or reference used…"
                onChange={(event) => {
                  setRemarks(event.currentTarget.value);
                }}
              />
              <FieldHelp id={`${ids.remarks}-help`}>
                Optional notes retained on this identification entry.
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
                onClick={onClose}
              >
                Cancel
              </button>
              <button type="submit" disabled={saving || !csrfToken}>
                {saving
                  ? "Saving…"
                  : isEditMode
                    ? "Save details"
                    : "Save identification"}
              </button>
            </div>
          </form>
        </TaskDialog>,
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
