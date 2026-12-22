import {
  useEffect,
  useId,
  useMemo,
  useReducer,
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
import {
  listBotanicalIdentities,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { CommonNamesField } from "../botanical-identities/CommonNamesField";
import { Field, FieldGroup } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import { FormSteps } from "../components/form/FormSteps";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { ErrorState, LoadingState } from "../components/WorkspaceUI";
import {
  listLocations,
  locationsForScope,
  type LocationResponse,
} from "../locations/api";
import { listOrders, type Order } from "../orders/api";
import { useDefaultCurrency } from "../orders/useDefaultCurrency";
import { QuickAddNameField } from "../quick-add/NameField";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import { listSuppliers, type SupplierResponse } from "../suppliers/api";
import { materialLabels } from "../ui-pages/Cuttings/api";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import { getT } from "../i18n";
import { recordCatalog } from "../i18n/catalogs/record";
import {
  entryAcquire,
  entryRecordHref,
  type EntryAcquireResponse,
} from "./api";
import type { AcquireFlowId } from "./choices";
import {
  ACQUIRE_STEPS,
  acquireReducer,
  buildAcquirePayload,
  createInitialAcquireState,
  locationScopeForAcquireFlow,
  newOrderCurrencyOf,
  validateAcquireStep,
  acquireErrorSpec,
  acquireStepOf,
  type AcquireFlowState,
  type CuttingMaterialType,
  type OriginValue,
  type ProvenanceType,
  type SupplierKind,
} from "./flowState";
import { readSmartDefaults, writeSmartDefaults } from "./storage";

const t = getT(recordCatalog);
const tNames = getT(botanicalIdentitiesCatalog);

interface ReferencesData {
  identities: BotanicalIdentityResponse[];
  locations: LocationResponse[];
  suppliers: SupplierResponse[];
  orders: Order[];
}

function buildSummaryItems(
  state: AcquireFlowState,
  refs: ReferencesData,
): string[] {
  const items: string[] = [];
  if (state.speciesName.trim()) {
    if (state.speciesChoice.kind === "existing") {
      items.push(
        t("summary.reuseSpecies", {
          name: state.speciesChoice.identity.display_label,
        }),
      );
    } else if (state.speciesChoice.kind === "wfo") {
      items.push(t("summary.newSpeciesWfo"));
    } else {
      items.push(t("summary.newSpecies"));
    }
  }
  if (state.supplierMode === "new" && state.newSupplierName.trim()) {
    items.push(
      t("summary.newSupplier", { name: state.newSupplierName.trim() }),
    );
  } else if (state.supplierMode === "existing" && state.supplierId) {
    const sup = refs.suppliers.find((s) => s.id === state.supplierId);
    if (sup) items.push(t("summary.existingSupplier", { name: sup.name }));
  }
  if (state.flow !== "got-plant") {
    if (state.orderMode === "new") {
      const ref = state.newOrderReference.trim();
      items.push(
        ref
          ? t("summary.newOrder", { reference: ref })
          : t("summary.newOrderNoRef"),
      );
    } else if (state.orderMode === "existing" && state.orderId) {
      const ord = refs.orders.find((o) => o.id === state.orderId);
      items.push(
        t("summary.existingOrder", {
          reference: ord?.order_reference ?? state.orderId.slice(0, 8),
        }),
      );
    }
  }
  const hasAcq = Boolean(
    state.accessionNumber.trim() ||
    state.provenanceType !== "U" ||
    state.collector.trim() ||
    state.collectorNumber.trim() ||
    state.permitReference.trim(),
  );
  if (hasAcq) items.push(t("summary.newAcquisition"));

  if (state.flow === "got-seeds") items.push(t("summary.materialSeedLot"));
  else if (state.flow === "got-cuttings")
    items.push(t("summary.materialVegetativeLot"));
  else if (state.plantKind === "plant_group")
    items.push(t("summary.materialPlantGroup"));
  else items.push(t("summary.materialPlant"));

  return items;
}

export function AcquireFlow({
  flow,
  scope,
  onNavigate,
  onRecorded,
}: {
  flow: AcquireFlowId;
  scope: string;
  onNavigate: (href: string) => void;
  onRecorded?: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const token = activeCsrfToken(auth.state);
  const id = useId();
  const speciesWrapRef = useRef<HTMLDivElement>(null);

  const [refsState, setRefsState] = useState<
    | { status: "loading" }
    | { status: "error" }
    | { status: "ready"; data: ReferencesData }
  >({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  const [state, dispatch] = useReducer(acquireReducer, undefined, () =>
    createInitialAcquireState(flow, readSmartDefaults(scope)),
  );
  const defaultCurrency = useDefaultCurrency(state.orderMode === "new");
  const [errors, setErrors] = useState<FormError[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<EntryAcquireResponse | null>(
    null,
  );
  const initializedDefaults = useRef(false);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void Promise.all([
      listBotanicalIdentities(capability, controller.signal),
      listLocations(capability, controller.signal),
      listSuppliers(capability, controller.signal),
      flow === "got-plant"
        ? Promise.resolve({
            items: [] as Order[],
            total: 0,
            offset: 0,
            limit: 50,
          })
        : listOrders("", "", 0, capability, controller.signal, 100),
    ])
      .then(([identities, locations, suppliers, orderPage]) => {
        if (controller.signal.aborted) return;
        const data: ReferencesData = {
          identities,
          locations,
          suppliers,
          orders: orderPage.items,
        };
        setRefsState({ status: "ready", data });
        if (!initializedDefaults.current) {
          initializedDefaults.current = true;
          const validSup = new Set(
            suppliers.filter((s) => !s.retired_at).map((s) => s.id),
          );
          const locScope = locationScopeForAcquireFlow(flow);
          const validLoc = new Set(
            locationsForScope(locations, locScope)
              .filter((l) => !l.retired_at)
              .map((l) => l.id),
          );
          const seeded = createInitialAcquireState(
            flow,
            readSmartDefaults(scope),
            validSup,
            validLoc,
          );
          dispatch({
            type: "PATCH",
            patch: {
              supplierMode: seeded.supplierMode,
              supplierId: seeded.supplierId,
              origin: seeded.origin,
              locationId: seeded.locationId,
            },
          });
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setRefsState({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, flow, scope, attempt]);

  const currentStep = ACQUIRE_STEPS[state.stepIndex];
  const stepLabels: Record<(typeof ACQUIRE_STEPS)[number], string> = {
    species: t("steps.species"),
    source: t("steps.source"),
    details: t("steps.details"),
    review: t("steps.review"),
  };

  const summaryItems = useMemo(
    () =>
      refsState.status === "ready"
        ? buildSummaryItems(state, refsState.data)
        : [],
    [state, refsState],
  );

  // Errors of a later step wait until that step is open.
  const stepErrors = useMemo(
    () =>
      errors.filter(
        ({ field }) => field === null || acquireStepOf(field) === currentStep,
      ),
    [errors, currentStep],
  );

  function goNext(form: HTMLFormElement) {
    const found = collectErrors(
      form,
      validateAcquireStep(state, currentStep, defaultCurrency),
    );
    setErrors([
      ...found,
      ...errors.filter(
        ({ field }) => field !== null && acquireStepOf(field) !== currentStep,
      ),
    ]);
    if (!found.length)
      dispatch({ type: "SET_STEP", stepIndex: state.stepIndex + 1 });
  }

  function goBack() {
    dispatch({ type: "SET_STEP", stepIndex: state.stepIndex - 1 });
  }

  /** Opens the first step that has something to correct. */
  function showErrors(found: FormError[]) {
    setErrors(found);
    const steps = found.flatMap(({ field }) =>
      field === null ? [] : [ACQUIRE_STEPS.indexOf(acquireStepOf(field))],
    );
    if (steps.length)
      dispatch({ type: "SET_STEP", stepIndex: Math.min(...steps) });
  }

  async function save(another: boolean) {
    if (saving || !token) return;
    const found = ACQUIRE_STEPS.flatMap((step) =>
      validateAcquireStep(state, step, defaultCurrency),
    );
    if (found.length) {
      showErrors(found);
      return;
    }
    setSaving(true);
    setErrors([]);
    try {
      const payload = buildAcquirePayload(state, defaultCurrency);
      const result = await entryAcquire(payload, token, capability);
      onRecorded?.();
      writeSmartDefaults(scope, {
        ...(result.supplier_id ? { supplierId: result.supplier_id } : {}),
        ...(state.locationId
          ? flow === "got-seeds"
            ? { seedLocationId: state.locationId }
            : flow === "got-cuttings"
              ? { cuttingLocationId: state.locationId }
              : { plantLocationId: state.locationId }
          : {}),
      });
      if (another) {
        setSavedNotice(result);
        if (refsState.status === "ready") {
          const [identities, suppliers, orderPage] = await Promise.all([
            result.identity_created
              ? listBotanicalIdentities(capability).catch(
                  () => refsState.data.identities,
                )
              : Promise.resolve(refsState.data.identities),
            result.supplier_created
              ? listSuppliers(capability).catch(() => refsState.data.suppliers)
              : Promise.resolve(refsState.data.suppliers),
            result.order_created
              ? listOrders("", "", 0, capability, undefined, 100)
                  .then((p) => p.items)
                  .catch(() => refsState.data.orders)
              : Promise.resolve(refsState.data.orders),
          ]);
          setRefsState({
            status: "ready",
            data: {
              ...refsState.data,
              identities,
              suppliers,
              orders: orderPage,
            },
          });
        }
        dispatch({
          type: "SAVE_AND_ANOTHER",
          result,
          resolvedSpeciesDisplay: result.identity_display_label,
        });
        window.setTimeout(() => {
          speciesWrapRef.current?.querySelector("input")?.focus();
        }, 0);
      } else {
        onNavigate(entryRecordHref(result));
      }
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      showErrors(formErrorsFrom(failure, acquireErrorSpec));
    } finally {
      setSaving(false);
    }
  }

  function handleFormSubmit(
    event: SyntheticEvent<HTMLFormElement, SubmitEvent>,
  ) {
    event.preventDefault();
    if (currentStep !== "review") {
      goNext(event.currentTarget);
      return;
    }
    const another =
      (event.nativeEvent.submitter as HTMLButtonElement | null)?.value ===
      "another";
    void save(another);
  }

  if (refsState.status === "loading") {
    return <LoadingState>{t("loading.references")}</LoadingState>;
  }
  if (refsState.status === "error") {
    return (
      <ErrorState
        onRetry={() => {
          setRefsState({ status: "loading" });
          setAttempt((n) => n + 1);
        }}
      >
        {t("error.references")}
      </ErrorState>
    );
  }

  const refs = refsState.data;
  const locationScope = locationScopeForAcquireFlow(flow);
  const scopedLocations = locationsForScope(refs.locations, locationScope);
  const orderAllowed =
    flow !== "got-plant" &&
    (state.origin === "purchased" ||
      (flow === "got-seeds" && state.origin === "purchased_fruit"));
  const filteredOrders =
    state.supplierMode === "existing" && state.supplierId
      ? refs.orders.filter(
          (o) => !o.supplier_id || o.supplier_id === state.supplierId,
        )
      : state.supplierMode === "new"
        ? refs.orders.filter((o) => !o.supplier_id)
        : refs.orders;

  return (
    <div className="record-acquire">
      <div className="record-acquire__main">
        {savedNotice && (
          <p className="notice notice--success" role="status">
            {t.rich("review.savedBanner", {
              kind: savedNotice.record_kind,
              species: savedNotice.identity_display_label,
              a: (chunks) => (
                <a href={entryRecordHref(savedNotice)}>{chunks}</a>
              ),
            })}
          </p>
        )}

        <FormLayout
          className="card record-step-form"
          errors={stepErrors}
          pending={saving}
          onSubmit={handleFormSubmit}
          header={
            <FormSteps
              steps={ACQUIRE_STEPS.map((step) => stepLabels[step])}
              current={state.stepIndex}
            />
          }
          cancel={
            state.stepIndex > 0 && (
              <button
                type="button"
                className="button--secondary"
                disabled={saving}
                onClick={goBack}
              >
                {t("steps.back")}
              </button>
            )
          }
          submit={
            currentStep !== "review" ? (
              <button
                className="button--primary"
                type="submit"
                disabled={saving}
              >
                {t("steps.next")}
              </button>
            ) : (
              <>
                <button
                  className="button--primary"
                  type="submit"
                  value="open"
                  disabled={saving || !token}
                >
                  {saving ? t("steps.saving") : t("steps.saveAndOpen")}
                </button>
                <button
                  type="submit"
                  value="another"
                  className="button--secondary"
                  disabled={saving || !token}
                >
                  {t("steps.saveAndAnother")}
                </button>
              </>
            )
          }
        >
          {currentStep === "species" && (
            <div className="record-step-fields">
              <div className="record-species-header">
                <h2>{t("species.label")}</h2>
                <details className="record-species-whats-this">
                  <summary>{t("species.whatsThis")}</summary>
                  <p className="field-help">{t("species.whatsThisBody")}</p>
                </details>
              </div>
              <div ref={speciesWrapRef}>
                <QuickAddNameField
                  identities={refs.identities}
                  capability={capability}
                  value={state.speciesName}
                  choice={state.speciesChoice}
                  disabled={saving}
                  label={t("steps.species")}
                  fieldName="identity.new.scientific_name"
                  onChange={(speciesName, speciesChoice) => {
                    dispatch({
                      type: "PATCH",
                      patch: {
                        speciesName,
                        speciesChoice,
                        ...(speciesChoice.kind === "existing"
                          ? {
                              cultivar: "",
                              cultivarGroup: "",
                              tradeName: "",
                              authorship: "",
                              commonNames: [],
                            }
                          : {}),
                      },
                    });
                  }}
                />
              </div>
              {state.speciesChoice.kind !== "existing" && (
                <details className="record-more-details">
                  <summary>{t("species.moreNames")}</summary>
                  <div className="record-more-details__body">
                    <Field
                      name="identity.new.cultivar_name"
                      id={`${id}-cultivar`}
                      label={tNames("botanicalIdentityScreen.cultivar")}
                    >
                      {(control) => (
                        <input
                          {...control}
                          value={state.cultivar}
                          disabled={saving}
                          onChange={(event) => {
                            dispatch({
                              type: "PATCH",
                              patch: { cultivar: event.currentTarget.value },
                            });
                          }}
                        />
                      )}
                    </Field>
                    <Field
                      name="identity.new.authorship"
                      id={`${id}-author`}
                      label={tNames("names.authorship")}
                    >
                      {(control) => (
                        <input
                          {...control}
                          value={state.authorship}
                          disabled={saving}
                          onChange={(event) => {
                            dispatch({
                              type: "PATCH",
                              patch: { authorship: event.currentTarget.value },
                            });
                          }}
                        />
                      )}
                    </Field>
                    <CommonNamesField
                      fieldName="identity.new.common_names"
                      idPrefix={`${id}-cn`}
                      value={state.commonNames}
                      onChange={(commonNames) => {
                        dispatch({ type: "PATCH", patch: { commonNames } });
                      }}
                      disabled={saving}
                    />
                  </div>
                </details>
              )}
            </div>
          )}

          {currentStep === "source" && (
            <div className="record-step-fields">
              <h2>{t("steps.source")}</h2>
              <Field
                name="material.source_kind"
                id={`${id}-origin`}
                label={t("source.originLabel")}
                help={
                  flow === "got-plant"
                    ? t.rich("source.wildPlantHint", {
                        a: (chunks) => <a href="#/field-capture">{chunks}</a>,
                      })
                    : undefined
                }
              >
                {(control) => (
                  <select
                    {...control}
                    value={state.origin}
                    disabled={saving}
                    onChange={(event) => {
                      dispatch({
                        type: "PATCH",
                        patch: {
                          origin: event.currentTarget.value as OriginValue,
                        },
                      });
                    }}
                  >
                    <option value="unknown">{t("source.originUnknown")}</option>
                    <option value="purchased">
                      {t("source.originPurchased")}
                    </option>
                    {flow === "got-seeds" && (
                      <option value="purchased_fruit">
                        {t("source.originPurchasedFruit")}
                      </option>
                    )}
                    <option value="gift_exchange">
                      {t("source.originGift")}
                    </option>
                    {flow !== "got-plant" && (
                      <option value="wild_collected">
                        {t("source.originWild")}
                      </option>
                    )}
                    <option value="other">{t("source.originOther")}</option>
                  </select>
                )}
              </Field>
              {state.origin === "other" && (
                <Field
                  name="material.source_detail"
                  id={`${id}-origin-detail`}
                  label={t("source.originDetail")}
                >
                  {(control) => (
                    <input
                      {...control}
                      value={state.originDetail}
                      disabled={saving}
                      onChange={(event) => {
                        dispatch({
                          type: "PATCH",
                          patch: { originDetail: event.currentTarget.value },
                        });
                      }}
                    />
                  )}
                </Field>
              )}

              <FieldGroup
                name="supplier"
                label={t("source.supplierMode")}
                className="record-fieldset"
              >
                <div className="record-radio-row">
                  {(["none", "existing", "new"] as const).map((mode) => (
                    <label key={mode} className="checkbox-label">
                      <input
                        type="radio"
                        name={`${id}-sup-mode`}
                        checked={state.supplierMode === mode}
                        disabled={saving}
                        onChange={() => {
                          dispatch({
                            type: "PATCH",
                            patch: {
                              supplierMode: mode,
                              ...(mode !== "none" && state.origin === "unknown"
                                ? { origin: "purchased" }
                                : {}),
                            },
                          });
                        }}
                      />
                      {mode === "none"
                        ? t("source.supplierNone")
                        : mode === "existing"
                          ? t("source.supplierExisting")
                          : t("source.supplierNew")}
                    </label>
                  ))}
                </div>
                {state.supplierMode === "existing" && (
                  <ReferencePicker
                    fieldName="supplier.existing_id"
                    label={t("source.supplierExisting")}
                    placeholder={t("source.supplierNone")}
                    disabled={saving}
                    choices={refs.suppliers.map((s) => ({
                      id: s.id,
                      label: s.name,
                      retired: Boolean(s.retired_at),
                    }))}
                    value={state.supplierId}
                    onChange={(supplierId) => {
                      dispatch({
                        type: "PATCH",
                        patch: {
                          supplierId,
                          ...(supplierId && state.origin === "unknown"
                            ? { origin: "purchased" }
                            : {}),
                        },
                      });
                    }}
                  />
                )}
                {state.supplierMode === "new" && (
                  <div className="record-inline-subform">
                    <Field
                      name="supplier.new.name"
                      id={`${id}-new-sup-name`}
                      label={t("source.supplierName")}
                      required
                    >
                      {(control) => (
                        <input
                          {...control}
                          value={state.newSupplierName}
                          disabled={saving}
                          onChange={(event) => {
                            dispatch({
                              type: "PATCH",
                              patch: {
                                newSupplierName: event.currentTarget.value,
                              },
                            });
                          }}
                        />
                      )}
                    </Field>
                    <Field
                      name="supplier.new.kind"
                      id={`${id}-new-sup-kind`}
                      label={t("source.supplierKind")}
                    >
                      {(control) => (
                        <select
                          {...control}
                          value={state.newSupplierKind}
                          disabled={saving}
                          onChange={(event) => {
                            dispatch({
                              type: "PATCH",
                              patch: {
                                newSupplierKind: event.currentTarget
                                  .value as SupplierKind,
                              },
                            });
                          }}
                        >
                          <option value="seller">
                            {t("source.supplierKindSeller")}
                          </option>
                          <option value="nursery">
                            {t("source.supplierKindNursery")}
                          </option>
                          <option value="supermarket">
                            {t("source.supplierKindSupermarket")}
                          </option>
                          <option value="person">
                            {t("source.supplierKindPerson")}
                          </option>
                          <option value="exchange">
                            {t("source.supplierKindExchange")}
                          </option>
                          <option value="other">
                            {t("source.supplierKindOther")}
                          </option>
                        </select>
                      )}
                    </Field>
                  </div>
                )}
              </FieldGroup>

              {orderAllowed && (
                <FieldGroup
                  name="order"
                  label={t("source.orderMode")}
                  className="record-fieldset"
                >
                  <div className="record-radio-row">
                    {(["none", "existing", "new"] as const).map((mode) => (
                      <label key={mode} className="checkbox-label">
                        <input
                          type="radio"
                          name={`${id}-ord-mode`}
                          checked={state.orderMode === mode}
                          disabled={saving}
                          onChange={() => {
                            dispatch({
                              type: "PATCH",
                              patch: { orderMode: mode },
                            });
                          }}
                        />
                        {mode === "none"
                          ? t("source.orderNone")
                          : mode === "existing"
                            ? t("source.orderExisting")
                            : t("source.orderNew")}
                      </label>
                    ))}
                  </div>
                  {state.orderMode === "existing" && (
                    <ReferencePicker
                      fieldName="order.existing_id"
                      label={t("source.orderExisting")}
                      placeholder={t("source.orderNone")}
                      disabled={saving}
                      choices={filteredOrders.map((o) => ({
                        id: o.id,
                        label:
                          o.order_reference ??
                          (o.supplier?.name
                            ? `${o.supplier.name} (${o.id.slice(0, 6)})`
                            : o.id.slice(0, 8)),
                      }))}
                      value={state.orderId}
                      onChange={(orderId) => {
                        dispatch({ type: "PATCH", patch: { orderId } });
                      }}
                    />
                  )}
                  {state.orderMode === "new" && (
                    <div className="record-inline-subform">
                      <Field
                        name="order.new.order_reference"
                        id={`${id}-new-ord-ref`}
                        label={t("source.orderReference")}
                      >
                        {(control) => (
                          <input
                            {...control}
                            value={state.newOrderReference}
                            disabled={saving}
                            onChange={(event) => {
                              dispatch({
                                type: "PATCH",
                                patch: {
                                  newOrderReference: event.currentTarget.value,
                                },
                              });
                            }}
                          />
                        )}
                      </Field>
                      <div className="record-inline-pair">
                        <Field
                          name="order.new.total_price"
                          id={`${id}-new-ord-price`}
                          label={t("source.orderPrice")}
                        >
                          {(control) => (
                            <input
                              {...control}
                              inputMode="decimal"
                              value={state.newOrderPrice}
                              disabled={saving}
                              onChange={(event) => {
                                dispatch({
                                  type: "PATCH",
                                  patch: {
                                    newOrderPrice: event.currentTarget.value,
                                  },
                                });
                              }}
                            />
                          )}
                        </Field>
                        <Field
                          name="order.new.currency"
                          id={`${id}-new-ord-curr`}
                          label={t("source.orderCurrency")}
                        >
                          {(control) => (
                            <input
                              {...control}
                              maxLength={3}
                              placeholder={defaultCurrency || "EUR"}
                              value={newOrderCurrencyOf(state, defaultCurrency)}
                              disabled={saving}
                              onChange={(event) => {
                                dispatch({
                                  type: "PATCH",
                                  patch: {
                                    newOrderCurrency: event.currentTarget.value,
                                  },
                                });
                              }}
                            />
                          )}
                        </Field>
                      </div>
                    </div>
                  )}
                </FieldGroup>
              )}

              <PartialDateField
                id={`${id}-date`}
                fieldName="material.date"
                label={t("source.dateLabel")}
                hidePrecisionLabel
                value={state.date}
                disabled={saving}
                onChange={(date) => {
                  dispatch({ type: "PATCH", patch: { date } });
                }}
              />
            </div>
          )}

          {currentStep === "details" && (
            <div className="record-step-fields">
              <h2>{t("steps.details")}</h2>

              {flow === "got-seeds" && (
                <FieldGroup
                  name="material.quantity"
                  label={t("details.seedQuantityMode")}
                  className="record-fieldset"
                >
                  <div className="record-radio-row">
                    {(["unknown", "seed_count", "weight"] as const).map(
                      (mode) => (
                        <label key={mode} className="checkbox-label">
                          <input
                            type="radio"
                            name={`${id}-seed-qty`}
                            checked={state.seedQuantityMode === mode}
                            disabled={saving}
                            onChange={() => {
                              dispatch({
                                type: "PATCH",
                                patch: { seedQuantityMode: mode },
                              });
                            }}
                          />
                          {mode === "unknown"
                            ? t("details.quantityUnknown")
                            : mode === "seed_count"
                              ? t("details.quantityCount")
                              : t("details.quantityWeight")}
                        </label>
                      ),
                    )}
                  </div>
                  {state.seedQuantityMode !== "unknown" && (
                    <div className="record-inline-pair">
                      <Field
                        name="material.quantity.value"
                        id={`${id}-seed-val`}
                        label={t("details.quantityValue")}
                      >
                        {(control) => (
                          <input
                            {...control}
                            inputMode="decimal"
                            value={state.seedQuantityValue}
                            disabled={saving}
                            onChange={(event) => {
                              dispatch({
                                type: "PATCH",
                                patch: {
                                  seedQuantityValue: event.currentTarget.value,
                                },
                              });
                            }}
                          />
                        )}
                      </Field>
                      {state.seedQuantityMode === "weight" && (
                        <Field
                          name="material.quantity.unit"
                          id={`${id}-seed-unit`}
                          label={t("details.quantityUnit")}
                        >
                          {(control) => (
                            <select
                              {...control}
                              value={state.seedWeightUnit}
                              disabled={saving}
                              onChange={(event) => {
                                dispatch({
                                  type: "PATCH",
                                  patch: {
                                    seedWeightUnit: event.currentTarget
                                      .value as "g" | "mg",
                                  },
                                });
                              }}
                            >
                              <option value="mg">mg</option>
                              <option value="g">g</option>
                            </select>
                          )}
                        </Field>
                      )}
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={state.seedQuantityApprox}
                          disabled={saving}
                          onChange={(event) => {
                            dispatch({
                              type: "PATCH",
                              patch: {
                                seedQuantityApprox: event.currentTarget.checked,
                              },
                            });
                          }}
                        />
                        {t("details.quantityApprox")}
                      </label>
                    </div>
                  )}
                </FieldGroup>
              )}

              {flow === "got-plant" && (
                <FieldGroup
                  name="material.kind"
                  label={t("details.plantKind")}
                  className="record-fieldset"
                >
                  <div className="record-radio-row">
                    <label className="checkbox-label">
                      <input
                        type="radio"
                        name={`${id}-plant-kind`}
                        checked={state.plantKind === "plant"}
                        disabled={saving}
                        onChange={() => {
                          dispatch({
                            type: "PATCH",
                            patch: { plantKind: "plant" },
                          });
                        }}
                      />
                      {t("details.onePlant")}
                    </label>
                    <label className="checkbox-label">
                      <input
                        type="radio"
                        name={`${id}-plant-kind`}
                        checked={state.plantKind === "plant_group"}
                        disabled={saving}
                        onChange={() => {
                          dispatch({
                            type: "PATCH",
                            patch: { plantKind: "plant_group" },
                          });
                        }}
                      />
                      {t("details.plantGroup")}
                    </label>
                  </div>
                  {state.plantKind === "plant_group" && (
                    <div className="record-inline-pair">
                      <Field
                        name="material.quantity.value"
                        id={`${id}-group-count`}
                        label={t("details.groupCount")}
                      >
                        {(control) => (
                          <input
                            {...control}
                            inputMode="numeric"
                            placeholder={t("details.groupCountPlaceholder")}
                            value={state.groupCount}
                            disabled={saving}
                            onChange={(event) => {
                              dispatch({
                                type: "PATCH",
                                patch: {
                                  groupCount: event.currentTarget.value,
                                },
                              });
                            }}
                          />
                        )}
                      </Field>
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={state.groupCountApprox}
                          disabled={saving}
                          onChange={(event) => {
                            dispatch({
                              type: "PATCH",
                              patch: {
                                groupCountApprox: event.currentTarget.checked,
                              },
                            });
                          }}
                        />
                        {t("details.quantityApprox")}
                      </label>
                    </div>
                  )}
                </FieldGroup>
              )}

              {flow === "got-cuttings" && (
                <>
                  <Field
                    name="material.material_type"
                    id={`${id}-cut-type`}
                    label={t("details.cuttingMaterialType")}
                  >
                    {(control) => (
                      <select
                        {...control}
                        value={state.cuttingMaterialType}
                        disabled={saving}
                        onChange={(event) => {
                          dispatch({
                            type: "PATCH",
                            patch: {
                              cuttingMaterialType: event.currentTarget
                                .value as CuttingMaterialType,
                            },
                          });
                        }}
                      >
                        {(
                          Object.entries(materialLabels) as [
                            CuttingMaterialType,
                            string,
                          ][]
                        ).map(([val, label]) => (
                          <option key={val} value={val}>
                            {label}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <div className="record-inline-pair">
                    <Field
                      name="material.quantity.value"
                      id={`${id}-cut-count`}
                      label={t("details.cuttingCount")}
                    >
                      {(control) => (
                        <input
                          {...control}
                          inputMode="numeric"
                          placeholder={t("details.quantityUnknown")}
                          value={state.cuttingCount}
                          disabled={saving}
                          onChange={(event) => {
                            dispatch({
                              type: "PATCH",
                              patch: {
                                cuttingCount: event.currentTarget.value,
                              },
                            });
                          }}
                        />
                      )}
                    </Field>
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={state.cuttingCountApprox}
                        disabled={saving}
                        onChange={(event) => {
                          dispatch({
                            type: "PATCH",
                            patch: {
                              cuttingCountApprox: event.currentTarget.checked,
                            },
                          });
                        }}
                      />
                      {t("details.quantityApprox")}
                    </label>
                  </div>
                </>
              )}

              <ReferencePicker
                fieldName="material.location_id"
                label={t("details.location")}
                placeholder={t("details.locationPlaceholder")}
                disabled={saving}
                choices={scopedLocations.map((loc) => ({
                  id: loc.id,
                  label: loc.display_path,
                  retired: Boolean(loc.retired_at),
                }))}
                value={state.locationId}
                onChange={(locationId) => {
                  dispatch({ type: "PATCH", patch: { locationId } });
                }}
              />

              <Field
                name="material.label"
                id={`${id}-label`}
                label={t("details.label")}
              >
                {(control) => (
                  <input
                    {...control}
                    value={state.label}
                    disabled={saving}
                    onChange={(event) => {
                      dispatch({
                        type: "PATCH",
                        patch: { label: event.currentTarget.value },
                      });
                    }}
                  />
                )}
              </Field>

              <details className="record-more-details">
                <summary>{t("details.moreDetails")}</summary>
                <div className="record-more-details__body">
                  <Field
                    name="acquisition.new.accession_number"
                    id={`${id}-accession`}
                    label={t("details.accessionNumber")}
                  >
                    {(control) => (
                      <input
                        {...control}
                        value={state.accessionNumber}
                        disabled={saving}
                        onChange={(event) => {
                          dispatch({
                            type: "PATCH",
                            patch: {
                              accessionNumber: event.currentTarget.value,
                            },
                          });
                        }}
                      />
                    )}
                  </Field>
                  <Field
                    name="acquisition.new.provenance_type"
                    id={`${id}-prov`}
                    label={t("details.provenanceType")}
                  >
                    {(control) => (
                      <select
                        {...control}
                        value={state.provenanceType}
                        disabled={saving}
                        onChange={(event) => {
                          dispatch({
                            type: "PATCH",
                            patch: {
                              provenanceType: event.currentTarget
                                .value as ProvenanceType,
                            },
                          });
                        }}
                      >
                        <option value="U">
                          {t("details.provenanceUnknown")}
                        </option>
                        <option value="G">
                          {t("details.provenanceGarden")}
                        </option>
                        <option value="W">{t("details.provenanceWild")}</option>
                        <option value="Z">
                          {t("details.provenanceWildDerived")}
                        </option>
                      </select>
                    )}
                  </Field>
                  <Field
                    name="acquisition.new.collector"
                    id={`${id}-collector`}
                    label={t("details.collector")}
                  >
                    {(control) => (
                      <input
                        {...control}
                        value={state.collector}
                        disabled={saving}
                        onChange={(event) => {
                          dispatch({
                            type: "PATCH",
                            patch: { collector: event.currentTarget.value },
                          });
                        }}
                      />
                    )}
                  </Field>
                  <Field
                    name="acquisition.new.collector_number"
                    id={`${id}-collector-number`}
                    label={t("details.collectorNumber")}
                  >
                    {(control) => (
                      <input
                        {...control}
                        value={state.collectorNumber}
                        disabled={saving}
                        onChange={(event) => {
                          dispatch({
                            type: "PATCH",
                            patch: {
                              collectorNumber: event.currentTarget.value,
                            },
                          });
                        }}
                      />
                    )}
                  </Field>
                  <Field
                    name="acquisition.new.permit_reference"
                    id={`${id}-permit`}
                    label={t("details.permitReference")}
                  >
                    {(control) => (
                      <input
                        {...control}
                        value={state.permitReference}
                        disabled={saving}
                        onChange={(event) => {
                          dispatch({
                            type: "PATCH",
                            patch: {
                              permitReference: event.currentTarget.value,
                            },
                          });
                        }}
                      />
                    )}
                  </Field>
                  <Field
                    name="material.notes"
                    id={`${id}-notes`}
                    label={t("details.notes")}
                  >
                    {(control) => (
                      <textarea
                        {...control}
                        rows={2}
                        value={state.notes}
                        disabled={saving}
                        onChange={(event) => {
                          dispatch({
                            type: "PATCH",
                            patch: { notes: event.currentTarget.value },
                          });
                        }}
                      />
                    )}
                  </Field>
                </div>
              </details>
            </div>
          )}

          {currentStep === "review" && (
            <div className="record-step-fields">
              <h2>{t("steps.review")}</h2>
              <p className="field-help">{t("review.hint")}</p>
              <ul className="record-summary-list">
                {summaryItems.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          <details className="record-summary-phone">
            <summary>
              {t("summary.toggle", {
                preview:
                  summaryItems.length > 0
                    ? summaryItems.join(", ")
                    : t("summary.empty"),
              })}
            </summary>
            <ul className="record-summary-list">
              {summaryItems.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
        </FormLayout>
      </div>

      <aside
        className="card record-summary-aside"
        aria-label={t("summary.heading")}
      >
        <h3>{t("summary.heading")}</h3>
        {summaryItems.length === 0 ? (
          <p className="field-help">{t("summary.empty")}</p>
        ) : (
          <ul className="record-summary-list">
            {summaryItems.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
