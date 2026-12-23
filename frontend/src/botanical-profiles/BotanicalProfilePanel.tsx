import { useCanWrite } from "../auth/useCanWrite";
import { ActionButton } from "../components/Action";
import { NotRecordedInline } from "../components/detail/FactsList";
import { Field } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
  type FormErrorSpec,
} from "../components/form/formErrors";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from "react";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { BotanicalNativeRangeManager } from "./BotanicalNativeRangeManager";
import {
  getBotanicalProfile,
  getWcvpProfileEnrichment,
  putBotanicalProfile,
  type BotanicalNativeRangeResponse,
  type BotanicalProfilePut,
  type BotanicalProfileResponse,
  type WcvpProfileEnrichmentResponse,
} from "./api";
import { NativeRangeSummary } from "./NativeRangeSummary";
import { ProfileFieldAttributionLine } from "./ProfileFieldAttributionLine";
import { WcvpOriginProposalDialog } from "./WcvpOriginProposalDialog";
import "./profile-enrichment.css";
import { getT } from "../i18n";
import { botanicalProfilesCatalog } from "../i18n/catalogs/botanicalProfiles";
const t = getT(botanicalProfilesCatalog);

const sections = [
  { field: "description", label: t("botanicalProfilePanel.description") },
  {
    field: "origin_distribution",
    label: t("botanicalProfilePanel.originDistribution"),
  },
  { field: "cultivation", label: t("botanicalProfilePanel.cultivation") },
  { field: "uses", label: t("botanicalProfilePanel.uses") },
  { field: "warnings", label: t("botanicalProfilePanel.warnings") },
] as const;

type FieldName = (typeof sections)[number]["field"];
type ProfileValues = Record<FieldName, string>;
type LoadState =
  | { status: "loading" }
  | { status: "ready"; profile: BotanicalProfileResponse | null }
  | { status: "error"; message: string };
export interface KnownFacts {
  acceptedName: ReactNode;
  ranges: readonly BotanicalNativeRangeResponse[] | null;
  onViewMap: () => void;
  onReviewRange: () => void;
}
type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved"; message: string };

const profileErrorSpec: FormErrorSpec = {
  codeMessages: {
    botanical_profile_empty: t("botanicalProfilePanel.addProfileTextOrA"),
    profile_attribution_verbatim_clear: t(
      "botanicalProfilePanel.verbatimAttributionClearError",
    ),
  },
  forbidden: t("botanicalProfilePanel.florabaseCouldNotAuthorizeThis"),
  fallback: t("botanicalProfilePanel.florabaseCouldNotSaveThis"),
};

const emptyValues: ProfileValues = {
  description: "",
  origin_distribution: "",
  cultivation: "",
  uses: "",
  warnings: "",
};

function valuesFromProfile(
  profile: BotanicalProfileResponse | null,
): ProfileValues {
  return {
    description: profile?.description ?? "",
    origin_distribution: profile?.origin_distribution ?? "",
    cultivation: profile?.cultivation ?? "",
    uses: profile?.uses ?? "",
    warnings: profile?.warnings ?? "",
  };
}

function isProfileNotFound(error: ApiError): boolean {
  if (error.status !== 404 || typeof error.body !== "object" || !error.body)
    return false;
  const detail = (error.body as { detail?: unknown }).detail;
  return (
    typeof detail === "object" &&
    detail !== null &&
    (detail as { code?: unknown }).code === "botanical_profile_not_found"
  );
}

export function BotanicalProfilePanel({
  identityId,
  includeNativeRange = true,
  startEditing = false,
  onEditStateChange,
  onEditRequest,
  knownFacts,
  refreshKey = 0,
}: {
  identityId: string;
  /** Reads the profile again when it changes, keeping the buttons (and the focus) in place. */
  refreshKey?: number;
  /** Identity → Reference: show one list of facts, each with its source, opening with these. */
  knownFacts?: KnownFacts;
  onEditRequest?: () => void;
  includeNativeRange?: boolean;
  startEditing?: boolean;
  onEditStateChange?: (dirty: boolean, pending: boolean) => void;
}) {
  const auth = useAuth();
  const canWrite = useCanWrite();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [saveState, setSaveState] = useState<SaveState>({ status: "idle" });
  const [errors, setErrors] = useState<FormError[]>([]);
  const [values, setValues] = useState<ProfileValues>(emptyValues);
  const [clearAttributionFields, setClearAttributionFields] = useState<
    FieldName[]
  >([]);
  const [clearedBackups, setClearedBackups] = useState<
    Partial<Record<FieldName, string>>
  >({});
  const [editing, setEditing] = useState(startEditing);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [wcvpEnrichment, setWcvpEnrichment] =
    useState<WcvpProfileEnrichmentResponse | null>(null);
  const [enrichmentAttempt, setEnrichmentAttempt] = useState(0);
  const [originDialogOpen, setOriginDialogOpen] = useState(false);
  const editTriggerRef = useRef<HTMLButtonElement>(null);
  const originProposalTriggerRef = useRef<HTMLButtonElement>(null);
  const demoReadOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getBotanicalProfile(identityId, capability, controller.signal)
      .then((profile) => {
        setValues(valuesFromProfile(profile));
        setClearAttributionFields([]);
        setClearedBackups({});
        setLoadState({ status: "ready", profile });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
        } else if (error instanceof ApiError && isProfileNotFound(error)) {
          setValues(emptyValues);
          setClearAttributionFields([]);
          setClearedBackups({});
          setLoadState({ status: "ready", profile: null });
        } else {
          setLoadState({
            status: "error",
            message: t("botanicalProfilePanel.florabaseCouldNotLoadThis"),
          });
        }
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    sessionExpired,
    identityId,
    loadAttempt,
    refreshKey,
  ]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getWcvpProfileEnrichment(identityId, capability, controller.signal)
      .then((enrichment) => {
        if (!controller.signal.aborted) {
          setWcvpEnrichment(enrichment);
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
          return;
        }
        setWcvpEnrichment(null);
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    sessionExpired,
    identityId,
    enrichmentAttempt,
    refreshKey,
  ]);

  const reloadEnrichment = useCallback(async (): Promise<void> => {
    if (!authorized) return;
    try {
      const latest = await getWcvpProfileEnrichment(identityId, capability);
      setWcvpEnrichment(latest);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
      }
    }
  }, [authorized, capability, identityId, sessionExpired]);

  useEffect(() => {
    onEditStateChange?.(
      editing &&
        loadState.status === "ready" &&
        (JSON.stringify(values) !==
          JSON.stringify(valuesFromProfile(loadState.profile)) ||
          clearAttributionFields.length > 0),
      saveState.status === "saving",
    );
  }, [
    editing,
    loadState,
    values,
    clearAttributionFields,
    saveState.status,
    onEditStateChange,
  ]);

  if (!isPresentationRetainedState(auth.state)) {
    return null;
  }
  const csrfToken = activeCsrfToken(auth.state);

  async function save(
    event: SyntheticEvent<HTMLFormElement, SubmitEvent>,
  ): Promise<void> {
    event.preventDefault();
    if (saveState.status === "saving" || !csrfToken) return;
    const found = collectErrors(event.currentTarget);
    setErrors(found);
    if (found.length) return;
    setSaveState({ status: "saving" });
    const payload: BotanicalProfilePut = {
      ...values,
      ...(clearAttributionFields.length > 0
        ? { clear_attribution_fields: clearAttributionFields }
        : {}),
    };
    try {
      const profile = await putBotanicalProfile(
        identityId,
        payload,
        csrfToken,
        capability,
      );
      setClearAttributionFields([]);
      setClearedBackups({});
      if (profile === undefined) {
        setValues(emptyValues);
        setLoadState({ status: "ready", profile: null });
        setSaveState({
          status: "saved",
          message: t("botanicalProfilePanel.botanicalProfileCleared"),
        });
      } else {
        setValues(valuesFromProfile(profile));
        setLoadState({ status: "ready", profile });
        setSaveState({
          status: "saved",
          message: t("botanicalProfilePanel.botanicalProfileSaved"),
        });
      }
      setEnrichmentAttempt((attempt) => attempt + 1);
      setEditing(false);
      requestAnimationFrame(() => {
        editTriggerRef.current?.focus();
      });
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        setSaveState({ status: "idle" });
        sessionExpired();
      } else {
        setSaveState({ status: "idle" });
        setErrors(formErrorsFrom(error, profileErrorSpec));
      }
    }
  }

  const canProposeOrigin = Boolean(
    !editing &&
    !demoReadOnly &&
    csrfToken &&
    wcvpEnrichment?.available &&
    wcvpEnrichment.linked &&
    wcvpEnrichment.origin_distribution,
  );
  const referenceTraits =
    !editing &&
    wcvpEnrichment?.available &&
    wcvpEnrichment.linked &&
    wcvpEnrichment.source &&
    wcvpEnrichment.traits &&
    (wcvpEnrichment.traits.lifeform_description ||
      wcvpEnrichment.traits.climate_description)
      ? { traits: wcvpEnrichment.traits, source: wcvpEnrichment.source }
      : null;

  const traitsSource = referenceTraits && (
    <ProfileFieldAttributionLine
      provider={referenceTraits.source.provider}
      sourceVersion={referenceTraits.source.version}
      licenceLabel={referenceTraits.source.licence_label}
      licenceUrl={referenceTraits.source.licence_url}
      sourceUrl={referenceTraits.source.source_url}
      attributionText={referenceTraits.source.attribution_text}
    />
  );
  const rangeSource = knownFacts?.ranges?.some((range) => range.coverage)
    ? wcvpEnrichment?.source
    : null;
  const savedProfile = loadState.status === "ready" ? loadState.profile : null;

  return (
    <section
      aria-labelledby="botanical-profile-title"
      className="profile-panel"
    >
      <div className="profile-heading section-heading">
        <h3 id="botanical-profile-title">
          {knownFacts
            ? t("knownFacts.title")
            : t("botanicalProfilePanel.botanicalProfile")}
        </h3>
        <div className="profile-heading-actions">
          {canProposeOrigin && (
            <button
              type="button"
              className="button--secondary"
              ref={originProposalTriggerRef}
              onClick={() => {
                setOriginDialogOpen(true);
              }}
            >
              {t("botanicalProfilePanel.checkWcvpOrigin")}
            </button>
          )}
          {canWrite &&
            onEditRequest &&
            !editing &&
            loadState.status === "ready" &&
            loadState.profile && (
              <ActionButton
                icon="edit"
                className="button--secondary"
                type="button"
                ref={editTriggerRef}
                onClick={onEditRequest}
              >
                {t("botanicalProfilePanel.editProfile")}
              </ActionButton>
            )}
        </div>
      </div>

      {knownFacts && (
        <dl className="facts-list">
          {knownFacts.acceptedName && (
            <div className="facts-list__row">
              <dt>{t("knownFacts.acceptedName")}</dt>
              <dd>{knownFacts.acceptedName}</dd>
            </div>
          )}
          {knownFacts.ranges && (
            <div className="facts-list__row">
              <dt>{t("knownFacts.nativeRange")}</dt>
              <dd>
                {knownFacts.ranges.length > 0 ? (
                  <>
                    <NativeRangeSummary ranges={knownFacts.ranges} />
                    {" · "}
                    <button
                      type="button"
                      className="facts-list__inline-action"
                      onClick={knownFacts.onViewMap}
                    >
                      {t("knownFacts.viewOnMap")}
                    </button>
                  </>
                ) : (
                  <NotRecordedInline
                    actionLabel={t("knownFacts.review")}
                    onAction={knownFacts.onReviewRange}
                  />
                )}
                {rangeSource && (
                  <ProfileFieldAttributionLine
                    provider={rangeSource.provider}
                    sourceVersion={rangeSource.version}
                    licenceLabel={rangeSource.licence_label}
                    licenceUrl={rangeSource.licence_url}
                    sourceUrl={rangeSource.source_url}
                    attributionText={rangeSource.attribution_text}
                  />
                )}
              </dd>
            </div>
          )}
          {referenceTraits?.traits.lifeform_description && (
            <div className="facts-list__row">
              <dt>{t("botanicalProfilePanel.lifeformLabel")}</dt>
              <dd>
                {referenceTraits.traits.lifeform_description}
                {traitsSource}
              </dd>
            </div>
          )}
          {referenceTraits?.traits.climate_description && (
            <div className="facts-list__row">
              <dt>{t("botanicalProfilePanel.climateLabel")}</dt>
              <dd>
                {referenceTraits.traits.climate_description}
                {traitsSource}
              </dd>
            </div>
          )}
          {!editing &&
            sections.map(({ field, label }) => {
              const content = savedProfile?.[field];
              const attribution = savedProfile?.attributions?.[field];
              return content ? (
                <div key={field} className="facts-list__row">
                  <dt>{label}</dt>
                  <dd>
                    <p className="known-facts__text">{content}</p>
                    {attribution && (
                      <ProfileFieldAttributionLine
                        provider={attribution.provider}
                        sourceVersion={attribution.source_version}
                        licenceLabel={attribution.licence_label}
                        licenceUrl={attribution.licence_url}
                        sourceUrl={attribution.source_url}
                        modified={attribution.modified}
                        attributionText={attribution.attribution_text}
                      />
                    )}
                  </dd>
                </div>
              ) : null;
            })}
        </dl>
      )}
      {loadState.status === "loading" && (
        <p aria-live="polite" className="notice">
          {t("botanicalProfilePanel.loadingBotanicalProfile")}
        </p>
      )}
      {loadState.status === "error" && (
        <div className="notice notice--error" role="alert">
          <p>{loadState.message}</p>
          <button
            type="button"
            onClick={() => {
              setLoadState({ status: "loading" });
              setSaveState({ status: "idle" });
              setLoadAttempt((attempt) => attempt + 1);
            }}
          >
            {t("botanicalProfilePanel.retryProfile")}
          </button>
        </div>
      )}
      {loadState.status === "ready" && (
        <>
          {loadState.profile === null ? (
            <div className="profile-empty">
              <p>{t("botanicalProfilePanel.noBotanicalProfileYet")}</p>
              {canWrite && !editing && (
                <button
                  className="button--primary"
                  type="button"
                  ref={editTriggerRef}
                  onClick={() => {
                    if (onEditRequest) onEditRequest();
                    else setEditing(true);
                  }}
                >
                  {t("botanicalProfilePanel.addProfile")}
                </button>
              )}
            </div>
          ) : (
            <>
              {!editing && !knownFacts && (
                <div
                  className="profile-content"
                  aria-label={t("botanicalProfilePanel.savedBotanicalProfile")}
                >
                  {sections.map(({ field, label }) => {
                    const content = loadState.profile?.[field];
                    const attribution =
                      loadState.profile?.attributions?.[field];
                    return content ? (
                      <section
                        key={field}
                        className={
                          content.length > 600
                            ? "profile-field--wide"
                            : undefined
                        }
                      >
                        <h4>{label}</h4>
                        <p>{content}</p>
                        {attribution && (
                          <ProfileFieldAttributionLine
                            provider={attribution.provider}
                            sourceVersion={attribution.source_version}
                            licenceLabel={attribution.licence_label}
                            licenceUrl={attribution.licence_url}
                            sourceUrl={attribution.source_url}
                            modified={attribution.modified}
                            attributionText={attribution.attribution_text}
                          />
                        )}
                      </section>
                    ) : null;
                  })}
                </div>
              )}
              {canWrite && !editing && !onEditRequest && (
                <ActionButton
                  icon="edit"
                  className="button--secondary"
                  type="button"
                  ref={editTriggerRef}
                  onClick={() => {
                    setEditing(true);
                  }}
                >
                  {t("botanicalProfilePanel.editProfile")}
                </ActionButton>
              )}
            </>
          )}

          {editing && (
            <FormLayout
              errors={errors}
              pending={saveState.status === "saving"}
              onSubmit={(event) => {
                void save(event);
              }}
              header={
                <h4>
                  {loadState.profile
                    ? t("botanicalProfilePanel.editProfile")
                    : t("botanicalProfilePanel.addProfile")}
                </h4>
              }
              cancel={
                <button
                  className="button--secondary"
                  type="button"
                  disabled={saveState.status === "saving"}
                  onClick={() => {
                    setValues(valuesFromProfile(loadState.profile));
                    setClearAttributionFields([]);
                    setClearedBackups({});
                    setSaveState({ status: "idle" });
                    setErrors([]);
                    setEditing(false);
                    requestAnimationFrame(() => {
                      editTriggerRef.current?.focus();
                    });
                  }}
                >
                  {t("botanicalProfilePanel.cancel")}
                </button>
              }
              submit={
                <button
                  className="button--primary"
                  type="submit"
                  disabled={saveState.status === "saving"}
                >
                  {saveState.status === "saving"
                    ? t("botanicalProfilePanel.savingProfile")
                    : t("botanicalProfilePanel.saveProfile")}
                </button>
              }
            >
              {sections.map(({ field, label }) => (
                <div key={field}>
                  <Field
                    name={field}
                    id={`profile-${field}`}
                    label={label}
                    help={
                      field === "cultivation"
                        ? t(
                            "botanicalProfilePanel.generalCultivationGuidanceNotMeasurements",
                          )
                        : undefined
                    }
                  >
                    {(control) => (
                      <textarea
                        {...control}
                        maxLength={20000}
                        rows={field === "description" ? 6 : 4}
                        value={values[field]}
                        disabled={saveState.status === "saving"}
                        onChange={(event) => {
                          setValues((current) => ({
                            ...current,
                            [field]: event.target.value,
                          }));
                          if (saveState.status !== "idle")
                            setSaveState({ status: "idle" });
                        }}
                      />
                    )}
                  </Field>
                  {loadState.profile?.attributions?.[field] && (
                    <div className="profile-attribution-editor">
                      {clearAttributionFields.includes(field) ? (
                        <>
                          <small>
                            {t(
                              "botanicalProfilePanel.attributionReplacedNotice",
                            )}
                          </small>
                          <button
                            type="button"
                            className="button--secondary"
                            disabled={saveState.status === "saving"}
                            onClick={() => {
                              const backup = clearedBackups[field];
                              if (backup !== undefined) {
                                setValues((current) => ({
                                  ...current,
                                  [field]: backup,
                                }));
                              }
                              setClearAttributionFields((current) =>
                                current.filter((item) => item !== field),
                              );
                              if (saveState.status !== "idle")
                                setSaveState({ status: "idle" });
                            }}
                          >
                            {t("botanicalProfilePanel.restoreAttributedText")}
                          </button>
                        </>
                      ) : (
                        <>
                          <small>
                            {t("botanicalProfilePanel.attributionEditedNotice")}
                          </small>
                          <button
                            type="button"
                            className="button--secondary"
                            disabled={saveState.status === "saving"}
                            onClick={() => {
                              setClearedBackups((current) => ({
                                ...current,
                                [field]: values[field],
                              }));
                              setValues((current) => ({
                                ...current,
                                [field]: "",
                              }));
                              setClearAttributionFields((current) =>
                                current.includes(field)
                                  ? current
                                  : [...current, field],
                              );
                              if (saveState.status !== "idle")
                                setSaveState({ status: "idle" });
                            }}
                          >
                            {t("botanicalProfilePanel.replaceWithMyOwnText")}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </FormLayout>
          )}
          {referenceTraits && !knownFacts && (
            <section
              className="profile-reference-traits"
              aria-labelledby="profile-reference-traits-heading"
            >
              <h4 id="profile-reference-traits-heading">
                {t("botanicalProfilePanel.referenceTraitsHeading")}
              </h4>
              <p className="field-help">
                {t("botanicalProfilePanel.referenceTraitsHint")}
              </p>
              <dl className="profile-reference-traits__list">
                {referenceTraits.traits.lifeform_description && (
                  <div className="profile-reference-traits__item">
                    <dt>{t("botanicalProfilePanel.lifeformLabel")}</dt>
                    <dd>{referenceTraits.traits.lifeform_description}</dd>
                  </div>
                )}
                {referenceTraits.traits.climate_description && (
                  <div className="profile-reference-traits__item">
                    <dt>{t("botanicalProfilePanel.climateLabel")}</dt>
                    <dd>{referenceTraits.traits.climate_description}</dd>
                  </div>
                )}
              </dl>
              {traitsSource}
            </section>
          )}
          {includeNativeRange && (
            <BotanicalNativeRangeManager identityId={identityId} />
          )}
          {originDialogOpen && csrfToken && wcvpEnrichment && (
            <WcvpOriginProposalDialog
              identityId={identityId}
              csrfToken={csrfToken}
              enrichment={wcvpEnrichment}
              returnFocusTo={originProposalTriggerRef}
              onClose={() => {
                setOriginDialogOpen(false);
              }}
              onApplied={(updatedProfile) => {
                setValues(valuesFromProfile(updatedProfile));
                setLoadState({ status: "ready", profile: updatedProfile });
                setSaveState({
                  status: "saved",
                  message: t("botanicalProfilePanel.wcvpOriginApplied"),
                });
                setEnrichmentAttempt((attempt) => attempt + 1);
              }}
              onReload={reloadEnrichment}
            />
          )}
          {saveState.status === "saved" && (
            <p className="notice notice--success" role="status">
              {saveState.message}
            </p>
          )}
        </>
      )}
    </section>
  );
}
