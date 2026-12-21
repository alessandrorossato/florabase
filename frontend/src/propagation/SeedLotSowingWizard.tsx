import { ActionButton } from "../components/Action";
import "../components/collection-page.css";
import {
  closeCollectionPage,
  setRecordRoute,
} from "../components/recordNavigation";
import "../components/collection-visual.css";
import { Field, FieldGroup } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import { FormSteps } from "../components/form/FormSteps";
import {
  collectErrors,
  formErrorsFrom,
  isWithin,
  type FormError,
} from "../components/form/formErrors";
import { seedLotSowingErrorSpec } from "./api";
import { sowingFieldErrors } from "../sowings/sowingForm";
import { SowingFormSections } from "../sowings/SowingFormFields";
import { useRecordName } from "../components/recordPresentation";
import { useEffect, useMemo, useState, type SyntheticEvent } from "react";

import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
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
  const [errors, setErrors] = useState<FormError[]>([]);
  const [pending, setPending] = useState(false);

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

  function continueToUsage(details: HTMLFormElement) {
    // Checked here: step 2 unmounts the date field, and its incomplete draft reads as unknown.
    const found = collectErrors(details, sowingFieldErrors(form));
    setErrors(found);
    if (found.length) return;
    setUsage("none");
    setRemainder(lot.quantity?.value ?? "");
    setStage(2);
  }

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (stage === 1) {
      continueToUsage(event.currentTarget);
      return;
    }
    const own: FormError[] = [];
    if (usage === "partial" && preview?.oversubscribed)
      own.push({
        field: "source_adjustment",
        message: t("seedLotSowingWizard.theSowingQuantityExceedsThe"),
      });
    if (usage === "partial" && !canPartial)
      own.push({
        field: "source_adjustment",
        message: t("seedLotSowingWizard.partialAdjustmentIsUnavailableBecause"),
      });
    if (usage === "partial" && sourceApproximate) {
      const value = Number(remainder);
      if (!remainder || !Number.isFinite(value) || value < 0)
        own.push({
          field: "source_adjustment.resulting_quantity",
          message: t("seedLotSowingWizard.enterANonNegativeResulting"),
        });
    }
    const found = collectErrors(event.currentTarget, own);
    if (found.length) {
      setErrors(found);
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
    setErrors([]);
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
      setPending(false);
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      const found = formErrorsFrom(error, seedLotSowingErrorSpec);
      setErrors(found);
      // Everything outside the seed usage choice belongs to the first step.
      if (
        found.some(
          ({ field }) =>
            field !== null && !isWithin(field, "source_adjustment"),
        )
      )
        setStage(1);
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
      <FormSteps
        current={stage - 1}
        steps={[
          t("seedLotSowingWizard.sowingDetails"),
          t("seedLotSowingWizard.seedUsage"),
        ]}
      />
      {stage === 1 ? (
        <FormLayout
          key="details"
          className="propagation-form collection-form sowing-form"
          errors={errors}
          pending={pending}
          onSubmit={(event) => void submit(event)}
          submit={
            <button type="submit">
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
        >
          <SowingFormSections
            form={form}
            updateForm={update}
            locations={locations}
            pending={pending}
            source={
              <div className="field">
                <span className="field-label">
                  {t("seedLotSowingWizard.sourceSeedlot")}
                </span>
                <strong>
                  {recordName(lot, t("seedLotSowingWizard.seedlot"))}
                </strong>
                <small>{t("seedLotSowingWizard.lockedToTheSourceAbove")}</small>
              </div>
            }
          />
        </FormLayout>
      ) : (
        <FormLayout
          key="usage"
          className="propagation-form collection-form sowing-form"
          errors={errors}
          pending={pending}
          onSubmit={(event) => void submit(event)}
          submit={
            <>
              <ActionButton
                icon="back"
                type="button"
                className="button--secondary"
                disabled={pending}
                onClick={() => {
                  setStage(1);
                  setErrors([]);
                }}
              >
                {t("seedLotSowingWizard.backToDetails")}
              </ActionButton>
              <button type="submit" disabled={pending}>
                {pending
                  ? t("seedLotSowingWizard.startingSowing")
                  : t("seedLotSowingWizard.startSowing")}
              </button>
            </>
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
        >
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
          <FieldGroup
            name="source_adjustment"
            label={t("seedLotSowingWizard.whatHappensToTheSource")}
            className="choice-cards"
          >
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
                    : t("seedLotSowingWizard.forExactCompatibleQuantitiesThe")}
                </small>
              </span>
            </label>
          </FieldGroup>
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
              <Field
                name="source_adjustment.resulting_quantity"
                id="resulting-estimate"
                label={t("seedLotSowingWizard.resultingEstimate")}
                help={t("seedLotSowingWizard.thisRemainsApproximateYouMay")}
              >
                {(control) => (
                  <div className="quantity-controls">
                    <input
                      {...control}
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
                )}
              </Field>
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
        </FormLayout>
      )}
    </section>
  );
}
