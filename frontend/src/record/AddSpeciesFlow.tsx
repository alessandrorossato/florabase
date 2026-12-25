import { Field } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { useEffect, useId, useState, type SyntheticEvent } from "react";

import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  createBotanicalIdentity,
  listBotanicalIdentities,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { CommonNamesField } from "../botanical-identities/CommonNamesField";
import {
  commonNamesToPayload,
  type CommonNameDraft,
} from "../botanical-identities/names";
import { ErrorState, LoadingState } from "../components/WorkspaceUI";
import { QuickAddNameField, type NameChoice } from "../quick-add/NameField";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import { getT } from "../i18n";
import { recordCatalog } from "../i18n/catalogs/record";
import { confirmLink, getIdentityTaxonomy } from "../taxonomy/api";

const t = getT(recordCatalog);
const tNames = getT(botanicalIdentitiesCatalog);

/** Links the new species to the WFO name the user picked; false when WFO is not available. */
async function linkPickedTaxon(
  created: BotanicalIdentityResponse,
  taxonId: string,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<boolean> {
  const { link, source } = await getIdentityTaxonomy(created.id, capability);
  // The server links a certain match by itself while it saves the species.
  if (link?.evidence.taxon.source_taxon_id === taxonId) return true;
  if (!source) return false;
  await confirmLink(
    created.id,
    {
      source_taxon_id: taxonId,
      checksum: source.checksum,
      expected_version: link?.version ?? null,
      identity_updated_at: created.updated_at,
    },
    token,
    capability,
  );
  return true;
}

export function AddSpeciesFlow({ onSaved }: { onSaved?: () => void }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const token = activeCsrfToken(auth.state);
  const id = useId();
  const [identities, setIdentities] = useState<
    BotanicalIdentityResponse[] | null
  >(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState("");
  const [choice, setChoice] = useState<NameChoice>({ kind: "text" });
  const [cultivar, setCultivar] = useState("");
  const [authorship, setAuthorship] = useState("");
  const [commonNames, setCommonNames] = useState<CommonNameDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const [saved, setSaved] = useState<{
    id: string;
    label: string;
    wfoWarning: boolean;
  } | null>(null);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listBotanicalIdentities(capability, controller.signal)
      .then((items) => {
        setIdentities(items);
        setLoadError(false);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setLoadError(true);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, attempt]);

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (saving || !token) return;
    const trimmed = name.trim();
    const found = collectErrors(
      event.currentTarget,
      trimmed
        ? []
        : [{ field: "scientific_name", message: t("species.enterSpecies") }],
    );
    setErrors(found);
    if (found.length) return;
    if (choice.kind === "existing") {
      window.location.hash = `#/identities/${choice.identity.id}`;
      return;
    }
    setSaving(true);
    try {
      const commonPayload = commonNamesToPayload(commonNames);
      const created = await createBotanicalIdentity(
        {
          scientific_name:
            choice.kind === "wfo"
              ? choice.candidate.taxon.scientific_name
              : trimmed,
          cultivar_name: cultivar.trim() || null,
          common_name: null,
          ...(authorship.trim() ? { authorship: authorship.trim() } : {}),
          ...(commonPayload.length > 0 ? { common_names: commonPayload } : {}),
        },
        token,
        capability,
      );
      let wfoWarning = false;
      if (choice.kind === "wfo") {
        try {
          wfoWarning = !(await linkPickedTaxon(
            created,
            choice.candidate.taxon.source_taxon_id,
            token,
            capability,
          ));
        } catch {
          // The species is saved: only its link is missing.
          wfoWarning = true;
        }
      }
      setSaved({ id: created.id, label: created.display_label, wfoWarning });
      onSaved?.();
      setName("");
      setChoice({ kind: "text" });
      setCultivar("");
      setAuthorship("");
      setCommonNames([]);
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      setErrors(
        formErrorsFrom(failure, {
          fallback: t("addSpecies.error"),
          codes: { botanical_identity_conflict: "scientific_name" },
        }),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card record-flow-card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t("addSpecies.title")}</h2>
      <div className="record-species-help">
        <details>
          <summary>{t("species.whatsThis")}</summary>
          <p className="field-help">{t("species.whatsThisBody")}</p>
        </details>
      </div>
      {loadError ? (
        <ErrorState
          onRetry={() => {
            setLoadError(false);
            setAttempt((n) => n + 1);
          }}
        >
          {t("error.references")}
        </ErrorState>
      ) : identities === null ? (
        <LoadingState>{t("loading.references")}</LoadingState>
      ) : (
        <FormLayout
          className="record-step-form"
          errors={errors}
          pending={saving}
          onSubmit={(event) => void submit(event)}
          submit={
            <button
              className="button--primary"
              type="submit"
              disabled={saving || !token}
            >
              {saving ? t("addSpecies.saving") : t("addSpecies.submit")}
            </button>
          }
        >
          {saved && (
            <p
              className={
                saved.wfoWarning
                  ? "notice notice--warning"
                  : "notice notice--success"
              }
              role="status"
            >
              {t.rich(
                saved.wfoWarning
                  ? "addSpecies.savedWithoutWfo"
                  : "addSpecies.saved",
                {
                  name: saved.label,
                  a: (chunks) => (
                    <a href={`#/identities/${saved.id}`}>{chunks}</a>
                  ),
                },
              )}
            </p>
          )}
          <QuickAddNameField
            identities={identities}
            capability={capability}
            value={name}
            choice={choice}
            disabled={saving}
            label={t("steps.species")}
            fieldName="scientific_name"
            onChange={(val, next) => {
              setName(val);
              setChoice(next);
            }}
          />
          {choice.kind !== "existing" && (
            <details className="record-more-details">
              <summary>{t("species.moreNames")}</summary>
              <div className="record-more-details__body">
                <Field
                  name="cultivar_name"
                  id={`${id}-cultivar`}
                  label={tNames("botanicalIdentityScreen.cultivar")}
                >
                  {(control) => (
                    <input
                      {...control}
                      value={cultivar}
                      disabled={saving}
                      onChange={(event) => {
                        setCultivar(event.currentTarget.value);
                      }}
                    />
                  )}
                </Field>
                <Field
                  name="authorship"
                  id={`${id}-author`}
                  label={tNames("names.authorship")}
                >
                  {(control) => (
                    <input
                      {...control}
                      value={authorship}
                      disabled={saving}
                      onChange={(event) => {
                        setAuthorship(event.currentTarget.value);
                      }}
                    />
                  )}
                </Field>
                <CommonNamesField
                  fieldName="common_names"
                  idPrefix={`${id}-cn`}
                  value={commonNames}
                  onChange={setCommonNames}
                  disabled={saving}
                />
              </div>
            </details>
          )}

          <p className="record-flow-links">
            <a
              className="button-link button--secondary"
              href="#/reference-catalog"
            >
              {t("addSpecies.browseCatalog")}
            </a>
            <a
              className="button-link button--secondary"
              href="#/identities?action=create"
            >
              {t("addSpecies.fullForm")}
            </a>
          </p>
        </FormLayout>
      )}
    </section>
  );
}
