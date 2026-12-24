import { useCanWrite } from "../auth/useCanWrite";
import {
  useEffect,
  useRef,
  useState,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { FieldLabel } from "../components/FieldLabel";
import { BotanicalName } from "../components/ReferenceUI";
import {
  conflictExistingId,
  correctBotanicalIdentityAcceptedName,
  createBotanicalIdentitySynonym,
  deleteBotanicalIdentitySynonym,
  getBotanicalIdentityReconciliation,
  mergeDuplicateBotanicalIdentity,
  updateBotanicalIdentitySynonym,
  validationMessages,
  type AcceptedNameSuggestionResponse,
  type BotanicalIdentityResponse,
  type CollidingIdentitySummary,
  type IdentityHistoricalNameResponse,
  type IdentityReconciliationResponse,
} from "./api";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import { formatDate } from "../i18n/format";
const t = getT(botanicalIdentitiesCatalog);

const STATUS_KIND_LABELS: Record<string, string> = {
  initial_recorded: t(
    "identityReconciliationPanel.originalAcquisitionRecordedName",
  ),
  former_accepted: t("identityReconciliationPanel.formerAcceptedName"),
  merged_duplicate: t(
    "identityReconciliationPanel.mergedDuplicateIdentityName",
  ),
  source_synonym: t("identityReconciliationPanel.sourceSynonym"),
  operator_synonym: t("identityReconciliationPanel.operatorSynonym"),
};

const BADGE_LABELS: Record<string, { label: string; className: string }> = {
  initial_recorded: {
    label: t("identityReconciliationPanel.originalRecorded"),
    className: "ui-badge name-badge name-badge--original",
  },
  former_accepted: {
    label: t("identityReconciliationPanel.formerAccepted"),
    className: "ui-badge name-badge name-badge--historical",
  },
  merged_duplicate: {
    label: t("identityReconciliationPanel.mergedDuplicate"),
    className: "ui-badge name-badge name-badge--historical",
  },
  source_synonym: {
    label: t("identityReconciliationPanel.sourceSynonym"),
    className: "ui-badge name-badge name-badge--source",
  },
  operator_synonym: {
    label: t("identityReconciliationPanel.operatorSynonym"),
    className: "ui-badge name-badge name-badge--operator",
  },
};

type SourceAssessment =
  IdentityReconciliationResponse["source_assessments"][number];

interface SynonymFormValues {
  scientific_name: string;
  cultivar_name: string;
  common_name: string;
  authorship: string;
  source_citation: string;
}

const EMPTY_SYNONYM_FORM: SynonymFormValues = {
  scientific_name: "",
  cultivar_name: "",
  common_name: "",
  authorship: "",
  source_citation: "",
};

interface SynonymErrorState {
  message: string;
  existingId: string | null;
}

function errorMessage(error: unknown, fallback: string): string {
  if (
    error instanceof ApiError &&
    typeof error.body === "object" &&
    error.body !== null &&
    "detail" in error.body
  ) {
    const detail = (error.body as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim() !== "") {
      return detail;
    }
    if (
      typeof detail === "object" &&
      detail !== null &&
      "message" in detail &&
      typeof (detail as { message?: unknown }).message === "string"
    ) {
      return (detail as { message: string }).message;
    }
  }
  return fallback;
}

function parseSynonymApiError(
  error: unknown,
  fallback: string,
): SynonymErrorState {
  if (error instanceof ApiError && error.status === 422) {
    return {
      message: validationMessages(error).join(" "),
      existingId: null,
    };
  }
  return {
    message: errorMessage(error, fallback),
    existingId: error instanceof ApiError ? conflictExistingId(error) : null,
  };
}

function deriveIdentitySynonyms(
  names: IdentityHistoricalNameResponse[],
  activeScientificName: string,
  activeCultivarName: string | null | undefined,
): string[] {
  const activeScientific = activeScientificName.trim().toLowerCase();
  const activeCultivar = (activeCultivarName ?? "").trim().toLowerCase();
  const seen = new Set<string>();
  const result: string[] = [];
  for (const row of names) {
    const rowScientific = row.scientific_name.trim().toLowerCase();
    const rowCultivar = (row.cultivar_name ?? "").trim().toLowerCase();
    if (rowScientific === activeScientific && rowCultivar === activeCultivar) {
      continue;
    }
    if (!seen.has(row.scientific_name)) {
      seen.add(row.scientific_name);
      result.push(row.scientific_name);
    }
  }
  return result;
}

function sourceCitationLabel(assessment: SourceAssessment): string {
  const provider = assessment.source_provider.toUpperCase();
  const text = assessment.source_version
    ? `${provider} ${assessment.source_version}`
    : provider;
  return text.slice(0, 64);
}

function prefillFromAssessment(
  assessment: SourceAssessment,
  currentScientificName: string,
): SynonymFormValues | null {
  const currentLower = currentScientificName.trim().toLowerCase();
  const matched = assessment.scientific_name?.trim() ?? "";
  if (matched && matched.toLowerCase() !== currentLower) {
    return {
      scientific_name: matched,
      cultivar_name: "",
      common_name: "",
      authorship: assessment.authorship?.trim() ?? "",
      source_citation: sourceCitationLabel(assessment),
    };
  }
  const accepted = assessment.accepted_scientific_name?.trim() ?? "";
  if (accepted && accepted.toLowerCase() !== currentLower) {
    return {
      scientific_name: accepted,
      cultivar_name: "",
      common_name: "",
      authorship: assessment.accepted_authorship?.trim() ?? "",
      source_citation: sourceCitationLabel(assessment),
    };
  }
  return null;
}

function formatDateLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : formatDate(parsed, undefined, "device");
}

function OperatorSynonymForm({
  mode,
  idPrefix,
  values,
  error,
  busy,
  scientificInputRef,
  onChange,
  onSubmit,
  onCancel,
}: {
  mode: "add" | "edit";
  idPrefix: string;
  values: SynonymFormValues;
  error: SynonymErrorState | null;
  busy: boolean;
  scientificInputRef: RefObject<HTMLInputElement | null>;
  onChange: (next: SynonymFormValues) => void;
  onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const title =
    mode === "add"
      ? t("identityReconciliationPanel.addOperatorSynonym")
      : t("identityReconciliationPanel.editOperatorSynonym");
  const submitLabel =
    mode === "add"
      ? busy
        ? t("identityReconciliationPanel.savingSynonym")
        : t("identityReconciliationPanel.saveOperatorSynonym")
      : busy
        ? t("identityReconciliationPanel.updatingSynonym")
        : t("identityReconciliationPanel.saveSynonymChanges");

  return (
    <form
      className="notice synonym-editor-form"
      aria-label={title}
      noValidate
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) {
          event.stopPropagation();
          onCancel();
        }
      }}
      onSubmit={onSubmit}
    >
      <h5>{title}</h5>
      {error && (
        <div
          id={`${idPrefix}-error`}
          className="notice notice--error"
          role="alert"
        >
          <p>{error.message}</p>
          {error.existingId && (
            <p>
              <a href={`#/identities/${error.existingId}?tab=taxonomy`}>
                {t(
                  "identityReconciliationPanel.inspectCollidingBotanicalIdentity",
                )}
              </a>
            </p>
          )}
        </div>
      )}
      <div className="field">
        <FieldLabel required htmlFor={`${idPrefix}-scientific-name`}>
          {t("identityReconciliationPanel.synonymScientificName")}
        </FieldLabel>
        <input
          ref={scientificInputRef}
          id={`${idPrefix}-scientific-name`}
          required
          maxLength={255}
          disabled={busy}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${idPrefix}-error` : undefined}
          value={values.scientific_name}
          onChange={(event) => {
            onChange({ ...values, scientific_name: event.currentTarget.value });
          }}
        />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-cultivar-name`}>
          {t("identityReconciliationPanel.cultivarOptional")}
        </label>
        <input
          id={`${idPrefix}-cultivar-name`}
          maxLength={120}
          disabled={busy}
          value={values.cultivar_name}
          onChange={(event) => {
            onChange({ ...values, cultivar_name: event.currentTarget.value });
          }}
        />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-common-name`}>
          {t("identityReconciliationPanel.commonNameOptional")}
        </label>
        <input
          id={`${idPrefix}-common-name`}
          maxLength={160}
          disabled={busy}
          value={values.common_name}
          onChange={(event) => {
            onChange({ ...values, common_name: event.currentTarget.value });
          }}
        />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-authorship`}>
          {t("identityReconciliationPanel.taxonomicAuthorshipOptional")}
        </label>
        <input
          id={`${idPrefix}-authorship`}
          maxLength={255}
          placeholder={t("identityReconciliationPanel.eGFRchbFriedrich")}
          disabled={busy}
          value={values.authorship}
          onChange={(event) => {
            onChange({ ...values, authorship: event.currentTarget.value });
          }}
        />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-source-citation`}>
          {t("identityReconciliationPanel.sourceCitationOrReferenceOptional")}
        </label>
        <input
          id={`${idPrefix}-source-citation`}
          maxLength={64}
          placeholder={t("identityReconciliationPanel.eGHortusThirdOr")}
          disabled={busy}
          value={values.source_citation}
          onChange={(event) => {
            onChange({ ...values, source_citation: event.currentTarget.value });
          }}
        />
      </div>
      <div className="actions">
        <button
          type="button"
          className="button--secondary"
          disabled={busy}
          onClick={onCancel}
        >
          {t("identityReconciliationPanel.cancel")}
        </button>
        <button type="submit" disabled={busy}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

export function IdentityReconciliationPanel({
  identity,
  csrfToken,
  onIdentityUpdated,
}: {
  identity: BotanicalIdentityResponse;
  csrfToken: string;
  onIdentityUpdated: (updated: BotanicalIdentityResponse) => Promise<void>;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; data: IdentityReconciliationResponse }
  >({ status: "loading" });

  const [selectedSuggestion, setSelectedSuggestion] =
    useState<AcceptedNameSuggestionResponse | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualName, setManualName] = useState(identity.scientific_name);
  const [manualCultivar, setManualCultivar] = useState(
    identity.cultivar_name ?? "",
  );
  const [manualCommonName, setManualCommonName] = useState(
    identity.common_name ?? "",
  );
  const [correctionNotes, setCorrectionNotes] = useState("");
  const [acknowledgeConflict, setAcknowledgeConflict] = useState(false);

  const [mergeTarget, setMergeTarget] =
    useState<CollidingIdentitySummary | null>(null);
  const [keepSurvivorProfile, setKeepSurvivorProfile] = useState(false);
  const [mergeNotes, setMergeNotes] = useState("");

  const [addSynonymOpen, setAddSynonymOpen] = useState(false);
  const [editingSynonymId, setEditingSynonymId] = useState<string | null>(null);
  const [confirmRemoveSynonymId, setConfirmRemoveSynonymId] = useState<
    string | null
  >(null);
  const [synonymForm, setSynonymForm] =
    useState<SynonymFormValues>(EMPTY_SYNONYM_FORM);
  const [synonymError, setSynonymError] = useState<SynonymErrorState | null>(
    null,
  );
  const synonymInputRef = useRef<HTMLInputElement>(null);
  const addSynonymTriggerRef = useRef<HTMLButtonElement>(null);
  const editButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const removeButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const cancelRemoveBtnRef = useRef<HTMLButtonElement>(null);

  const [busy, setBusy] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getBotanicalIdentityReconciliation(
      identity.id,
      capability,
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) {
          setState({ status: "ready", data });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
          return;
        }
        setState((previous) => {
          if (
            previous.status === "ready" &&
            previous.data.identity.id === identity.id
          ) {
            return previous;
          }
          return {
            status: "error",
            message: t("identityReconciliationPanel.couldNotLoadAcceptedName"),
          };
        });
      });
    return () => {
      controller.abort();
    };
  }, [
    identity.id,
    identity.updated_at,
    attempt,
    authorized,
    capability,
    sessionExpired,
  ]);

  useEffect(() => {
    if (addSynonymOpen || editingSynonymId) {
      synonymInputRef.current?.focus();
    }
  }, [addSynonymOpen, editingSynonymId]);

  useEffect(() => {
    if (confirmRemoveSynonymId) {
      cancelRemoveBtnRef.current?.focus();
    }
  }, [confirmRemoveSynonymId]);

  function restoreFocus(target: "add" | { edit: string } | { remove: string }) {
    requestAnimationFrame(() => {
      if (target === "add") {
        addSynonymTriggerRef.current?.focus();
      } else if ("edit" in target) {
        editButtonRefs.current.get(target.edit)?.focus();
      } else {
        removeButtonRefs.current.get(target.remove)?.focus();
      }
    });
  }

  function resetSynonymWorkflow(
    focusTarget?: "add" | { edit: string } | { remove: string },
  ) {
    setAddSynonymOpen(false);
    setEditingSynonymId(null);
    setConfirmRemoveSynonymId(null);
    setSynonymForm(EMPTY_SYNONYM_FORM);
    setSynonymError(null);
    if (focusTarget) {
      restoreFocus(focusTarget);
    }
  }

  function openAddSynonym(prefill: SynonymFormValues = EMPTY_SYNONYM_FORM) {
    setSelectedSuggestion(null);
    setManualOpen(false);
    setMergeTarget(null);
    setEditingSynonymId(null);
    setConfirmRemoveSynonymId(null);
    setMutationError(null);
    setSynonymError(null);
    setSynonymForm(prefill);
    setAddSynonymOpen(true);
  }

  function openEditSynonym(item: IdentityHistoricalNameResponse) {
    setSelectedSuggestion(null);
    setManualOpen(false);
    setMergeTarget(null);
    setAddSynonymOpen(false);
    setConfirmRemoveSynonymId(null);
    setMutationError(null);
    setSynonymError(null);
    setSynonymForm({
      scientific_name: item.scientific_name,
      cultivar_name: item.cultivar_name ?? "",
      common_name: item.common_name ?? "",
      authorship: item.authorship ?? "",
      source_citation: item.source_version ?? "",
    });
    setEditingSynonymId(item.id);
  }

  async function syncParentDirectory(
    currentIdentity: BotanicalIdentityResponse,
    nextFormerNames: IdentityHistoricalNameResponse[],
  ) {
    try {
      await onIdentityUpdated({
        ...currentIdentity,
        synonyms: deriveIdentitySynonyms(
          nextFormerNames,
          currentIdentity.scientific_name,
          currentIdentity.cultivar_name,
        ),
      });
    } catch {
      setMutationError(
        t("identityReconciliationPanel.operatorSynonymChangeSavedBut"),
      );
    }
  }

  async function submitAddSynonym(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || state.status !== "ready") return;
    if (synonymForm.scientific_name.trim() === "") {
      setSynonymError({
        message: t("identityReconciliationPanel.synonymScientificNameCannotBe"),
        existingId: null,
      });
      synonymInputRef.current?.focus();
      return;
    }
    setBusy(true);
    setSynonymError(null);
    setMutationError(null);
    setNotice(null);
    let created: IdentityHistoricalNameResponse;
    try {
      created = await createBotanicalIdentitySynonym(
        identity.id,
        {
          scientific_name: synonymForm.scientific_name.trim(),
          cultivar_name: synonymForm.cultivar_name.trim() || null,
          common_name: synonymForm.common_name.trim() || null,
          authorship: synonymForm.authorship.trim() || null,
          source_citation: synonymForm.source_citation.trim() || null,
        },
        csrfToken,
        capability,
      );
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setSynonymError(
        parseSynonymApiError(
          error,
          t("identityReconciliationPanel.florabaseCouldNotSaveThis"),
        ),
      );
      synonymInputRef.current?.focus();
      setBusy(false);
      return;
    }

    const nextFormerNames = [...state.data.former_names, created];
    setState({
      status: "ready",
      data: { ...state.data, former_names: nextFormerNames },
    });
    resetSynonymWorkflow("add");
    setNotice(
      t("identityReconciliationPanel.operatorSynonymAdded", {
        display_label: created.display_label,
      }),
    );
    await syncParentDirectory(state.data.identity, nextFormerNames);
    setBusy(false);
  }

  async function submitEditSynonym(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !editingSynonymId || state.status !== "ready") return;
    if (synonymForm.scientific_name.trim() === "") {
      setSynonymError({
        message: t("identityReconciliationPanel.synonymScientificNameCannotBe"),
        existingId: null,
      });
      synonymInputRef.current?.focus();
      return;
    }
    setBusy(true);
    setSynonymError(null);
    setMutationError(null);
    setNotice(null);
    const targetId = editingSynonymId;
    let updated: IdentityHistoricalNameResponse;
    try {
      updated = await updateBotanicalIdentitySynonym(
        identity.id,
        targetId,
        {
          scientific_name: synonymForm.scientific_name.trim(),
          cultivar_name: synonymForm.cultivar_name.trim() || null,
          common_name: synonymForm.common_name.trim() || null,
          authorship: synonymForm.authorship.trim() || null,
          source_citation: synonymForm.source_citation.trim() || null,
        },
        csrfToken,
        capability,
      );
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setSynonymError(
        parseSynonymApiError(
          error,
          t("identityReconciliationPanel.florabaseCouldNotUpdateThis"),
        ),
      );
      synonymInputRef.current?.focus();
      setBusy(false);
      return;
    }

    const nextFormerNames = state.data.former_names.map((item) =>
      item.id === targetId ? updated : item,
    );
    setState({
      status: "ready",
      data: { ...state.data, former_names: nextFormerNames },
    });
    resetSynonymWorkflow({ edit: targetId });
    setNotice(
      t("identityReconciliationPanel.operatorSynonymUpdated", {
        display_label: updated.display_label,
      }),
    );
    await syncParentDirectory(state.data.identity, nextFormerNames);
    setBusy(false);
  }

  async function confirmRemoveSynonym(item: IdentityHistoricalNameResponse) {
    if (busy || state.status !== "ready") return;
    setBusy(true);
    setMutationError(null);
    setSynonymError(null);
    setNotice(null);
    try {
      await deleteBotanicalIdentitySynonym(
        identity.id,
        item.id,
        csrfToken,
        capability,
      );
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setMutationError(
        errorMessage(
          error,
          t("identityReconciliationPanel.florabaseCouldNotRemoveThis"),
        ),
      );
      setBusy(false);
      return;
    }

    const nextFormerNames = state.data.former_names.filter(
      (entry) => entry.id !== item.id,
    );
    setState({
      status: "ready",
      data: { ...state.data, former_names: nextFormerNames },
    });
    setConfirmRemoveSynonymId(null);
    setNotice(
      t("identityReconciliationPanel.operatorSynonymRemoved", {
        display_label: item.display_label,
      }),
    );
    restoreFocus("add");
    await syncParentDirectory(state.data.identity, nextFormerNames);
    setBusy(false);
  }

  async function submitSuggestionCorrection(
    event: SyntheticEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    if (busy || !selectedSuggestion || state.status !== "ready") return;
    setBusy(true);
    setMutationError(null);
    setNotice(null);
    try {
      const updated = await correctBotanicalIdentityAcceptedName(
        identity.id,
        {
          scientific_name: selectedSuggestion.accepted_scientific_name,
          cultivar_name: identity.cultivar_name ?? null,
          common_name: identity.common_name ?? null,
          identity_updated_at: state.data.identity.updated_at,
          source_provider: selectedSuggestion.source_provider,
          source_version: selectedSuggestion.source_version ?? null,
          source_checksum: selectedSuggestion.source_checksum ?? null,
          link_version: selectedSuggestion.link_version ?? null,
          matched_taxon_id: selectedSuggestion.matched_taxon_id,
          accepted_taxon_id: selectedSuggestion.accepted_taxon_id,
          accepted_authorship: selectedSuggestion.accepted_authorship ?? null,
          acknowledge_conflict: acknowledgeConflict,
          notes: correctionNotes.trim() || null,
        },
        csrfToken,
        capability,
      );
      setSelectedSuggestion(null);
      setCorrectionNotes("");
      setAcknowledgeConflict(false);
      resetSynonymWorkflow();
      setState({ status: "ready", data: updated });
      await onIdentityUpdated(updated.identity);
      setNotice(
        t("identityReconciliationPanel.acceptedNameCorrectedToHistorical", {
          display_label: updated.identity.display_label,
        }),
      );
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setMutationError(
        errorMessage(
          error,
          t("identityReconciliationPanel.florabaseCouldNotApplyThe"),
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitManualCorrection(
    event: SyntheticEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    if (busy || state.status !== "ready") return;
    setBusy(true);
    setMutationError(null);
    setNotice(null);
    try {
      const updated = await correctBotanicalIdentityAcceptedName(
        identity.id,
        {
          scientific_name: manualName,
          cultivar_name: manualCultivar.trim() || null,
          common_name: manualCommonName.trim() || null,
          identity_updated_at: state.data.identity.updated_at,
          source_provider: "operator",
          acknowledge_conflict: acknowledgeConflict,
          notes: correctionNotes.trim() || null,
        },
        csrfToken,
        capability,
      );
      setManualOpen(false);
      setCorrectionNotes("");
      setAcknowledgeConflict(false);
      resetSynonymWorkflow();
      setState({ status: "ready", data: updated });
      await onIdentityUpdated(updated.identity);
      setNotice(
        t("identityReconciliationPanel.acceptedNameCorrectedToHistorical", {
          display_label: updated.identity.display_label,
        }),
      );
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setMutationError(
        errorMessage(
          error,
          t("identityReconciliationPanel.florabaseCouldNotApplyTheManual"),
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitDuplicateMerge(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !mergeTarget || state.status !== "ready") return;
    setBusy(true);
    setMutationError(null);
    setNotice(null);
    try {
      const updated = await mergeDuplicateBotanicalIdentity(
        identity.id,
        {
          survivor_identity_id: mergeTarget.id,
          duplicate_updated_at: state.data.identity.updated_at,
          survivor_updated_at: mergeTarget.updated_at,
          profile_resolution: keepSurvivorProfile
            ? "keep_survivor"
            : "fail_on_conflict",
          notes: mergeNotes.trim() || null,
        },
        csrfToken,
        capability,
      );
      setMergeTarget(null);
      setKeepSurvivorProfile(false);
      setMergeNotes("");
      resetSynonymWorkflow();
      await onIdentityUpdated(updated.identity);
      window.location.hash = `#/identities/${updated.identity.id}?tab=taxonomy`;
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setMutationError(
        errorMessage(
          error,
          t("identityReconciliationPanel.florabaseCouldNotMergeThe"),
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  const isMerged = Boolean(
    state.status === "ready"
      ? state.data.identity.merged_into_id
      : identity.merged_into_id,
  );
  const mergedSurvivorId =
    state.status === "ready"
      ? state.data.identity.merged_into_id
      : identity.merged_into_id;

  const canWrite = useCanWrite();
  const canChange = canWrite && !isMerged;
  const operatorSynonyms =
    state.status === "ready"
      ? state.data.former_names.filter(
          (item) => item.status_kind === "operator_synonym",
        )
      : [];
  const sourceSynonyms =
    state.status === "ready"
      ? state.data.former_names.filter(
          (item) => item.status_kind === "source_synonym",
        )
      : [];
  const historicalNames =
    state.status === "ready"
      ? state.data.former_names.filter(
          (item) =>
            item.status_kind === "initial_recorded" ||
            item.status_kind === "former_accepted" ||
            item.status_kind === "merged_duplicate",
        )
      : [];

  return (
    <section
      className="taxonomy-panel identity-reconciliation-panel"
      aria-label={t("identityReconciliationPanel.acceptedNameReconciliation")}
    >
      <h3>{t("identityReconciliationPanel.acceptedNameReconciliation")}</h3>
      <p>
        {t("identityReconciliationPanel.manageOperatorSynonymsInspectSource")}
      </p>

      {state.status === "loading" && (
        <p role="status">
          {t("identityReconciliationPanel.loadingAcceptedNameReconciliation")}
        </p>
      )}
      {state.status === "error" && (
        <div className="notice notice--error" role="alert">
          <p>{state.message}</p>
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              setState({ status: "loading" });
              setAttempt((n) => n + 1);
            }}
          >
            {t("identityReconciliationPanel.retryReconciliationCheck")}
          </button>
        </div>
      )}

      {mutationError && (
        <div className="notice notice--error" role="alert">
          <p>{mutationError}</p>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}

      {state.status === "ready" && (
        <>
          {isMerged && mergedSurvivorId && (
            <div className="notice" role="status">
              <p>
                {t(
                  "identityReconciliationPanel.thisBotanicalIdentityIsRetired2",
                )}{" "}
                <a href={`#/identities/${mergedSurvivorId}?tab=taxonomy`}>
                  {t("identityReconciliationPanel.survivorBotanicalIdentity")}
                </a>
                .
              </p>
            </div>
          )}

          <div className="reconciliation-provenance">
            <h4>{t("identityReconciliationPanel.nameProvenance")}</h4>
            <div className="name-classification-grid">
              <div className="name-classification-row">
                <span className="ui-badge name-badge name-badge--accepted">
                  {t("identityReconciliationPanel.acceptedName")}
                </span>
                <div>
                  <p>
                    <strong>
                      {t("identityReconciliationPanel.currentActiveName")}
                    </strong>{" "}
                    <BotanicalName
                      label={state.data.identity.display_label}
                      scientificName={state.data.identity.scientific_name}
                    />
                  </p>
                  {state.data.identity.common_name && (
                    <p className="field-help">
                      {t("identityReconciliationPanel.commonName", {
                        common_name: state.data.identity.common_name,
                      })}
                    </p>
                  )}
                </div>
              </div>

              <div className="name-classification-row">
                <span className={BADGE_LABELS.initial_recorded.className}>
                  {BADGE_LABELS.initial_recorded.label}
                </span>
                <div>
                  <p>
                    <strong>
                      {t("identityReconciliationPanel.originalRecordedName")}
                    </strong>{" "}
                    <BotanicalName
                      label={state.data.original_display_label}
                      scientificName={state.data.original_scientific_name}
                    />
                  </p>
                  <p className="field-help">
                    {t(
                      "identityReconciliationPanel.immutableAcquisitionProvenanceCannotBe",
                    )}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <section
            className="operator-synonyms-section"
            aria-label={t(
              "identityReconciliationPanel.operatorManagedSynonyms",
            )}
          >
            <div className="synonym-section-header">
              <h4>
                {t(
                  "identityReconciliationPanel.operatorManagedSynonymsLength",
                  {
                    length: String(operatorSynonyms.length),
                  },
                )}
              </h4>
              {canChange && !addSynonymOpen && !editingSynonymId && (
                <button
                  ref={addSynonymTriggerRef}
                  type="button"
                  className="button--secondary"
                  disabled={busy}
                  onClick={() => {
                    openAddSynonym();
                  }}
                >
                  {t("identityReconciliationPanel.addOperatorSynonym")}
                </button>
              )}
            </div>
            <p className="field-help">
              {t(
                "identityReconciliationPanel.operatorManagedSynonymsImproveLookup",
              )}
            </p>

            {addSynonymOpen && canChange && (
              <OperatorSynonymForm
                mode="add"
                idPrefix="add-synonym"
                values={synonymForm}
                error={synonymError}
                busy={busy}
                scientificInputRef={synonymInputRef}
                onChange={setSynonymForm}
                onSubmit={(event) => void submitAddSynonym(event)}
                onCancel={() => {
                  resetSynonymWorkflow("add");
                }}
              />
            )}

            {operatorSynonyms.length === 0 ? (
              <p className="field-help" role="status">
                {t(
                  "identityReconciliationPanel.noOperatorManagedSynonymsRecorded",
                )}
              </p>
            ) : (
              <ul className="synonym-ledger-list">
                {operatorSynonyms.map((item) => {
                  const effectiveDate = formatDateLabel(item.effective_from);
                  return (
                    <li key={item.id} className="synonym-ledger-item">
                      {editingSynonymId === item.id ? (
                        <OperatorSynonymForm
                          mode="edit"
                          idPrefix={`edit-synonym-${item.id}`}
                          values={synonymForm}
                          error={synonymError}
                          busy={busy}
                          scientificInputRef={synonymInputRef}
                          onChange={setSynonymForm}
                          onSubmit={(event) => void submitEditSynonym(event)}
                          onCancel={() => {
                            resetSynonymWorkflow({ edit: item.id });
                          }}
                        />
                      ) : (
                        <>
                          <div className="synonym-item-main">
                            <span
                              className={
                                BADGE_LABELS.operator_synonym.className
                              }
                            >
                              {BADGE_LABELS.operator_synonym.label}
                            </span>{" "}
                            <BotanicalName
                              label={item.display_label}
                              scientificName={item.scientific_name}
                            />
                            {item.authorship ? ` ${item.authorship}` : ""}
                            {item.common_name ? ` · ${item.common_name}` : ""}
                            <span className="synonym-item-meta field-help">
                              {item.source_version
                                ? t("identityReconciliationPanel.source", {
                                    source_version: item.source_version,
                                  })
                                : t(
                                    "identityReconciliationPanel.operatorEntered",
                                  )}
                              {effectiveDate
                                ? t("identityReconciliationPanel.added", {
                                    effectiveDate,
                                  })
                                : ""}
                            </span>
                          </div>
                          {canChange && confirmRemoveSynonymId !== item.id && (
                            <div className="synonym-item-actions actions">
                              <button
                                ref={(node) => {
                                  if (node) {
                                    editButtonRefs.current.set(item.id, node);
                                  } else {
                                    editButtonRefs.current.delete(item.id);
                                  }
                                }}
                                type="button"
                                className="button--secondary"
                                disabled={busy}
                                aria-label={t(
                                  "identityReconciliationPanel.editSynonym",
                                  { display_label: item.display_label },
                                )}
                                onClick={() => {
                                  openEditSynonym(item);
                                }}
                              >
                                {t("identityReconciliationPanel.edit")}
                              </button>
                              <button
                                ref={(node) => {
                                  if (node) {
                                    removeButtonRefs.current.set(item.id, node);
                                  } else {
                                    removeButtonRefs.current.delete(item.id);
                                  }
                                }}
                                type="button"
                                className="button--secondary"
                                disabled={busy}
                                aria-label={t(
                                  "identityReconciliationPanel.removeSynonym",
                                  { display_label: item.display_label },
                                )}
                                onClick={() => {
                                  setAddSynonymOpen(false);
                                  setEditingSynonymId(null);
                                  setSynonymError(null);
                                  setMutationError(null);
                                  setConfirmRemoveSynonymId(item.id);
                                }}
                              >
                                {t("identityReconciliationPanel.remove")}
                              </button>
                            </div>
                          )}
                          {canChange && confirmRemoveSynonymId === item.id && (
                            <div
                              className="notice notice--warning"
                              role="alertdialog"
                              aria-label={t(
                                "identityReconciliationPanel.confirmRemovalOf",
                                { display_label: item.display_label },
                              )}
                              aria-describedby={`remove-synonym-desc-${item.id}`}
                              onKeyDown={(event) => {
                                if (event.key === "Escape" && !busy) {
                                  event.stopPropagation();
                                  setConfirmRemoveSynonymId(null);
                                  restoreFocus({ remove: item.id });
                                }
                              }}
                            >
                              <p id={`remove-synonym-desc-${item.id}`}>
                                {t(
                                  "identityReconciliationPanel.removeOperatorSynonym",
                                )}{" "}
                                <strong>{item.display_label}</strong>
                                {t(
                                  "identityReconciliationPanel.theCurrentAcceptedNameAnd",
                                )}
                              </p>
                              <div className="actions">
                                <button
                                  ref={cancelRemoveBtnRef}
                                  type="button"
                                  className="button--secondary"
                                  disabled={busy}
                                  onClick={() => {
                                    setConfirmRemoveSynonymId(null);
                                    restoreFocus({ remove: item.id });
                                  }}
                                >
                                  {t("identityReconciliationPanel.cancel")}
                                </button>
                                <button
                                  type="button"
                                  className="button--danger"
                                  disabled={busy}
                                  onClick={() =>
                                    void confirmRemoveSynonym(item)
                                  }
                                >
                                  {busy
                                    ? t("identityReconciliationPanel.removing")
                                    : t(
                                        "identityReconciliationPanel.confirmRemoval",
                                      )}
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section
            className="historical-ledger-section"
            aria-label={t("identityReconciliationPanel.historicalNameLedger")}
          >
            <h4>
              {t("identityReconciliationPanel.historicalNameLedgerLength", {
                length: String(historicalNames.length),
              })}
            </h4>
            {historicalNames.length > 0 ? (
              <>
                <ul className="synonym-ledger-list">
                  {historicalNames.map((item) => {
                    const badge = BADGE_LABELS[item.status_kind] ?? {
                      label: item.status_kind,
                      className: "ui-badge name-badge name-badge--historical",
                    };
                    const effectiveDate = formatDateLabel(item.effective_from);
                    const supersededDate = formatDateLabel(item.superseded_at);
                    return (
                      <li key={item.id} className="synonym-ledger-item">
                        <div className="synonym-item-main">
                          <span className={badge.className}>{badge.label}</span>{" "}
                          <BotanicalName
                            label={item.display_label}
                            scientificName={item.scientific_name}
                          />
                          {t(
                            "identityReconciliationPanel.valueValue2SourceSourceProvider",
                            {
                              value: item.authorship
                                ? ` ${item.authorship}`
                                : "",
                              value2:
                                STATUS_KIND_LABELS[item.status_kind] ??
                                item.status_kind,
                              source_provider: item.source_provider,
                              value3: item.source_version
                                ? ` (${item.source_version})`
                                : "",
                            },
                          )}
                          {effectiveDate
                            ? t("identityReconciliationPanel.recorded", {
                                effectiveDate,
                              })
                            : ""}
                          {supersededDate
                            ? t("identityReconciliationPanel.superseded", {
                                supersededDate,
                              })
                            : ""}
                          {item.origin_identity_id && (
                            <>
                              {" · "}
                              <a
                                href={`#/identities/${item.origin_identity_id}`}
                              >
                                {t("identityReconciliationPanel.mergedRecord")}
                              </a>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <p className="field-help">
                  {t(
                    "identityReconciliationPanel.historicalAndOriginalRecordedNames",
                  )}
                </p>
              </>
            ) : (
              <p className="field-help">
                {t("identityReconciliationPanel.noSupersededNamesRecordedYet")}
              </p>
            )}
          </section>

          {state.data.conflicts.length > 0 && (
            <div
              className="notice notice--warning"
              role="region"
              aria-label={t(
                "identityReconciliationPanel.reconciliationConflicts",
              )}
            >
              <h4>
                {t("identityReconciliationPanel.sourceIdentityConflicts")}
              </h4>
              <ul>
                {state.data.conflicts.map((conflict, idx) => (
                  <li key={`${conflict.kind}-${String(idx)}`}>
                    {conflict.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(state.data.source_assessments.length > 0 ||
            sourceSynonyms.length > 0) && (
            <section
              aria-label={t(
                "identityReconciliationPanel.sourceProvidedNamesAndAssessments",
              )}
            >
              <h4>
                {t(
                  "identityReconciliationPanel.sourceProvidedNamesAssessments",
                )}
              </h4>
              <p className="field-help">
                {t(
                  "identityReconciliationPanel.providerClassificationsAreReadOnly",
                )}
              </p>
              <ul className="synonym-ledger-list">
                {state.data.source_assessments.map((assessment, idx) => {
                  const candidate = prefillFromAssessment(
                    assessment,
                    state.data.identity.scientific_name,
                  );
                  return (
                    <li
                      key={`${assessment.source_provider}-${assessment.source_version ?? "default"}-${String(idx)}`}
                      className="synonym-ledger-item"
                    >
                      <div className="synonym-item-main">
                        <span className="ui-badge name-badge name-badge--source">
                          {t("identityReconciliationPanel.sourceReference")}
                        </span>{" "}
                        <strong>{assessment.source_label}</strong>
                        {assessment.source_version
                          ? ` (${assessment.source_version})`
                          : ""}
                        :{" "}
                        {assessment.status ??
                          t("identityReconciliationPanel.unresolved")}
                        {assessment.scientific_name
                          ? ` · ${assessment.scientific_name}`
                          : ""}
                        {assessment.authorship
                          ? ` ${assessment.authorship}`
                          : ""}
                        {assessment.accepted_scientific_name &&
                        assessment.accepted_scientific_name.toLowerCase() !==
                          (assessment.scientific_name ?? "").toLowerCase()
                          ? t("identityReconciliationPanel.accepted", {
                              accepted_scientific_name:
                                assessment.accepted_scientific_name,
                            })
                          : ""}
                        {assessment.stale
                          ? t("identityReconciliationPanel.staleLink")
                          : ""}
                      </div>
                      {canChange && candidate && (
                        <div className="synonym-item-actions actions">
                          <button
                            type="button"
                            className="button--secondary"
                            disabled={busy}
                            onClick={() => {
                              openAddSynonym(candidate);
                            }}
                          >
                            {t(
                              "identityReconciliationPanel.addAsOperatorSynonym",
                            )}
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
                {sourceSynonyms.map((item) => (
                  <li key={item.id} className="synonym-ledger-item">
                    <div className="synonym-item-main">
                      <span className={BADGE_LABELS.source_synonym.className}>
                        {BADGE_LABELS.source_synonym.label}
                      </span>{" "}
                      <BotanicalName
                        label={item.display_label}
                        scientificName={item.scientific_name}
                      />
                      {t(
                        "identityReconciliationPanel.valueWithSourceProvider",
                        {
                          value: item.authorship ? ` ${item.authorship}` : "",
                          source_provider: item.source_provider,
                          value2: item.source_version
                            ? ` (${item.source_version})`
                            : "",
                        },
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div>
            <h4>{t("identityReconciliationPanel.acceptedNameSuggestions")}</h4>
            {state.data.suggestions.length === 0 ? (
              <p>
                {t("identityReconciliationPanel.noAdvisoryAcceptedNameChanges")}
              </p>
            ) : (
              <ul>
                {state.data.suggestions.map((suggestion) => (
                  <li key={suggestion.suggestion_id}>
                    <p>
                      <strong>{suggestion.source_label}</strong>{" "}
                      {t("identityReconciliationPanel.treats")}{" "}
                      <em>{suggestion.matched_scientific_name}</em>{" "}
                      {t("identityReconciliationPanel.asASynonymOf", {
                        value: suggestion.matched_authorship ?? "",
                        matched_status: suggestion.matched_status,
                      })}{" "}
                      <strong>
                        <em>{suggestion.accepted_scientific_name}</em>
                      </strong>{" "}
                      {suggestion.accepted_authorship ?? ""} (
                      {suggestion.accepted_taxon_id}).
                    </p>
                    {suggestion.advisory_note && (
                      <p className="field-help">{suggestion.advisory_note}</p>
                    )}
                    {suggestion.colliding_identity ? (
                      <div className="notice">
                        <p>
                          <strong>
                            {t(
                              "identityReconciliationPanel.duplicateIdentityCollision",
                            )}
                          </strong>{" "}
                          <a
                            href={`#/identities/${suggestion.colliding_identity.id}`}
                          >
                            {suggestion.colliding_identity.display_label}
                          </a>{" "}
                          {t(
                            "identityReconciliationPanel.alreadyExistsInYourCollection",
                            {
                              seed_lots: String(
                                suggestion.colliding_identity.collection_counts
                                  .seed_lots,
                              ),
                              plants: String(
                                suggestion.colliding_identity.collection_counts
                                  .plants,
                              ),
                              plant_groups: String(
                                suggestion.colliding_identity.collection_counts
                                  .plant_groups,
                              ),
                              vegetative_lots: String(
                                suggestion.colliding_identity.collection_counts
                                  .vegetative_lots,
                              ),
                              propagation_attempts: String(
                                suggestion.colliding_identity.collection_counts
                                  .propagation_attempts,
                              ),
                            },
                          )}
                        </p>
                        {canChange && (
                          <button
                            type="button"
                            className="button--secondary"
                            disabled={busy}
                            onClick={() => {
                              setSelectedSuggestion(null);
                              setManualOpen(false);
                              resetSynonymWorkflow();
                              setMergeTarget(
                                suggestion.colliding_identity ?? null,
                              );
                              setKeepSurvivorProfile(false);
                              setMutationError(null);
                            }}
                          >
                            {t(
                              "identityReconciliationPanel.reviewDuplicateIdentityReconciliation",
                            )}
                          </button>
                        )}
                      </div>
                    ) : (
                      canChange && (
                        <button
                          type="button"
                          className="button--secondary"
                          disabled={busy || suggestion.stale}
                          onClick={() => {
                            setMergeTarget(null);
                            setManualOpen(false);
                            resetSynonymWorkflow();
                            setSelectedSuggestion(suggestion);
                            setAcknowledgeConflict(false);
                            setMutationError(null);
                          }}
                        >
                          {t(
                            "identityReconciliationPanel.reviewAcceptedNameCorrection",
                          )}
                        </button>
                      )
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {selectedSuggestion && canChange && (
            <form
              className="notice"
              aria-label={t(
                "identityReconciliationPanel.confirmAcceptedNameCorrection",
              )}
              onSubmit={(event) => void submitSuggestionCorrection(event)}
            >
              <h4>
                {t("identityReconciliationPanel.confirmAcceptedNameCorrection")}
              </h4>
              <p>
                {t("identityReconciliationPanel.correct")}{" "}
                <strong>{state.data.identity.display_label}</strong>{" "}
                {t("identityReconciliationPanel.inPlaceTo")}{" "}
                <strong>{selectedSuggestion.accepted_scientific_name}</strong>{" "}
                {t("identityReconciliationPanel.basedOn", {
                  value: selectedSuggestion.accepted_authorship ?? "",
                })}{" "}
                <strong>{selectedSuggestion.source_label}</strong> (
                {selectedSuggestion.accepted_taxon_id}).
              </p>
              <p className="field-help">
                {t(
                  "identityReconciliationPanel.thisUpdatesTheBotanicalidentityIn",
                  { display_label: state.data.identity.display_label },
                )}
              </p>
              {state.data.has_source_conflict && (
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={acknowledgeConflict}
                    onChange={(event) => {
                      setAcknowledgeConflict(event.currentTarget.checked);
                    }}
                  />{" "}
                  {t("identityReconciliationPanel.iHaveReviewedTheConflicting")}
                </label>
              )}
              <div className="field">
                <label htmlFor="reconciliation-suggestion-notes">
                  {t("identityReconciliationPanel.reconciliationNotesOptional")}
                </label>
                <textarea
                  id="reconciliation-suggestion-notes"
                  rows={2}
                  maxLength={2000}
                  value={correctionNotes}
                  onChange={(event) => {
                    setCorrectionNotes(event.currentTarget.value);
                  }}
                />
              </div>
              <div className="actions">
                <button
                  type="button"
                  className="button--secondary"
                  disabled={busy}
                  onClick={() => {
                    setSelectedSuggestion(null);
                  }}
                >
                  {t("identityReconciliationPanel.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={
                    busy ||
                    (state.data.has_source_conflict && !acknowledgeConflict)
                  }
                >
                  {busy
                    ? t("identityReconciliationPanel.applyingCorrection")
                    : t(
                        "identityReconciliationPanel.confirmAcceptedNameCorrection",
                      )}
                </button>
              </div>
            </form>
          )}

          {mergeTarget && canChange && (
            <form
              className="notice"
              aria-label={t(
                "identityReconciliationPanel.confirmDuplicateIdentityReconciliation",
              )}
              onSubmit={(event) => void submitDuplicateMerge(event)}
            >
              <h4>
                {t(
                  "identityReconciliationPanel.confirmDuplicateIdentityReconciliation",
                )}
              </h4>
              <p>
                {t("identityReconciliationPanel.reconcileDuplicateIdentity")}{" "}
                <strong>{state.data.identity.display_label}</strong>{" "}
                {t("identityReconciliationPanel.intoSurvivor")}{" "}
                <strong>{mergeTarget.display_label}</strong>.
              </p>
              <p className="field-help">
                {t("identityReconciliationPanel.allSeedLotsPlantsPlant", {
                  value: String(
                    state.data.identity.collection_counts?.seed_lots ?? 0,
                  ),
                  value2: String(
                    state.data.identity.collection_counts?.plants ?? 0,
                  ),
                  value3: String(
                    state.data.identity.collection_counts?.plant_groups ?? 0,
                  ),
                  value4: String(
                    state.data.identity.collection_counts?.vegetative_lots ?? 0,
                  ),
                  display_label: state.data.identity.display_label,
                  display_label2: mergeTarget.display_label,
                  display_label3: state.data.identity.display_label,
                })}
              </p>
              {mergeTarget.has_conflicting_profile_fields && (
                <div>
                  <p>
                    <strong>
                      {t(
                        "identityReconciliationPanel.referenceProfileConflict",
                      )}
                    </strong>{" "}
                    {t(
                      "identityReconciliationPanel.bothIdentitiesHaveDifferingText",
                      {
                        join: (
                          mergeTarget.conflicting_profile_fields ?? []
                        ).join(", "),
                      },
                    )}
                  </p>
                  <label className="checkbox-field">
                    <input
                      type="checkbox"
                      checked={keepSurvivorProfile}
                      onChange={(event) => {
                        setKeepSurvivorProfile(event.currentTarget.checked);
                      }}
                    />{" "}
                    {t(
                      "identityReconciliationPanel.keepSurvivorProfileTextFor",
                      { display_label: mergeTarget.display_label },
                    )}
                  </label>
                </div>
              )}
              <div className="field">
                <label htmlFor="reconciliation-merge-notes">
                  {t("identityReconciliationPanel.mergeNotesOptional")}
                </label>
                <textarea
                  id="reconciliation-merge-notes"
                  rows={2}
                  maxLength={2000}
                  value={mergeNotes}
                  onChange={(event) => {
                    setMergeNotes(event.currentTarget.value);
                  }}
                />
              </div>
              <div className="actions">
                <button
                  type="button"
                  className="button--secondary"
                  disabled={busy}
                  onClick={() => {
                    setMergeTarget(null);
                  }}
                >
                  {t("identityReconciliationPanel.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={
                    busy ||
                    (mergeTarget.has_conflicting_profile_fields &&
                      !keepSurvivorProfile)
                  }
                >
                  {busy
                    ? t("identityReconciliationPanel.mergingDuplicateIdentity")
                    : t(
                        "identityReconciliationPanel.confirmDuplicateMergeAndRepoint",
                      )}
                </button>
              </div>
            </form>
          )}

          {canChange && (
            <div>
              {!manualOpen ? (
                <button
                  type="button"
                  className="button--secondary"
                  disabled={busy}
                  onClick={() => {
                    setSelectedSuggestion(null);
                    setMergeTarget(null);
                    resetSynonymWorkflow();
                    setManualName(state.data.identity.scientific_name);
                    setManualCultivar(state.data.identity.cultivar_name ?? "");
                    setManualCommonName(state.data.identity.common_name ?? "");
                    setManualOpen(true);
                    setMutationError(null);
                  }}
                >
                  {t(
                    "identityReconciliationPanel.recordManualAcceptedNameCorrection",
                  )}
                </button>
              ) : (
                <form
                  className="notice"
                  aria-label={t(
                    "identityReconciliationPanel.manualAcceptedNameCorrection",
                  )}
                  onSubmit={(event) => void submitManualCorrection(event)}
                >
                  <h4>
                    {t(
                      "identityReconciliationPanel.manualAcceptedNameCorrection",
                    )}
                  </h4>
                  <div className="field">
                    <FieldLabel
                      required
                      htmlFor="manual-reconcile-scientific-name"
                    >
                      {t("identityReconciliationPanel.acceptedScientificName")}
                    </FieldLabel>
                    <input
                      id="manual-reconcile-scientific-name"
                      required
                      maxLength={255}
                      disabled={busy}
                      value={manualName}
                      onChange={(event) => {
                        setManualName(event.currentTarget.value);
                      }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="manual-reconcile-cultivar-name">
                      {t("identityReconciliationPanel.cultivar")}
                    </label>
                    <input
                      id="manual-reconcile-cultivar-name"
                      maxLength={120}
                      disabled={busy}
                      value={manualCultivar}
                      onChange={(event) => {
                        setManualCultivar(event.currentTarget.value);
                      }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="manual-reconcile-common-name">
                      {t("identityReconciliationPanel.commonNamePlain")}
                    </label>
                    <input
                      id="manual-reconcile-common-name"
                      maxLength={160}
                      disabled={busy}
                      value={manualCommonName}
                      onChange={(event) => {
                        setManualCommonName(event.currentTarget.value);
                      }}
                    />
                  </div>
                  {state.data.has_source_conflict && (
                    <label className="checkbox-field">
                      <input
                        type="checkbox"
                        checked={acknowledgeConflict}
                        onChange={(event) => {
                          setAcknowledgeConflict(event.currentTarget.checked);
                        }}
                      />{" "}
                      {t(
                        "identityReconciliationPanel.iHaveReviewedTheConflicting",
                      )}
                    </label>
                  )}
                  <div className="field">
                    <label htmlFor="manual-reconcile-notes">
                      {t(
                        "identityReconciliationPanel.reconciliationNotesOptional",
                      )}
                    </label>
                    <textarea
                      id="manual-reconcile-notes"
                      rows={2}
                      maxLength={2000}
                      value={correctionNotes}
                      onChange={(event) => {
                        setCorrectionNotes(event.currentTarget.value);
                      }}
                    />
                  </div>
                  <div className="actions">
                    <button
                      type="button"
                      className="button--secondary"
                      disabled={busy}
                      onClick={() => {
                        setManualOpen(false);
                      }}
                    >
                      {t("identityReconciliationPanel.cancel")}
                    </button>
                    <button
                      type="submit"
                      disabled={
                        busy ||
                        (state.data.has_source_conflict && !acknowledgeConflict)
                      }
                    >
                      {busy
                        ? t("identityReconciliationPanel.applying")
                        : t(
                            "identityReconciliationPanel.confirmManualCorrection",
                          )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {state.data.reconciliations.length > 0 && (
            <div>
              <h4>
                {t("identityReconciliationPanel.reconciliationAuditHistory")}
              </h4>
              <ul>
                {state.data.reconciliations.map((item) => (
                  <li key={item.id}>
                    <strong>
                      {item.kind === "duplicate_identity_merge"
                        ? t("identityReconciliationPanel.duplicateMerge")
                        : t(
                            "identityReconciliationPanel.acceptedNameCorrection",
                          )}
                    </strong>
                    : {item.previous_scientific_name} →{" "}
                    {item.applied_scientific_name} ({item.source_provider}) ·{" "}
                    {formatDate(new Date(item.created_at), undefined, "device")}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
