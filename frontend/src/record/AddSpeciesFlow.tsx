import { useEffect, useId, useState, type SyntheticEvent } from "react";

import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
  requestJson,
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

const t = getT(recordCatalog);
const tNames = getT(botanicalIdentitiesCatalog);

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
  const [error, setError] = useState<string | null>(null);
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
    if (!trimmed) {
      setError(t("species.enterSpecies"));
      return;
    }
    if (choice.kind === "existing") {
      window.location.hash = `#/identities/${choice.identity.id}`;
      return;
    }
    setSaving(true);
    setError(null);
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
        // Best-effort WFO link confirmation using the local index checksum if available.
        try {
          const statusRes = await requestJson<{
            snapshot?: { checksum?: string | null } | null;
          }>("/api/v1/taxonomy/status", { capability });
          const checksum = statusRes.snapshot?.checksum;
          if (checksum) {
            await requestJson(
              `/api/v1/botanical-identities/${created.id}/taxonomy-link`,
              {
                method: "PUT",
                headers: {
                  "Content-Type": "application/json",
                  "X-CSRF-Token": token,
                },
                capability,
                body: JSON.stringify({
                  source_taxon_id: choice.candidate.taxon.source_taxon_id,
                  checksum,
                  expected_version: null,
                  identity_updated_at: created.updated_at,
                }),
              },
            );
          } else {
            wfoWarning = true;
          }
        } catch {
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
      setError(t("addSpecies.error"));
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
        <form
          className="record-step-form"
          onSubmit={(event) => void submit(event)}
          noValidate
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
            onChange={(val, next) => {
              setName(val);
              setChoice(next);
            }}
          />
          {choice.kind !== "existing" && (
            <details className="record-more-details">
              <summary>{t("species.moreNames")}</summary>
              <div className="record-more-details__body">
                <div className="field">
                  <label htmlFor={`${id}-cultivar`}>
                    {tNames("botanicalIdentityScreen.cultivar")}
                  </label>
                  <input
                    id={`${id}-cultivar`}
                    value={cultivar}
                    disabled={saving}
                    onChange={(event) => {
                      setCultivar(event.currentTarget.value);
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${id}-author`}>
                    {tNames("names.authorship")}
                  </label>
                  <input
                    id={`${id}-author`}
                    value={authorship}
                    disabled={saving}
                    onChange={(event) => {
                      setAuthorship(event.currentTarget.value);
                    }}
                  />
                </div>
                <CommonNamesField
                  idPrefix={`${id}-cn`}
                  value={commonNames}
                  onChange={setCommonNames}
                  disabled={saving}
                />
              </div>
            </details>
          )}
          {error && (
            <p className="notice notice--error" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" disabled={saving || !token}>
              {saving ? t("addSpecies.saving") : t("addSpecies.submit")}
            </button>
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
          </div>
        </form>
      )}
    </section>
  );
}
