import { useEffect, useId, useRef, useState, type SyntheticEvent } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { EditWorkspace } from "../components/EditWorkspace";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import { FormSections } from "../components/FormSections";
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
  inventoryError,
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
  const alert = useRef<HTMLParagraphElement>(null);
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
  const [error, setError] = useState<string | null>(null);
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
    setPending(true);
    setError(null);
    try {
      if (quantity?.unit === "kg")
        throw new Error(t("conversionDialog.recordACurrentMeasurementIn"));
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
      else {
        setError(
          failure instanceof Error && !(failure instanceof ApiError)
            ? failure.message
            : inventoryError(failure),
        );
        requestAnimationFrame(() => alert.current?.focus());
      }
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
        <form
          className="collection-form inventory-form harvest-conversion-form"
          onSubmit={(e) => {
            void submit(e);
          }}
        >
          <h3>{t("conversionDialog.createSeedLotFromStored")}</h3>
          <FormSections
            mode="page"
            panels={[
              {
                id: "source",
                label: t("conversionDialog.sourceStoredMaterial"),
                content: (
                  <>
                    {" "}
                    <section
                      aria-label={t("conversionDialog.sourceSeedMaterial")}
                    >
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
                          <dd>
                            {inventory.source.botanical_identity.display_label}
                          </dd>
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
                    <div className="field">
                      <label htmlFor={`${id}-mode`}>
                        {t("conversionDialog.materialLeavingStock")}
                      </label>
                      <select
                        id={`${id}-mode`}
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
                    </div>
                  </>
                ),
              },
              {
                id: "target",
                label: t("conversionDialog.resultingSeedLot"),
                content: (
                  <>
                    {choices ? (
                      <>
                        <ReferencePicker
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
                          label={t("conversionDialog.seedLotLocation")}
                          choices={choices.locations.map((l) => ({
                            id: l.id,
                            label: l.display_path,
                            retired: Boolean(l.retired_at),
                          }))}
                          value={location}
                          onChange={setLocation}
                          disabled={pending}
                          help={t(
                            "conversionDialog.remainingMaterialStaysInIts",
                          )}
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
                      <div className="field">
                        <label htmlFor={`${id}-cross`}>
                          {t("conversionDialog.fromACross")}
                        </label>
                        <select
                          id={`${id}-cross`}
                          value={crossId}
                          disabled={pending}
                          aria-describedby={`${id}-cross-help`}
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
                        <p id={`${id}-cross-help`} className="field-help">
                          {t("conversionDialog.linksTheSeedLotTo")}
                        </p>
                      </div>
                    )}
                    <div className="field">
                      <label htmlFor={`${id}-label`}>
                        {t("conversionDialog.seedLotLabel")}
                      </label>
                      <input
                        id={`${id}-label`}
                        value={label}
                        maxLength={255}
                        disabled={pending}
                        onChange={(e) => {
                          setLabel(e.currentTarget.value);
                        }}
                      />
                    </div>
                    <PartialDateField
                      id={`${id}-viability`}
                      label={t("conversionDialog.expectedViabilityUntil")}
                      hidePrecisionLabel
                      showHelp={false}
                      value={viability ?? null}
                      onChange={setViability}
                      disabled={pending}
                    />
                    <div className="field">
                      <label htmlFor={`${id}-notes`}>
                        {t("conversionDialog.seedLotNotes")}
                      </label>
                      <textarea
                        id={`${id}-notes`}
                        value={notes}
                        maxLength={20000}
                        disabled={pending}
                        onChange={(e) => {
                          setNotes(e.currentTarget.value);
                        }}
                      />
                    </div>
                  </>
                ),
              },
              {
                id: "quantity",
                label: t("conversionDialog.conversionQuantities"),
                content: (
                  <>
                    {" "}
                    <QuantityFields
                      hidePrecisionLabel
                      label={t("conversionDialog.seedLotQuantity")}
                      value={quantity}
                      onChange={setQuantity}
                      disabled={pending || (mode === "use_all" && exact)}
                      weightUnits={["mg", "g"]}
                    />
                    {mode === "partial" &&
                      inventory.quantity?.is_approximate && (
                        <QuantityFields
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
                            ? t(
                                "conversionDialog.confirmTheApproximateSourceRemainder",
                              )
                            : t(
                                "conversionDialog.theExactTargetAmountWill",
                              )}{" "}
                      {t("conversionDialog.oneNewCollectionProducedSeed")}
                    </p>
                    {error && (
                      <p role="alert" ref={alert} tabIndex={-1}>
                        {error}
                      </p>
                    )}
                  </>
                ),
              },
            ]}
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
          />
        </form>
      </EditWorkspace>
      {unsavedGuard.dialog}
    </>
  );
}
