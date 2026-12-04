import { useEffect, useId, useRef, useState, type SyntheticEvent } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { EditWorkspace } from "../components/EditWorkspace";
import { FormSections } from "../components/FormSections";
import {
  listBotanicalIdentities,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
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
  function dismiss() {
    if (pending) return;
    if (
      draft !== baseline.current &&
      !window.confirm("Discard unsaved Seed lot conversion changes?")
    )
      return;
    onClose();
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
        throw new Error(
          "Record a current measurement in g or mg first; units are not converted.",
        );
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
    <EditWorkspace
      modal
      title="Create Seed lot from stored seeds"
      onClose={dismiss}
    >
      <form
        className="collection-form inventory-form harvest-conversion-form"
        onSubmit={(e) => {
          void submit(e);
        }}
      >
        <h3>Create Seed lot from stored seeds</h3>
        <FormSections
          mode="page"
          panels={[
            {
              id: "source",
              label: "Source stored material",
              content: (
                <>
                  {" "}
                  <section aria-label="Source seed material">
                    <dl className="conversion-source-facts">
                      <div>
                        <dt>Harvest</dt>
                        <dd>{inventory.harvest_title}</dd>
                      </div>
                      <div>
                        <dt>Producer</dt>
                        <dd>
                          {inventory.source.type === "plant_group"
                            ? "Plant group"
                            : "Plant"}{" "}
                          · {inventory.source.display_name}
                        </dd>
                      </div>
                      <div>
                        <dt>Botanical identity</dt>
                        <dd>
                          {inventory.source.botanical_identity.display_label}
                        </dd>
                      </div>
                      <div>
                        <dt>Remaining now</dt>
                        <dd>{remainingLabel(inventory)}</dd>
                      </div>
                      <div>
                        <dt>Storage</dt>
                        <dd>
                          {inventory.location?.display_path ?? "Not recorded"}
                        </dd>
                      </div>
                      <div>
                        <dt>Harvest date</dt>
                        <dd>
                          {harvest
                            ? formatPartialDate(harvest.occurred_on)
                            : "Loading…"}
                        </dd>
                      </div>
                    </dl>
                  </section>
                  <div className="field">
                    <label htmlFor={`${id}-mode`}>Material leaving stock</label>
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
                      <option value="partial">Partial amount</option>
                      <option value="use_all">Use all remaining</option>
                    </select>
                  </div>
                </>
              ),
            },
            {
              id: "target",
              label: "Resulting Seed lot",
              content: (
                <>
                  {choices ? (
                    <>
                      <ReferencePicker
                        label="Botanical identity"
                        choices={choices.identities.map((i) => ({
                          id: i.id,
                          label: i.display_label,
                        }))}
                        value={identity}
                        onChange={setIdentity}
                        disabled={pending}
                        required
                      />
                      <ReferencePicker
                        label="Seed lot Location"
                        choices={choices.locations.map((l) => ({
                          id: l.id,
                          label: l.display_path,
                          retired: Boolean(l.retired_at),
                        }))}
                        value={location}
                        onChange={setLocation}
                        disabled={pending}
                        help="Remaining material stays in its current Location."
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
                          Clear Seed lot Location
                        </button>
                      )}
                    </>
                  ) : loadingError ? (
                    <p role="alert">
                      Could not load creation choices.{" "}
                      <button
                        type="button"
                        onClick={() => {
                          setAttempt((v) => v + 1);
                        }}
                      >
                        Retry choices
                      </button>
                    </p>
                  ) : (
                    <p role="status">Loading creation choices…</p>
                  )}
                  {crosses.length > 0 && (
                    <div className="field">
                      <label htmlFor={`${id}-cross`}>From a cross?</label>
                      <select
                        id={`${id}-cross`}
                        value={crossId}
                        disabled={pending}
                        aria-describedby={`${id}-cross-help`}
                        onChange={(e) => {
                          setCrossId(e.currentTarget.value);
                        }}
                      >
                        <option value="">No recorded cross</option>
                        {crosses.map((cross) => (
                          <option key={cross.id} value={cross.id}>
                            {crossName(cross)} ·{" "}
                            {formatPartialDate(cross.occurred_on)} ·{" "}
                            {crossStatusLabels[cross.status]}
                          </option>
                        ))}
                      </select>
                      <p id={`${id}-cross-help`} className="field-help">
                        Links the seed lot to its pollen parent, so offspring
                        show both parents.
                      </p>
                    </div>
                  )}
                  <div className="field">
                    <label htmlFor={`${id}-label`}>Seed lot label</label>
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
                    label="Expected viability until"
                    hidePrecisionLabel
                    showHelp={false}
                    value={viability ?? null}
                    onChange={setViability}
                    disabled={pending}
                  />
                  <div className="field">
                    <label htmlFor={`${id}-notes`}>Seed lot notes</label>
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
              label: "Conversion quantities",
              content: (
                <>
                  {" "}
                  <QuantityFields
                    hidePrecisionLabel
                    label="Seed lot quantity"
                    value={quantity}
                    onChange={setQuantity}
                    disabled={pending || (mode === "use_all" && exact)}
                    weightUnits={["mg", "g"]}
                  />
                  {mode === "partial" && inventory.quantity?.is_approximate && (
                    <QuantityFields
                      label="Confirmed remaining now"
                      value={remainder}
                      onChange={setRemainder}
                      disabled={pending}
                      approximateOnly
                    />
                  )}
                  <p role="status" className="field-help">
                    {inventory.quantity?.unit === "kg" &&
                      "Correct the current stock measurement to g or mg before creating a Seed lot. Units are not converted. "}
                    {mode === "use_all"
                      ? "All remaining source material will be depleted."
                      : !inventory.quantity
                        ? "The source remainder stays unknown."
                        : inventory.quantity.is_approximate
                          ? "Confirm the approximate source remainder; it is not calculated."
                          : "The exact target amount will be subtracted from source stock."}{" "}
                    One new collection-produced Seed lot will retain this exact
                    producer. No Sowing or Event is created.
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
            <button disabled={pending || !choices || !harvest || !identity}>
              {pending ? "Creating…" : "Create Seed lot"}
            </button>
          }
          cancel={
            <button
              type="button"
              className="button--secondary"
              disabled={pending}
              onClick={dismiss}
            >
              Cancel
            </button>
          }
        />
      </form>
    </EditWorkspace>
  );
}
