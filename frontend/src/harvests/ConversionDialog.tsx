import { useEffect, useId, useRef, useState, type SyntheticEvent } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { EditWorkspace } from "../components/EditWorkspace";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import { Field } from "../components/form/Field";
import { FormLayout, FormSection } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import {
  listBotanicalIdentities,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { botanicalIdentityChoice } from "../botanical-identities/names";
import {
  listLocations,
  locationsForScope,
  type LocationResponse,
} from "../locations/api";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import { formatPartialDate } from "../events/eventData";
import { getHarvest, type Harvest } from "./api";
import { QuantityFields } from "./InventoryDialog";
import {
  inventoryErrorSpec,
  remainingLabel,
  type Inventory,
  type Quantity,
} from "./inventoryApi";
import {
  crossName,
  crossStatusLabels,
  listCrosses,
  type Cross,
} from "../crosses/api";
import {
  convertSeeds,
  type Conversion,
  type ConversionCreate,
} from "./conversionApi";
import { getT } from "../i18n";
import { harvestsCatalog } from "../i18n/catalogs/harvests";
const t = getT(harvestsCatalog);

export function ConversionDialog({
  inventory,
  harvest: initialHarvest,
  onClose,
  onSaved,
}: {
  inventory: Inventory;
  harvest?: Harvest;
  onClose: () => void;
  onSaved: (conversion: Conversion) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const id = useId();
  const [harvest, setHarvest] = useState(initialHarvest);
  const [choices, setChoices] = useState<{
    identities: BotanicalIdentityResponse[];
    locations: LocationResponse[];
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingError, setLoadingError] = useState(false);
  const [identity, setIdentity] = useState(
    inventory.source.botanical_identity.id,
  );
  const [location, setLocation] = useState(inventory.location?.id ?? "");
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [mode, setMode] = useState<ConversionCreate["mode"]>("partial");
  const [quantity, setQuantity] = useState<Quantity | null>(
    inventory.quantity ? { ...inventory.quantity, value: "" } : null,
  );
  const [remainder, setRemainder] = useState<Quantity | null>(
    inventory.quantity?.is_approximate
      ? { ...inventory.quantity, value: "" }
      : null,
  );
  const [viability, setViability] =
    useState<ConversionCreate["expected_viability_until"]>(null);
  const [pending, setPending] = useState(false);
  const [crosses, setCrosses] = useState<Cross[]>([]);
  const [crossId, setCrossId] = useState("");
  const [errors, setErrors] = useState<FormError[]>([]);
  const draft = JSON.stringify({
    identity,
    location,
    label,
    notes,
    mode,
    quantity,
    remainder,
    viability,
  });
  const baseline = useRef(draft);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("conversionDialog.discardUnsavedSeedLotConversion"),
  });
  function dismiss() {
    if (pending) return;
    unsavedGuard.confirm(draft !== baseline.current, onClose);
  }
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void Promise.all([
      listBotanicalIdentities(capability, controller.signal),
      listLocations(capability, controller.signal),
      initialHarvest
        ? Promise.resolve(initialHarvest)
        : getHarvest(inventory.harvest_id, capability, controller.signal),
    ])
      .then(([identities, locations, currentHarvest]) => {
        if (controller.signal.aborted) return;
        setChoices({
          identities,
          locations: locationsForScope(locations, "seed_lots"),
        });
        setHarvest(currentHarvest);
        setLoadingError(false);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setLoadingError(true);
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    inventory.harvest_id,
    initialHarvest,
    attempt,
    sessionExpired,
  ]);
  // CROSS-001: a seed lot harvested from a pollinated seed parent can name its cross.
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    listCrosses(
      {
        parentKind: inventory.source.type,
        parentId: inventory.source.id,
        seedOnly: true,
        statuses: ["pollinated", "set", "harvested"],
      },
      capability,
      controller.signal,
    )
      .then((list) => {
        if (!controller.signal.aborted) setCrosses(list.items);
      })
      .catch(() => {
        // Optional link; the conversion still works without it.
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, inventory.source.id, inventory.source.type]);
  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const found = collectErrors(
      event.currentTarget,
      quantity?.unit === "kg"
        ? [
            {
              field: "quantity.unit",
              message: t("conversionDialog.recordACurrentMeasurementIn"),
            },
          ]
        : [],
    );
    setErrors(found);
    if (found.length) return;
    setPending(true);
    try {
      const target: ConversionCreate["quantity"] = quantity
        ? {
            ...quantity,
            kind: quantity.kind === "item_count" ? "seed_count" : "weight",
            unit: quantity.unit as "mg" | "g" | null,
          }
        : null;
      const result = await convertSeeds(
        inventory.id,
        {
          mode,
          botanical_identity_id: identity,
          location_id: location || null,
          label: label.trim() || null,
          notes: notes.trim() || null,
          quantity: target,
          resulting_quantity: mode === "partial" ? remainder : null,
          expected_viability_until: viability,
          cross_id: crossId || null,
        },
        activeCsrfToken(auth.state),
        capability,
      );
      onSaved(result);
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else setErrors(formErrorsFrom(failure, inventoryErrorSpec));
    } finally {
      setPending(false);
    }
  }
  const exact = Boolean(
    inventory.quantity && !inventory.quantity.is_approximate,
  );
  return (
    <>
      <EditWorkspace
        title={t("conversionDialog.createSeedLotFromStored")}
        onClose={dismiss}
      >
        <FormLayout
          className="collection-form inventory-form harvest-conversion-form"
          errors={errors}
          pending={pending}
          onSubmit={(event) => void submit(event)}
          header={<h3>{t("conversionDialog.createSeedLotFromStored")}</h3>}
          submit={
            <button
              type="submit"
              disabled={pending || !choices || !harvest || !identity}
            >
              {pending
                ? t("conversionDialog.creating")
                : t("conversionDialog.createSeedLot")}
            </button>
          }
          cancel={
            <button
              type="button"
              className="button--secondary"
              disabled={pending}
              onClick={dismiss}
            >
              {t("conversionDialog.cancel")}
            </button>
          }
        >
          [
          <FormSection
            id="source"
            title={t("conversionDialog.sourceStoredMaterial")}
          >
            {" "}
            <section aria-label={t("conversionDialog.sourceSeedMaterial")}>
              <dl className="conversion-source-facts">
                <div>
                  <dt>{t("conversionDialog.harvest")}</dt>
                  <dd>{inventory.harvest_title}</dd>
                </div>
                <div>
                  <dt>{t("conversionDialog.producer")}</dt>
                  <dd>
                    {inventory.source.type === "plant_group"
                      ? t("conversionDialog.plantGroup")
                      : t("conversionDialog.plant")}{" "}
                    · {inventory.source.display_name}
                  </dd>
                </div>
                <div>
                  <dt>{t("conversionDialog.botanicalIdentity")}</dt>
                  <dd>{inventory.source.botanical_identity.display_label}</dd>
                </div>
                <div>
                  <dt>{t("conversionDialog.remainingNow")}</dt>
                  <dd>{remainingLabel(inventory)}</dd>
                </div>
                <div>
                  <dt>{t("conversionDialog.storage")}</dt>
                  <dd>
                    {inventory.location?.display_path ??
                      t("conversionDialog.notRecorded")}
                  </dd>
                </div>
                <div>
                  <dt>{t("conversionDialog.harvestDate")}</dt>
                  <dd>
                    {harvest
                      ? formatPartialDate(harvest.occurred_on)
                      : t("conversionDialog.loading")}
                  </dd>
                </div>
              </dl>
            </section>
            <Field
              name="mode"
              id={`${id}-mode`}
              label={t("conversionDialog.materialLeavingStock")}
            >
              {(control) => (
                <select
                  {...control}
                  value={mode}
                  disabled={pending}
                  onChange={(e) => {
                    const next = e.currentTarget
                      .value as ConversionCreate["mode"];
                    setMode(next);
                    if (next === "use_all" && exact)
                      setQuantity(inventory.quantity);
                    else if (mode === "use_all" && exact)
                      setQuantity(
                        inventory.quantity
                          ? { ...inventory.quantity, value: "" }
                          : null,
                      );
                  }}
                >
                  <option value="partial">
                    {t("conversionDialog.partialAmount")}
                  </option>
                  <option value="use_all">
                    {t("conversionDialog.useAllRemaining")}
                  </option>
                </select>
              )}
            </Field>
          </FormSection>
          <FormSection
            id="target"
            title={t("conversionDialog.resultingSeedLot")}
          >
            {choices ? (
              <>
                <ReferencePicker
                  fieldName="botanical_identity_id"
                  label={t("conversionDialog.botanicalIdentity")}
                  choices={choices.identities.map((i) =>
                    botanicalIdentityChoice(i),
                  )}
                  value={identity}
                  onChange={setIdentity}
                  disabled={pending}
                  required
                />
                <ReferencePicker
                  fieldName="location_id"
                  label={t("conversionDialog.seedLotLocation")}
                  choices={choices.locations.map((l) => ({
                    id: l.id,
                    label: l.display_path,
                    retired: Boolean(l.retired_at),
                  }))}
                  value={location}
                  onChange={setLocation}
                  disabled={pending}
                  help={t("conversionDialog.remainingMaterialStaysInIts")}
                />
                {location && (
                  <button
                    type="button"
                    className="button--secondary"
                    disabled={pending}
                    onClick={() => {
                      setLocation("");
                    }}
                  >
                    {t("conversionDialog.clearSeedLotLocation")}
                  </button>
                )}
              </>
            ) : loadingError ? (
              <p role="alert">
                {t("conversionDialog.couldNotLoadCreationChoices")}{" "}
                <button
                  type="button"
                  onClick={() => {
                    setAttempt((v) => v + 1);
                  }}
                >
                  {t("conversionDialog.retryChoices")}
                </button>
              </p>
            ) : (
              <p role="status">
                {t("conversionDialog.loadingCreationChoices")}
              </p>
            )}
            {crosses.length > 0 && (
              <Field
                name="cross_id"
                label={t("conversionDialog.fromACross")}
                help={t("conversionDialog.linksTheSeedLotTo")}
              >
                {(control) => (
                  <select
                    {...control}
                    value={crossId}
                    disabled={pending}

                    onChange={(e) => {
                      setCrossId(e.currentTarget.value);
                    }}
                  >
                    <option value="">
                      {t("conversionDialog.noRecordedCross")}
                    </option>
                    {crosses.map((cross) => (
                      <option key={cross.id} value={cross.id}>
                        {crossName(cross)} ·{" "}
                        {formatPartialDate(cross.occurred_on)} ·{" "}
                        {crossStatusLabels[cross.status]}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            <Field
              name="label"
              id={`${id}-label`}
              label={t("conversionDialog.seedLotLabel")}
            >
              {(control) => (
                <input
                  {...control}
                  value={label}
                  maxLength={255}
                  disabled={pending}
                  onChange={(e) => {
                    setLabel(e.currentTarget.value);
                  }}
                />
              )}
            </Field>
            <PartialDateField
              id={`${id}-viability`}
              fieldName="expected_viability_until"
              label={t("conversionDialog.expectedViabilityUntil")}
              hidePrecisionLabel
              showHelp={false}
              value={viability ?? null}
              onChange={setViability}
              disabled={pending}
            />
            <Field
              name="notes"
              id={`${id}-notes`}
              label={t("conversionDialog.seedLotNotes")}
            >
              {(control) => (
                <textarea
                  {...control}
                  value={notes}
                  maxLength={20000}
                  disabled={pending}
                  onChange={(e) => {
                    setNotes(e.currentTarget.value);
                  }}
                />
              )}
            </Field>
          </FormSection>
          <FormSection
            id="quantity"
            title={t("conversionDialog.conversionQuantities")}
          >
            {" "}
            <QuantityFields
              name="quantity"
              hidePrecisionLabel
              label={t("conversionDialog.seedLotQuantity")}
              value={quantity}
              onChange={setQuantity}
              disabled={pending || (mode === "use_all" && exact)}
              weightUnits={["mg", "g"]}
            />
            {mode === "partial" && inventory.quantity?.is_approximate && (
              <QuantityFields
                name="resulting_quantity"
                label={t("conversionDialog.confirmedRemainingNow")}
                value={remainder}
                onChange={setRemainder}
                disabled={pending}
                approximateOnly
              />
            )}
            <p role="status" className="field-help">
              {inventory.quantity?.unit === "kg" &&
                t("conversionDialog.correctTheCurrentStockMeasurement")}
              {mode === "use_all"
                ? t("conversionDialog.allRemainingSourceMaterialWill")
                : !inventory.quantity
                  ? t("conversionDialog.theSourceRemainderStaysUnknown")
                  : inventory.quantity.is_approximate
                    ? t("conversionDialog.confirmTheApproximateSourceRemainder")
                    : t("conversionDialog.theExactTargetAmountWill")}{" "}
              {t("conversionDialog.oneNewCollectionProducedSeed")}
            </p>
          </FormSection>
        </FormLayout>
      </EditWorkspace>
      {unsavedGuard.dialog}
    </>
  );
}
