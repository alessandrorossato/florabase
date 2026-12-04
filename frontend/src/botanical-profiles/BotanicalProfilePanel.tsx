import { ActionButton } from "../components/Action";
import { firstValidationField } from "../components/formValidation";
import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { FormSections } from "../components/FormSections";
import { BotanicalNativeRangeManager } from "./BotanicalNativeRangeManager";
import {
  getBotanicalProfile,
  putBotanicalProfile,
  type BotanicalProfilePut,
  type BotanicalProfileResponse,
} from "./api";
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
type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved"; message: string }
  | { status: "error"; message: string; field?: string };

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
}: {
  identityId: string;
  onEditRequest?: () => void;
  includeNativeRange?: boolean;
  startEditing?: boolean;
  onEditStateChange?: (dirty: boolean, pending: boolean) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [saveState, setSaveState] = useState<SaveState>({ status: "idle" });
  const [values, setValues] = useState<ProfileValues>(emptyValues);
  const [editing, setEditing] = useState(startEditing);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const editTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getBotanicalProfile(identityId, capability, controller.signal)
      .then((profile) => {
        setValues(valuesFromProfile(profile));
        setLoadState({ status: "ready", profile });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
        } else if (error instanceof ApiError && isProfileNotFound(error)) {
          setValues(emptyValues);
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
  }, [authorized, capability, sessionExpired, identityId, loadAttempt]);

  useEffect(() => {
    if (saveState.status === "error") feedbackRef.current?.focus();
  }, [saveState]);

  useEffect(() => {
    onEditStateChange?.(
      editing &&
        loadState.status === "ready" &&
        JSON.stringify(values) !==
          JSON.stringify(valuesFromProfile(loadState.profile)),
      saveState.status === "saving",
    );
  }, [editing, loadState, values, saveState.status, onEditStateChange]);

  if (!isPresentationRetainedState(auth.state)) {
    return null;
  }
  const csrfToken = activeCsrfToken(auth.state);

  async function save(event: SyntheticEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saveState.status === "saving" || !csrfToken) return;
    setSaveState({ status: "saving" });
    const payload: BotanicalProfilePut = { ...values };
    try {
      const profile = await putBotanicalProfile(
        identityId,
        payload,
        csrfToken,
        capability,
      );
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
      setEditing(false);
      requestAnimationFrame(() => {
        editTriggerRef.current?.focus();
      });
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        setSaveState({ status: "idle" });
        sessionExpired();
      } else if (error instanceof ApiError && error.status === 422) {
        setSaveState({
          status: "error",
          field: firstValidationField(error) ?? "description",
          message: t("botanicalProfilePanel.addProfileTextOrA"),
        });
      } else if (error instanceof ApiError && error.status === 403) {
        setSaveState({
          status: "error",
          message: t("botanicalProfilePanel.florabaseCouldNotAuthorizeThis"),
        });
      } else {
        setSaveState({
          status: "error",
          message: t("botanicalProfilePanel.florabaseCouldNotSaveThis"),
        });
      }
    }
  }

  return (
    <section
      aria-labelledby="botanical-profile-title"
      className="profile-panel"
    >
      <div className="profile-heading section-heading">
        <h3 id="botanical-profile-title">
          {t("botanicalProfilePanel.botanicalProfile")}
        </h3>
        {onEditRequest &&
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
              {!editing && (
                <button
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
              {!editing && (
                <div
                  className="profile-content"
                  aria-label={t("botanicalProfilePanel.savedBotanicalProfile")}
                >
                  {sections.map(({ field, label }) => {
                    const content = loadState.profile?.[field];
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
                      </section>
                    ) : null;
                  })}
                </div>
              )}
              {!editing && !onEditRequest && (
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
            <form
              aria-busy={saveState.status === "saving"}
              className="profile-form"
              onSubmit={(event) => {
                void save(event);
              }}
            >
              <h4>
                {loadState.profile
                  ? t("botanicalProfilePanel.editProfile")
                  : t("botanicalProfilePanel.addProfile")}
              </h4>
              <FormSections
                mode="edit"
                error={
                  saveState.status === "error" && saveState.field
                    ? { messages: [saveState.message], field: saveState.field }
                    : undefined
                }
                errorFields={[
                  {
                    match: /description/i,
                    selector: "#profile-description",
                  },
                  {
                    match: /origin distribution/i,
                    selector: "#profile-origin_distribution",
                  },
                  { match: /cultivation/i, selector: "#profile-cultivation" },
                  { match: /uses/i, selector: "#profile-uses" },
                  { match: /warnings/i, selector: "#profile-warnings" },
                ]}
                disabled={saveState.status === "saving"}
                panels={[
                  {
                    id: "reference",
                    label: t("botanicalProfilePanel.descriptionOrigin"),
                    fields: ["description", "origin_distribution"],
                  },
                  {
                    id: "cultivation",
                    label: t("botanicalProfilePanel.cultivation"),
                    fields: ["cultivation"],
                  },
                  {
                    id: "uses",
                    label: t("botanicalProfilePanel.usesWarnings"),
                    fields: ["uses", "warnings"],
                  },
                ].map(({ id, label, fields }) => ({
                  id,
                  label,
                  content: (
                    <>
                      {" "}
                      {sections
                        .filter(({ field }) => fields.includes(field))
                        .map(({ field, label }) => (
                          <div
                            className={
                              field === "description"
                                ? "field field--full"
                                : "field"
                            }
                            key={field}
                          >
                            <label htmlFor={`profile-${field}`}>{label}</label>
                            <textarea
                              id={`profile-${field}`}
                              name={field}
                              maxLength={20000}
                              rows={field === "description" ? 6 : 4}
                              value={values[field]}
                              disabled={saveState.status === "saving"}
                              aria-describedby={
                                field === "cultivation"
                                  ? "profile-cultivation-hint"
                                  : undefined
                              }
                              onChange={(event) => {
                                setValues((current) => ({
                                  ...current,
                                  [field]: event.target.value,
                                }));
                                if (saveState.status !== "idle")
                                  setSaveState({ status: "idle" });
                              }}
                            />
                            {field === "cultivation" && (
                              <small id="profile-cultivation-hint">
                                {t(
                                  "botanicalProfilePanel.generalCultivationGuidanceNotMeasurements",
                                )}
                              </small>
                            )}
                          </div>
                        ))}{" "}
                    </>
                  ),
                }))}
                cancel={
                  <button
                    className="button--secondary"
                    type="button"
                    disabled={saveState.status === "saving"}
                    onClick={() => {
                      setValues(valuesFromProfile(loadState.profile));
                      setSaveState({ status: "idle" });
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
                    type="submit"
                    disabled={saveState.status === "saving"}
                  >
                    {saveState.status === "saving"
                      ? t("botanicalProfilePanel.savingProfile")
                      : t("botanicalProfilePanel.saveProfile")}
                  </button>
                }
              />
            </form>
          )}
          {includeNativeRange && (
            <BotanicalNativeRangeManager identityId={identityId} />
          )}
          {saveState.status === "saved" && (
            <p className="notice notice--success" role="status">
              {saveState.message}
            </p>
          )}
          {saveState.status === "error" && (
            <div
              className="notice notice--error"
              role="alert"
              ref={feedbackRef}
              tabIndex={-1}
            >
              <p>{saveState.message}</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
