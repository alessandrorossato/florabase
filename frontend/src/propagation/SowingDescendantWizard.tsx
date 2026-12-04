import "../components/collection-page.css";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  closeCollectionPage,
  setRecordRoute,
} from "../components/recordNavigation";
import "../components/collection-visual.css";
import { firstValidationField } from "../components/formValidation";
import { useMemo } from "react";
import { FormSections } from "../components/FormSections";
import {
  PlantEssentialsFields,
  PlantEntryDateField,
  PlantNotesField,
  type PlantFieldsState,
} from "../plants/PlantFormFields";
import {
  useRecordName,
  usePublishRecordIdentities,
} from "../components/recordPresentation";
import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { Breadcrumbs } from "../components/CollectionUI";
import {
  invalidDateControls,
  invalidDateErrorField,
} from "../seed-lots/dateControls";
import {
  listBotanicalIdentities,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { IdentityCreateDialog } from "../botanical-identities/IdentityCreateDialog";
import { listLocations, type LocationResponse } from "../locations/api";
import {
  createPlantFromSowing,
  createPlantGroupFromSowing,
  getSowing,
  type SowingLifecycle,
  type SowingResponse,
} from "../sowings/api";
import { getT } from "../i18n";
import { propagationCatalog } from "../i18n/catalogs/propagation";
const t = getT(propagationCatalog);

type Kind = "plant" | "group";

const sowingLifecycleLabels: Record<
  Exclude<SowingLifecycle, "reversed">,
  string
> = {
  active: t("sowingDescendantWizard.keepActive"),
  completed: t("sowingDescendantWizard.completeSowing"),
  failed: t("sowingDescendantWizard.markFailed"),
  abandoned: t("sowingDescendantWizard.abandonSowing"),
};

export function SowingDescendantWizard({
  sowingId,
  kind,
}: {
  sowingId: string;
  kind: Kind;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const recordName = useRecordName();
  const [data, setData] = useState<
    | { status: "loading" }
    | { status: "error" }
    | {
        status: "ready";
        sowing: SowingResponse;
        identities: BotanicalIdentityResponse[];
        locations: LocationResponse[];
      }
  >({ status: "loading" });
  const [identityId, setIdentityId] = useState("");
  const [identityDraft, setIdentityDraft] = useState<string | null>(null);
  const [form, setForm] = useState<PlantFieldsState>({
    label: "",
    locationId: "",
    collectionEntryDate: null,
    notes: "",
    quantityKind: "unknown",
    quantityValue: "",
  });
  const {
    label,
    locationId,
    collectionEntryDate: entryDate,
    notes,
    quantityKind,
    quantityValue,
  } = form;
  const updateForm = <K extends keyof PlantFieldsState>(
    key: K,
    value: PlantFieldsState[K],
  ) => {
    setForm((current) => ({ ...current, [key]: value }));
  };
  const [resultingLifecycle, setResultingLifecycle] =
    useState<SowingLifecycle>("active");
  const [pending, setPending] = useState(false);
  const [messages, setMessages] = useState<string[]>([]);
  const [validationField, setValidationField] = useState<string | undefined>();
  const feedback = useRef<HTMLDivElement>(null);
  usePublishRecordIdentities(
    data.status === "ready" ? data.identities : undefined,
  );
  const sectionError = useMemo(
    () => (messages.length ? { messages, field: validationField } : undefined),
    [messages, validationField],
  );

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void Promise.all([
      getSowing(sowingId, capability, controller.signal),
      listBotanicalIdentities(capability, controller.signal),
      listLocations(capability, controller.signal),
    ])
      .then(([sowing, identities, locations]) => {
        setData({ status: "ready", sowing, identities, locations });
        setIdentityId(sowing.seed_lot.botanical_identity_id);
        setForm((current) => ({
          ...current,
          locationId: sowing.location_id ?? "",
        }));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setData({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [sowingId, authorized, capability, sessionExpired]);

  if (data.status === "loading")
    return (
      <section className="workspace">
        <p role="status">
          {t("sowingDescendantWizard.loadingPropagationWorkflow")}
        </p>
      </section>
    );
  if (data.status === "error")
    return (
      <section className="workspace">
        <div className="notice notice--error" role="alert">
          {t("sowingDescendantWizard.florabaseCouldNotLoadThe")}
        </div>
      </section>
    );
  const { sowing, identities, locations } = data;
  if (sowing.lifecycle === "reversed")
    return (
      <section className="workspace">
        <p role="alert">
          {t("sowingDescendantWizard.thisSowingIsReversedAnd")}
        </p>
        <a href={`#/sowings/${sowing.id}`}>
          {t("sowingDescendantWizard.viewHistoricalSowing")}
        </a>
      </section>
    );

  const completionOutcome = (() => {
    if (resultingLifecycle !== "completed") return null;
    const quantity = sowing.quantity;
    if (
      quantity?.kind === "seed_count" &&
      !quantity.is_approximate &&
      sowing.germinated_count !== null
    ) {
      const notGerminated = Number(quantity.value) - sowing.germinated_count;
      return (
        <div className="completion-outcome" aria-live="polite">
          <h4>{t("sowingDescendantWizard.finalSowingOutcome")}</h4>
          <dl>
            <div>
              <dt>{t("sowingDescendantWizard.sown")}</dt>
              <dd>{quantity.value}</dd>
            </div>
            <div>
              <dt>{t("sowingDescendantWizard.germinated")}</dt>
              <dd>{sowing.germinated_count}</dd>
            </div>
            <div>
              <dt>{t("sowingDescendantWizard.notGerminated")}</dt>
              <dd>{String(Math.max(0, notGerminated))}</dd>
            </div>
          </dl>
          <p className="field-help">
            {t("sowingDescendantWizard.reviewOrCorrectTheFinal")}
          </p>
        </div>
      );
    }
    return (
      <div className="completion-outcome">
        <h4>{t("sowingDescendantWizard.finalSowingOutcome")}</h4>
        <p>
          {t("sowingDescendantWizard.theExactNonGerminatedRemainder")}{" "}
          {quantity?.kind === "weight"
            ? t("sowingDescendantWizard.weight")
            : quantity?.is_approximate
              ? t("sowingDescendantWizard.approximateQuantity")
              : t("sowingDescendantWizard.unknownQuantity")}
          {t("sowingDescendantWizard.youMayStillCompleteThe")}
        </p>
      </div>
    );
  })();

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setValidationField(undefined);
    const errors: string[] = [];
    if (!identityId)
      errors.push(t("sowingDescendantWizard.chooseABotanicalIdentity"));
    if (kind === "group" && quantityKind !== "unknown") {
      const value = Number(quantityValue);
      if (!quantityValue || !Number.isInteger(value) || value <= 0)
        errors.push(t("sowingDescendantWizard.plantGroupQuantityMustBe"));
    }
    errors.push(
      ...invalidDateControls(event.currentTarget).map(
        (control) => control.validationMessage,
      ),
    );
    if (errors.length) {
      setMessages(errors);
      return;
    }
    const common = {
      botanical_identity_id: identityId,
      label: label || null,
      collection_entry_date: entryDate,
      location_id: locationId || null,
      lifecycle: "active" as const,
      notes: notes || null,
    };
    const csrfToken = activeCsrfToken(auth.state);
    if (!csrfToken) return;
    setPending(true);
    setMessages([]);
    setValidationField(undefined);
    try {
      if (kind === "plant") {
        const result = await createPlantFromSowing(
          sowing.id,
          { plant: common, resulting_sowing_lifecycle: resultingLifecycle },
          csrfToken,
          capability,
        );
        setRecordRoute(`#/plants/${result.plant.id}`, true);
      } else {
        const result = await createPlantGroupFromSowing(
          sowing.id,
          {
            plant_group: {
              ...common,
              quantity:
                quantityKind === "unknown"
                  ? null
                  : {
                      value: Number(quantityValue),
                      is_approximate: quantityKind === "approximate",
                    },
            },
            resulting_sowing_lifecycle: resultingLifecycle,
          },
          csrfToken,
          capability,
        );
        setRecordRoute(`#/plant-groups/${result.plant_group.id}`, true);
      }
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setPending(false);
        return;
      }
      if (error instanceof ApiError && error.status === 422) {
        setValidationField(firstValidationField(error));
      }

      if (error instanceof ApiError && error.status === 401)
        auth.sessionExpired();
      else if (error instanceof ApiError && error.status === 409)
        setMessages([t("sowingDescendantWizard.theSourceSowingChangedBefore")]);
      else
        setMessages([
          t("sowingDescendantWizard.florabaseCouldNotCreateThe", {
            value:
              kind === "plant"
                ? t("sowingDescendantWizard.plant")
                : t("sowingDescendantWizard.plantGroup"),
          }),
        ]);
      setPending(false);
      window.setTimeout(() => feedback.current?.focus(), 0);
    }
  }

  return (
    <section
      className="workspace propagation-workspace plants-workspace guided-descendant-workspace"
      aria-labelledby="descendant-title"
    >
      <Breadcrumbs
        items={[
          {
            label: sowing.seed_lot.botanical_identity_display_label,
            href: `#/identities/${sowing.seed_lot.botanical_identity_id}?tab=plants`,
          },
          {
            label: recordName(sowing, t("sowingDescendantWizard.sowing")),
            href: `#/sowings/${sowing.id}`,
          },
          {
            label:
              kind === "plant"
                ? t("sowingDescendantWizard.createPlant")
                : t("sowingDescendantWizard.createPlantGroup"),
          },
        ]}
      />
      <div className="workspace-intro">
        <div>
          <p className="eyebrow">{t("sowingDescendantWizard.sowing")}</p>
          <h2 id="descendant-title">
            {t("sowingDescendantWizard.create")}{" "}
            {kind === "plant"
              ? t("sowingDescendantWizard.plant")
              : t("sowingDescendantWizard.plantGroup")}
          </h2>
          <p>
            {t("sowingDescendantWizard.from")}{" "}
            <strong>
              {recordName(sowing, t("sowingDescendantWizard.unlabelledSowing"))}
            </strong>
          </p>
          <p className="scientific-name">
            {sowing.seed_lot.botanical_identity_display_label}
          </p>
        </div>
      </div>
      <dl
        className="operation-source-summary"
        aria-label={t("sowingDescendantWizard.creatingFrom")}
      >
        <div>
          <dt>{t("sowingDescendantWizard.seedLotTerm")}</dt>
          <dd>
            <a href={`#/seeds/${sowing.seed_lot.id}`}>
              {recordName(
                {
                  label: sowing.seed_lot.label,
                  botanical_identity_id: sowing.seed_lot.botanical_identity_id,
                  botanical_identity_display_label:
                    sowing.seed_lot.botanical_identity_display_label,
                },
                t("sowingDescendantWizard.unlabelledSeedlot"),
              )}
            </a>
          </dd>
        </div>
        <div>
          <dt>{t("sowingDescendantWizard.sowing")}</dt>
          <dd>
            <a href={`#/sowings/${sowing.id}`}>
              {recordName(sowing, t("sowingDescendantWizard.unlabelledSowing"))}
            </a>
          </dd>
        </div>
      </dl>
      <form
        className="propagation-form collection-form plant-form descendant-form"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <FormSections
          mode="page"
          disabled={pending}
          error={sectionError}
          errorFields={[
            invalidDateErrorField,
            { match: /identity/i, selector: "#descendant-identity" },
            {
              match: /quantity|whole number/i,
              selector: "#plant-quantity-value",
            },
            {
              match: /collection entry/i,
              selector: "#plant-entry-date-precision",
            },
            { match: /notes/i, selector: "#plant-notes" },
          ]}
          panels={[
            {
              id: "essentials",
              label: t("sowingDescendantWizard.essentials"),
              content: (
                <>
                  <ReferencePicker
                    id="descendant-identity"
                    label={t("sowingDescendantWizard.botanicalIdentity")}
                    required
                    help={t(
                      "sowingDescendantWizard.preselectedFromTheSowingAnother",
                    )}
                    choices={identities.map((identity) => ({
                      id: identity.id,
                      label: identity.display_label,
                      scientificName: identity.scientific_name,
                    }))}
                    value={identityId}
                    onChange={setIdentityId}
                    onCreate={(query) => {
                      setIdentityDraft(query);
                    }}
                    createLabel={t("sowingDescendantWizard.createIdentity")}
                  />
                  {identityDraft !== null && (
                    <IdentityCreateDialog
                      initialName={identityDraft}
                      onClose={() => {
                        setIdentityDraft(null);
                      }}
                      onCreated={(identity) => {
                        setData((current) =>
                          current.status === "ready"
                            ? {
                                ...current,
                                identities: [
                                  ...current.identities.filter(
                                    (item) => item.id !== identity.id,
                                  ),
                                  identity,
                                ],
                              }
                            : current,
                        );
                        setIdentityId(identity.id);
                        setIdentityDraft(null);
                      }}
                    />
                  )}
                  <PlantEssentialsFields
                    form={form}
                    updateForm={updateForm}
                    pending={pending}
                    kind={kind}
                    locations={locations}
                  />
                </>
              ),
            },
            {
              id: "origin",
              label: t("sowingDescendantWizard.origin"),
              content: (
                <>
                  <p className="field--full recorded-origin">
                    <a href={`#/sowings/${sowing.id}`}>
                      {recordName(sowing, t("sowingDescendantWizard.sowing"))}
                    </a>
                  </p>
                  <PlantEntryDateField
                    form={form}
                    updateForm={updateForm}
                    pending={pending}
                  />
                </>
              ),
            },
            {
              id: "lifecycle",
              label: t("sowingDescendantWizard.lifecycleNotes"),
              content: (
                <>
                  <PlantNotesField
                    form={form}
                    updateForm={updateForm}
                    pending={pending}
                  />
                </>
              ),
            },
            {
              id: "outcome",
              label: t("sowingDescendantWizard.sowingAfterCreation"),
              content: (
                <div className="field--full">
                  <fieldset
                    className="sowing-state-options"
                    aria-describedby="descendant-state-help"
                  >
                    <legend className="sr-only">
                      {t("sowingDescendantWizard.resultingSowingLifecycle")}
                    </legend>
                    {(
                      Object.keys(sowingLifecycleLabels) as Exclude<
                        SowingLifecycle,
                        "reversed"
                      >[]
                    ).map((value) => (
                      <label key={value}>
                        <input
                          type="radio"
                          name="resulting-lifecycle"
                          checked={resultingLifecycle === value}
                          onChange={() => {
                            setResultingLifecycle(value);
                          }}
                        />
                        {sowingLifecycleLabels[value]}
                      </label>
                    ))}
                  </fieldset>
                  <p
                    className="field-help"
                    id="descendant-state-help"
                    aria-live="polite"
                  >
                    {resultingLifecycle === "active"
                      ? t(
                          "sowingDescendantWizard.theSowingStaysActiveDescendant",
                        )
                      : t("sowingDescendantWizard.theSowingWillBeMarked", {
                          resultingLifecycle,
                        })}
                  </p>
                  {completionOutcome}
                </div>
              ),
            },
          ]}
          submit={
            <button type="submit" disabled={pending}>
              {pending
                ? t("sowingDescendantWizard.creating")
                : kind === "plant"
                  ? t("sowingDescendantWizard.createPlant")
                  : t("sowingDescendantWizard.createPlantGroup")}
            </button>
          }
          cancel={
            <a
              className="button-link button--secondary"
              href={`#/sowings/${sowing.id}`}
              onClick={(event) => {
                if (
                  event.button !== 0 ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return;
                event.preventDefault();
                closeCollectionPage(`#/sowings/${sowing.id}`);
              }}
            >
              {t("sowingDescendantWizard.cancel")}
            </a>
          }
        />
        {messages.length > 0 && (
          <div
            className="notice notice--error"
            role="alert"
            tabIndex={-1}
            ref={feedback}
          >
            <ul>
              {messages.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </section>
  );
}
