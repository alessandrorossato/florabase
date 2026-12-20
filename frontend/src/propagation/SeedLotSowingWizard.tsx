import { ActionButton } from "../components/Action";
import "../components/collection-page.css";
import {
  closeCollectionPage,
  setRecordRoute,
} from "../components/recordNavigation";
import "../components/collection-visual.css";
import { firstValidationField } from "../components/formValidation";
import { FormSections } from "../components/FormSections";
import {
  sowingFormPanels,
  sowingErrorFields,
} from "../sowings/SowingFormFields";
import { useRecordName } from "../components/recordPresentation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";

import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { invalidDateControls } from "../seed-lots/dateControls";
import { Breadcrumbs } from "../components/CollectionUI";
import { listLocations, type LocationResponse } from "../locations/api";
import {
  createSowingFromSeedLot,
  listSeedLots,
  type PartialDate,
  type SeedLotResponse,
  type SeedLotSowingTransitionCreate,
} from "../seed-lots/api";
import { getT } from "../i18n";
import { propagationCatalog } from "../i18n/catalogs/propagation";
const t = getT(propagationCatalog);

type QuantityKind = "unknown" | "seed_count" | "weight";
type UsageMode = "partial" | "use_all" | "none";

interface FormState {
  label: string;
  sowingDate: PartialDate | null;
  quantityKind: QuantityKind;
  quantityValue: string;
  quantityUnit: "g" | "mg";
  quantityApproximate: boolean;
  locationId: string;
  methodContainer: string;
  substrate: string;
  pretreatment: string;
  temperatureMinC: string;
  temperatureMaxC: string;
  environment: string;
  notes: string;
}

function initialForm(lot: SeedLotResponse): FormState {
  return {
    label: "",
    sowingDate: null,
    quantityKind: lot.quantity?.kind ?? "unknown",
    quantityValue: "",
    quantityUnit:
      lot.quantity?.kind === "weight" ? (lot.quantity.unit ?? "g") : "g",
    quantityApproximate: lot.quantity?.is_approximate ?? false,
    locationId: lot.location_id ?? "",
    methodContainer: "",
    substrate: "",
    pretreatment: "",
    temperatureMinC: "",
    temperatureMaxC: "",
    environment: "",
    notes: "",
  };
}

const blankForm: FormState = {
  label: "",
  sowingDate: null,
  quantityKind: "unknown",
  quantityValue: "",
  quantityUnit: "g",
  quantityApproximate: false,
  locationId: "",
  methodContainer: "",
  substrate: "",
  pretreatment: "",
  temperatureMinC: "",
  temperatureMaxC: "",
  environment: "",
  notes: "",
};

function quantityText(lot: SeedLotResponse): string {
  if (!lot.quantity) return t("seedLotSowingWizard.quantityUnknown");
  const unit =
    lot.quantity.kind === "seed_count"
      ? t("seedLotSowingWizard.seeds")
      : lot.quantity.unit;
  return `${lot.quantity.is_approximate ? t("seedLotSowingWizard.about") : ""}${lot.quantity.value} ${unit ?? ""}`;
}

export function SeedLotSowingWizard({ seedLotId }: { seedLotId: string }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const recordName = useRecordName();

  const [data, setData] = useState<
    | { status: "loading" }
    | { status: "error" }
    | { status: "ready"; lot: SeedLotResponse; locations: LocationResponse[] }
  >({ status: "loading" });
  const [form, setForm] = useState<FormState>(blankForm);
  const [stage, setStage] = useState<1 | 2>(1);
  const [usage, setUsage] = useState<UsageMode>("none");
  const [remainder, setRemainder] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const [validationField, setValidationField] = useState<string | undefined>();
  const sectionError = useMemo(
    () => (messages.length ? { messages, field: validationField } : undefined),
    [messages, validationField],
  );
  const [pending, setPending] = useState(false);
  const feedback = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void Promise.all([
      listSeedLots(capability, controller.signal),
      listLocations(capability, controller.signal),
    ])
      .then(([lots, locations]) => {
        const lot = lots.find(({ id }) => id === seedLotId);
        if (!lot) throw new Error("missing");
        setData({ status: "ready", lot, locations });
        setForm(initialForm(lot));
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
  }, [seedLotId, authorized, capability, sessionExpired]);

  const preview = useMemo(() => {
    if (data.status !== "ready" || !data.lot.quantity) return null;
    const source = Number(data.lot.quantity.value);
    const used = Number(form.quantityValue);
    const compatible =
      form.quantityKind === data.lot.quantity.kind &&
      (form.quantityKind !== "weight" ||
        form.quantityUnit === data.lot.quantity.unit);
    if (!compatible || !form.quantityValue || !Number.isFinite(used))
      return {
        compatible,
        suggested: null,
        oversubscribed: false,
        matchesSource: false,
      };
    return {
      compatible,
      suggested: data.lot.quantity.is_approximate
        ? null
        : Math.max(0, source - used),
      oversubscribed: !data.lot.quantity.is_approximate && used > source,
      matchesSource: used === source,
    };
  }, [data, form]);

  if (data.status === "loading")
    return (
      <section className="workspace">
        <p role="status">{t("seedLotSowingWizard.loadingGuidedSowing")}</p>
      </section>
    );
  if (data.status === "error")
    return (
      <section className="workspace">
        <div className="notice notice--error" role="alert">
          {t("seedLotSowingWizard.florabaseCouldNotLoadThe")}
        </div>
      </section>
    );
  const { lot, locations } = data;
  const sourceApproximate = Boolean(lot.quantity?.is_approximate);
  const sourceUnknown = lot.quantity === null;
  const canPartial =
    sourceUnknown ||
    (Boolean(preview?.compatible) &&
      !preview?.oversubscribed &&
      (sourceApproximate || !form.quantityApproximate));
  const canUseAll =
    sourceUnknown ||
    form.quantityKind === "unknown" ||
    (Boolean(preview?.compatible) &&
      (sourceApproximate ||
        form.quantityApproximate ||
        preview?.matchesSource));

  function validateDetails(): string[] {
    const errors: string[] = [];
    const amount = Number(form.quantityValue);
    if (form.quantityKind !== "unknown") {
      if (!form.quantityValue || !Number.isFinite(amount) || amount <= 0)
        errors.push(t("seedLotSowingWizard.quantitySownMustBeGreater"));
      if (form.quantityKind === "seed_count" && !Number.isInteger(amount))
        errors.push(t("seedLotSowingWizard.seedCountMustBeA"));
    }
    const minimum = Number(form.temperatureMinC);
    const maximum = Number(form.temperatureMaxC);
    if (form.temperatureMinC && !Number.isFinite(minimum))
      errors.push(t("seedLotSowingWizard.enterAValidMinimumTemperature"));
    if (form.temperatureMaxC && !Number.isFinite(maximum))
      errors.push(t("seedLotSowingWizard.enterAValidMaximumTemperature"));
    if (form.temperatureMinC && form.temperatureMaxC && minimum > maximum)
      errors.push(
        t("seedLotSowingWizard.minimumTemperatureCannotExceedMaximum"),
      );
    return errors;
  }

  function continueToUsage(details: HTMLFormElement | null) {
    setValidationField(undefined);
    // Checked here: step 2 unmounts the date field, and its incomplete draft reads as unknown.
    const errors = [
      ...validateDetails(),
      ...(details ? invalidDateControls(details) : []).map(
        (control) => control.validationMessage,
      ),
    ];
    if (errors.length) {
      setValidationField(errors[0]);
      setMessages(errors);
      return;
    }
    setUsage("none");
    setRemainder(lot.quantity?.value ?? "");
    setMessages([]);
    setStage(2);
  }

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (stage === 1) {
      continueToUsage(event.currentTarget);
      return;
    }
    const errors: string[] = [];
    if (usage === "partial" && preview?.oversubscribed)
      errors.push(t("seedLotSowingWizard.theSowingQuantityExceedsThe"));
    if (usage === "partial" && !canPartial)
      errors.push(
        t("seedLotSowingWizard.partialAdjustmentIsUnavailableBecause"),
      );
    if (usage === "partial" && sourceApproximate) {
      const value = Number(remainder);
      if (!remainder || !Number.isFinite(value) || value < 0)
        errors.push(t("seedLotSowingWizard.enterANonNegativeResulting"));
    }
    if (errors.length) {
      setMessages(errors);
      feedback.current?.focus();
      return;
    }
    const quantity =
      form.quantityKind === "unknown"
        ? null
        : {
            kind: form.quantityKind,
            value: form.quantityValue,
            unit: form.quantityKind === "weight" ? form.quantityUnit : null,
            is_approximate: form.quantityApproximate,
          };
    const source_adjustment: SeedLotSowingTransitionCreate["source_adjustment"] =
      usage === "none"
        ? { mode: "none" }
        : usage === "use_all"
          ? { mode: "use_all" }
          : {
              mode: "partial",
              resulting_quantity:
                sourceApproximate && lot.quantity
                  ? {
                      kind: lot.quantity.kind,
                      value: remainder,
                      unit: lot.quantity.unit,
                      is_approximate: true,
                    }
                  : null,
            };
    const csrfToken = activeCsrfToken(auth.state);
    if (!csrfToken) return;
    setPending(true);
    setMessages([]);
    setValidationField(undefined);
    try {
      const result = await createSowingFromSeedLot(
        lot.id,
        {
          sowing: {
            label: form.label || null,
            sowing_date: form.sowingDate,
            quantity,
            germinated_count: null,
            location_id: form.locationId || null,
            method_container: form.methodContainer || null,
            substrate: form.substrate || null,
            pretreatment: form.pretreatment || null,
            temperature_min_c: form.temperatureMinC || null,
            temperature_max_c: form.temperatureMaxC || null,
            environment: form.environment || null,
            lifecycle: "active",
            notes: form.notes || null,
          },
          source_adjustment,
        },
        csrfToken,
        capability,
      );
      setRecordRoute(`#/sowings/${result.sowing.id}`, true);
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setPending(false);
        return;
      }
      if (error instanceof ApiError && error.status === 422) {
        setValidationField(firstValidationField(error));
        const field = firstValidationField(error);
        if (field?.startsWith("sowing_")) setStage(1);
      }

      if (error instanceof ApiError && error.status === 401)
        auth.sessionExpired();
      else if (error instanceof ApiError && error.status === 409)
        setMessages([t("seedLotSowingWizard.theSourceSeedlotChangedOr")]);
      else setMessages([t("seedLotSowingWizard.florabaseCouldNotCreateThe")]);
      setPending(false);
      window.setTimeout(() => feedback.current?.focus(), 0);
    }
  }

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  return (
    <section
      className="workspace propagation-workspace sowings-workspace"
      aria-labelledby="guided-sowing-title"
    >
      <Breadcrumbs
        items={[
          {
            label: lot.botanical_identity.display_label,
            href: `#/identities/${lot.botanical_identity.id}?tab=seeds`,
          },
          {
            label: recordName(lot, t("seedLotSowingWizard.seedlot")),
            href: `#/seeds/${lot.id}`,
          },
          { label: t("seedLotSowingWizard.startSowing") },
        ]}
      />
      <div className="workspace-intro">
        <div>
          <p className="eyebrow">
            {t("seedLotSowingWizard.guidedPropagationStepOf2", {
              stage: String(stage),
            })}
          </p>
          <h1 id="guided-sowing-title">
            {t("seedLotSowingWizard.startSowing")}
          </h1>
          <p>{t("seedLotSowingWizard.recordTheSowingThenChoose")}</p>
        </div>
      </div>
      <section
        className="seed-sowing-source"
        aria-labelledby="source-seed-lot-title"
      >
        <h3 id="source-seed-lot-title">
          {t("seedLotSowingWizard.sourceSeedLot")}
        </h3>
        <dl>
          <div>
            <dt>{t("seedLotSowingWizard.lot")}</dt>
            <dd>
              <a href={`#/seeds/${lot.id}`}>
                {recordName(lot, t("seedLotSowingWizard.unlabelledSeedLot"))}
              </a>
            </dd>
          </div>
          <div>
            <dt>{t("seedLotSowingWizard.botanicalIdentity")}</dt>
            <dd>{lot.botanical_identity.display_label}</dd>
          </div>
          <div>
            <dt>{t("seedLotSowingWizard.currentQuantity")}</dt>
            <dd>{quantityText(lot)}</dd>
          </div>
          <div>
            <dt>{t("seedLotSowingWizard.storage")}</dt>
            <dd>
              {lot.location?.display_path ??
                t("seedLotSowingWizard.notRecorded")}
            </dd>
          </div>
          <div>
            <dt>{t("seedLotSowingWizard.status")}</dt>
            <dd>
              {lot.lifecycle.charAt(0).toUpperCase() + lot.lifecycle.slice(1)}
            </dd>
          </div>
        </dl>
      </section>
      <form
        className="propagation-form collection-form sowing-form"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        {stage === 1 ? (
          <>
            <h3>{t("seedLotSowingWizard.sowingDetails")}</h3>
            <FormSections
              mode="page"
              disabled={pending}
              error={sectionError}
              errorFields={sowingErrorFields}
              panels={sowingFormPanels({
                form,
                updateForm: update,
                locations,
                pending,
                source: (
                  <div className="field">
                    <span className="field-label">
                      {t("seedLotSowingWizard.sourceSeedlot")}
                    </span>
                    <strong>
                      {recordName(lot, t("seedLotSowingWizard.seedlot"))}
                    </strong>
                    <small>
                      {t("seedLotSowingWizard.lockedToTheSourceAbove")}
                    </small>
                  </div>
                ),
              })}
              submit={
                <button
                  className="button--primary"
                  type="button"
                  onClick={(event) => {
                    continueToUsage(event.currentTarget.form);
                  }}
                >
                  {t("seedLotSowingWizard.reviewSeedUsage")}
                </button>
              }
              cancel={
                <a
                  className="button-link button--secondary"
                  href={`#/seeds/${lot.id}`}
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
                    closeCollectionPage(`#/seeds/${lot.id}`);
                  }}
                >
                  {t("seedLotSowingWizard.cancel")}
                </a>
              }
            />
            {messages.length > 0 && (
              <div className="notice notice--error" role="alert">
                <ul>
                  {messages.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <>
            <h3>{t("seedLotSowingWizard.seedUsage")}</h3>
            <p>{t("seedLotSowingWizard.chooseTheEffectOnThe")}</p>
            <div className="quantity-effect" aria-live="polite">
              <p>
                <strong>{t("seedLotSowingWizard.currentSource")}</strong>{" "}
                {quantityText(lot)}
              </p>
              <p>
                <strong>{t("seedLotSowingWizard.sowing")}</strong>{" "}
                {form.quantityKind === "unknown"
                  ? t("seedLotSowingWizard.quantityUnknown")
                  : t(
                      form.quantityApproximate
                        ? "seedLotSowingWizard.aboutQuantity"
                        : "seedLotSowingWizard.quantity",
                      {
                        value: form.quantityValue,
                        unit:
                          form.quantityKind === "seed_count"
                            ? t("seedLotSowingWizard.seeds")
                            : form.quantityUnit,
                      },
                    )}
              </p>
            </div>
            <fieldset className="choice-cards">
              <legend>{t("seedLotSowingWizard.whatHappensToTheSource")}</legend>
              <label>
                <input
                  type="radio"
                  name="usage"
                  checked={usage === "none"}
                  onChange={() => {
                    setUsage("none");
                  }}
                />{" "}
                <span>
                  <strong>
                    {t("seedLotSowingWizard.keepInventoryUnchanged")}
                  </strong>
                  <small>
                    {t("seedLotSowingWizard.createsTheSowingWithoutAdjusting")}
                  </small>
                </span>
              </label>
              {canPartial && (
                <label>
                  <input
                    type="radio"
                    name="usage"
                    checked={usage === "partial"}
                    onChange={() => {
                      setUsage("partial");
                    }}
                  />{" "}
                  <span>
                    <strong>
                      {sourceUnknown
                        ? t("seedLotSowingWizard.recordPartialUseQuantityStays")
                        : t("seedLotSowingWizard.usePartOfTheLot")}
                    </strong>
                    <small>
                      {sourceApproximate
                        ? t(
                            "seedLotSowingWizard.confirmAnEditableResultingEstimate",
                          )
                        : sourceUnknown
                          ? t("seedLotSowingWizard.noNumericAmountWillBe")
                          : t(
                              "seedLotSowingWizard.willRemainAfterExactSubtraction",
                              {
                                value: String(preview?.suggested ?? ""),
                                value2:
                                  lot.quantity?.kind === "seed_count"
                                    ? t("seedLotSowingWizard.seeds")
                                    : (lot.quantity?.unit ?? ""),
                              },
                            )}
                    </small>
                  </span>
                </label>
              )}
              <label aria-disabled={!canUseAll}>
                <input
                  type="radio"
                  name="usage"
                  disabled={!canUseAll}
                  checked={usage === "use_all"}
                  onChange={() => {
                    setUsage("use_all");
                  }}
                />{" "}
                <span>
                  <strong>{t("seedLotSowingWizard.useTheWholeLot")}</strong>
                  <small>
                    {canUseAll
                      ? t(
                          "seedLotSowingWizard.theSourceBecomesExhaustedApproximate",
                        )
                      : t(
                          "seedLotSowingWizard.forExactCompatibleQuantitiesThe",
                        )}
                  </small>
                </span>
              </label>
            </fieldset>
            {!canPartial && !preview?.oversubscribed && (
              <div className="notice" role="status">
                {t("seedLotSowingWizard.theseSourceAndSowingQuantities")}
              </div>
            )}
            {usage === "partial" && sourceApproximate && (
              <div className="estimate-editor">
                <p>
                  {t("seedLotSowingWizard.currentEstimate", {
                    quantityText: quantityText(lot),
                  })}
                </p>
                <div className="field">
                  <label htmlFor="resulting-estimate">
                    {t("seedLotSowingWizard.resultingEstimate")}
                  </label>
                  <div className="quantity-controls">
                    <input
                      id="resulting-estimate"
                      inputMode="decimal"
                      value={remainder}
                      onChange={(event) => {
                        setRemainder(event.currentTarget.value);
                      }}
                    />
                    <span>
                      {lot.quantity?.kind === "seed_count"
                        ? t("seedLotSowingWizard.seeds")
                        : lot.quantity?.unit}
                    </span>
                  </div>
                  <small>
                    {t("seedLotSowingWizard.thisRemainsApproximateYouMay")}
                  </small>
                </div>
              </div>
            )}
            <div className="seed-sowing-confirmation" role="status">
              <strong>{t("seedLotSowingWizard.beforeYouStart")}</strong>
              <p>
                {t("seedLotSowingWizard.aNewSowingWillBe")}{" "}
                {recordName(lot, t("seedLotSowingWizard.thisSeedLot"))}.
              </p>
              <p>
                {usage === "none"
                  ? t("seedLotSowingWizard.theSourceQuantityAndLifecycle")
                  : usage === "use_all"
                    ? t("seedLotSowingWizard.theSourceWillBecomeExhausted")
                    : sourceUnknown
                      ? t("seedLotSowingWizard.partialUseWillBeRecorded")
                      : sourceApproximate
                        ? remainder
                          ? t(
                              "seedLotSowingWizard.theResultingSourceEstimateMust",
                              {
                                remainder,
                                value:
                                  lot.quantity?.kind === "seed_count"
                                    ? t("seedLotSowingWizard.seeds")
                                    : (lot.quantity?.unit ?? ""),
                              },
                            )
                          : t(
                              "seedLotSowingWizard.enterTheResultingSourceEstimate",
                            )
                        : t("seedLotSowingWizard.willRemainInTheSource", {
                            value: String(preview?.suggested ?? ""),
                            value2:
                              lot.quantity?.kind === "seed_count"
                                ? t("seedLotSowingWizard.seeds")
                                : (lot.quantity?.unit ?? ""),
                          })}
              </p>
            </div>
            {preview?.oversubscribed && (
              <div className="notice notice--error" role="alert">
                {t("seedLotSowingWizard.theSowingQuantityExceedsTheExact")}
              </div>
            )}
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
            <div className="actions">
              <button type="submit" disabled={pending}>
                {pending
                  ? t("seedLotSowingWizard.startingSowing")
                  : t("seedLotSowingWizard.startSowing")}
              </button>
              <ActionButton
                icon="back"
                type="button"
                className="button--secondary"
                disabled={pending}
                onClick={() => {
                  setStage(1);
                  setMessages([]);
                }}
              >
                {t("seedLotSowingWizard.backToDetails")}
              </ActionButton>
              <a
                className="button-link button--secondary"
                href={`#/seeds/${lot.id}`}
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
                  closeCollectionPage(`#/seeds/${lot.id}`);
                }}
              >
                {t("seedLotSowingWizard.cancel")}
              </a>
            </div>
          </>
        )}
      </form>
    </section>
  );
}
