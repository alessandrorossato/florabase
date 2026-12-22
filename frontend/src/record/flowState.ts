import {
  isWithin,
  type FormError,
  type FormErrorSpec,
} from "../components/form/formErrors";
import { getT } from "../i18n";
import { recordCatalog } from "../i18n/catalogs/record";
import type { components } from "../api/schema";
import {
  commonNamesToPayload,
  type CommonNameDraft,
} from "../botanical-identities/names";
import type { LocationUsageScope } from "../locations/api";
import type { NameChoice } from "../quick-add/NameField";
import { localDay } from "../schedule/calendar";
import type { PartialDate } from "../seed-lots/api";
import type { EntryAcquireRequest, EntryAcquireResponse } from "./api";
import type { AcquireFlowId } from "./choices";
import type { RecordSmartDefaults } from "./storage";

const t = getT(recordCatalog);
const WHOLE = /^[1-9][0-9]*$/;
const PRICE = /^[0-9]{1,24}(\.[0-9]{1,24})?$/;

export type AcquireStep = "species" | "source" | "details" | "review";

export function locationScopeForAcquireFlow(
  flow: AcquireFlowId,
): LocationUsageScope {
  if (flow === "got-seeds") return "seed_lots";
  if (flow === "got-cuttings") return "vegetative_lots";
  return "plants";
}

export const ACQUIRE_STEPS: readonly AcquireStep[] = [
  "species",
  "source",
  "details",
  "review",
];

export type SupplierKind = components["schemas"]["SupplierKind"];
export type CuttingMaterialType =
  components["schemas"]["EntryVegetativeLotMaterial"]["material_type"];
export type ProvenanceType =
  components["schemas"]["AcquisitionCreate"]["provenance_type"];

export type OriginValue =
  | "unknown"
  | "purchased"
  | "purchased_fruit"
  | "gift_exchange"
  | "wild_collected"
  | "other";

export interface AcquireFlowState {
  flow: AcquireFlowId;
  stepIndex: number;
  // Step 1: Species
  speciesName: string;
  speciesChoice: NameChoice;
  cultivar: string;
  cultivarGroup: string;
  tradeName: string;
  authorship: string;
  commonNames: CommonNameDraft[];
  // Step 2: Source / Supplier / Order / Date
  origin: OriginValue;
  originDetail: string;
  supplierMode: "none" | "existing" | "new";
  supplierId: string;
  newSupplierName: string;
  newSupplierKind: SupplierKind;
  newSupplierWebsite: string;
  newSupplierNotes: string;
  orderMode: "none" | "existing" | "new";
  orderId: string;
  newOrderReference: string;
  newOrderDate: PartialDate | null;
  newOrderPrice: string;
  /** null until someone types one: then the default currency follows the amount. */
  newOrderCurrency: string | null;
  date: PartialDate | null;
  // Step 3: Material details & placement
  label: string;
  locationId: string;
  // Seeds
  seedQuantityMode: "unknown" | "seed_count" | "weight";
  seedQuantityValue: string;
  seedWeightUnit: "g" | "mg";
  seedQuantityApprox: boolean;
  // Plants
  plantKind: "plant" | "plant_group";
  groupCount: string;
  groupCountApprox: boolean;
  // Cuttings
  cuttingMaterialType: CuttingMaterialType;
  cuttingCount: string;
  cuttingCountApprox: boolean;
  // More details (notes + optional acquisition)
  notes: string;
  accessionNumber: string;
  provenanceType: ProvenanceType;
  collector: string;
  collectorNumber: string;
  permitReference: string;
}

export function todayPartialDate(): PartialDate {
  const [year, month, day] = localDay().split("-").map(Number);
  return { precision: "day", year, month, day };
}

export function createInitialAcquireState(
  flow: AcquireFlowId,
  defaults: RecordSmartDefaults = {},
  validSupplierIds?: ReadonlySet<string>,
  validLocationIds?: ReadonlySet<string>,
): AcquireFlowState {
  const supplierId =
    defaults.supplierId &&
    (!validSupplierIds || validSupplierIds.has(defaults.supplierId))
      ? defaults.supplierId
      : "";
  const rawLocation =
    flow === "got-seeds"
      ? defaults.seedLocationId
      : flow === "got-cuttings"
        ? defaults.cuttingLocationId
        : defaults.plantLocationId;
  const locationId =
    rawLocation && (!validLocationIds || validLocationIds.has(rawLocation))
      ? rawLocation
      : "";
  const today = todayPartialDate();
  return {
    flow,
    stepIndex: 0,
    speciesName: "",
    speciesChoice: { kind: "text" },
    cultivar: "",
    cultivarGroup: "",
    tradeName: "",
    authorship: "",
    commonNames: [],
    origin: supplierId ? "purchased" : "unknown",
    originDetail: "",
    supplierMode: supplierId ? "existing" : "none",
    supplierId,
    newSupplierName: "",
    newSupplierKind: flow === "got-seeds" ? "seller" : "nursery",
    newSupplierWebsite: "",
    newSupplierNotes: "",
    orderMode: "none",
    orderId: "",
    newOrderReference: "",
    newOrderDate: today,
    newOrderPrice: "",
    newOrderCurrency: null,
    date: today,
    label: "",
    locationId,
    seedQuantityMode: "unknown",
    seedQuantityValue: "",
    seedWeightUnit: "g",
    seedQuantityApprox: false,
    plantKind: "plant",
    groupCount: "",
    groupCountApprox: false,
    cuttingMaterialType: "stem_cutting",
    cuttingCount: "",
    cuttingCountApprox: false,
    notes: "",
    accessionNumber: "",
    provenanceType: "U",
    collector: "",
    collectorNumber: "",
    permitReference: "",
  };
}

export type AcquireAction =
  | { type: "PATCH"; patch: Partial<AcquireFlowState> }
  | { type: "SET_STEP"; stepIndex: number }
  | {
      type: "SAVE_AND_ANOTHER";
      result: EntryAcquireResponse;
      resolvedSpeciesDisplay: string;
    };

export function acquireReducer(
  state: AcquireFlowState,
  action: AcquireAction,
): AcquireFlowState {
  switch (action.type) {
    case "PATCH": {
      const next = { ...state, ...action.patch };
      // R3: choosing an order automatically sets origin to purchased; explicitly switching origin
      // away from purchased clears any chosen order.
      const isOrderAllowed = (origin: OriginValue) =>
        next.flow !== "got-plant" &&
        (origin === "purchased" ||
          (next.flow === "got-seeds" && origin === "purchased_fruit"));
      if (
        action.patch.orderMode &&
        action.patch.orderMode !== "none" &&
        !isOrderAllowed(next.origin) &&
        next.flow !== "got-plant"
      ) {
        next.origin = "purchased";
      }
      if (!isOrderAllowed(next.origin) && next.orderMode !== "none") {
        next.orderMode = "none";
        next.orderId = "";
        next.newOrderReference = "";
      }
      return next;
    }
    case "SET_STEP":
      return {
        ...state,
        stepIndex: Math.max(
          0,
          Math.min(ACQUIRE_STEPS.length - 1, action.stepIndex),
        ),
      };
    case "SAVE_AND_ANOTHER": {
      // Q2: return to Step 1 with the last species preselected; retain supplier, order, location, date, origin.
      const { result, resolvedSpeciesDisplay } = action;
      const nextSupplierMode: AcquireFlowState["supplierMode"] =
        result.supplier_id ? "existing" : "none";
      const nextOrderMode: AcquireFlowState["orderMode"] = result.order_id
        ? "existing"
        : "none";
      return {
        ...state,
        stepIndex: 0,
        speciesName: resolvedSpeciesDisplay,
        speciesChoice: {
          kind: "existing",
          identity: {
            id: result.identity_id,
            display_label: resolvedSpeciesDisplay,
            scientific_name: resolvedSpeciesDisplay,
            cultivar_name: null,
            common_name: null,
            common_names: [],
            synonyms: [],
            cultivar_group: null,
            trade_name: null,
            authorship: null,
            created_at: "",
            updated_at: "",
            wfo_link: result.wfo_linked
              ? {
                  external_id: "",
                  external_name: resolvedSpeciesDisplay,
                  status: "accepted",
                }
              : null,
          } as Extract<NameChoice, { kind: "existing" }>["identity"],
        },
        cultivar: "",
        cultivarGroup: "",
        tradeName: "",
        authorship: "",
        commonNames: [],
        supplierMode: nextSupplierMode,
        supplierId: result.supplier_id ?? "",
        newSupplierName: "",
        newSupplierWebsite: "",
        newSupplierNotes: "",
        orderMode: nextOrderMode,
        orderId: result.order_id ?? "",
        newOrderReference: "",
        newOrderPrice: "",
        newOrderCurrency: null,
        // Clear per-item fields
        label: "",
        seedQuantityMode: "unknown",
        seedQuantityValue: "",
        seedQuantityApprox: false,
        groupCount: "",
        groupCountApprox: false,
        cuttingCount: "",
        cuttingCountApprox: false,
        notes: "",
        accessionNumber: "",
        provenanceType: "U",
        collector: "",
        collectorNumber: "",
        permitReference: "",
      };
    }
  }
}

/** The new Order's currency: the typed one, or the server's default once there is an amount. */
export function newOrderCurrencyOf(
  state: AcquireFlowState,
  defaultCurrency: string,
): string {
  return (
    state.newOrderCurrency ??
    (state.newOrderPrice.trim() ? defaultCurrency : "")
  );
}

/** What one step still needs, each problem with the form key of its field. */
export function validateAcquireStep(
  state: AcquireFlowState,
  step: AcquireStep,
  defaultCurrency = "",
): FormError[] {
  const errors: FormError[] = [];
  const refuse = (field: string, message: string) => {
    errors.push({ field, message });
  };
  if (step === "species" && !state.speciesName.trim())
    refuse("identity.new.scientific_name", t("species.enterSpecies"));
  if (step === "source") {
    if (state.supplierMode === "new" && !state.newSupplierName.trim())
      refuse("supplier.new.name", t("source.enterSupplierName"));
    if (state.orderMode === "new") {
      const price = state.newOrderPrice.trim();
      const currency = newOrderCurrencyOf(state, defaultCurrency).trim();
      if (price ? !PRICE.test(price) : currency)
        refuse("order.new.total_price", t("source.orderPriceCurrencyPair"));
      if (currency ? !/^[A-Za-z]{3}$/.test(currency) : price)
        refuse("order.new.currency", t("source.orderPriceCurrencyPair"));
    }
  }
  if (step === "details") {
    if (state.flow === "got-seeds" && state.seedQuantityMode !== "unknown") {
      const value = state.seedQuantityValue.trim();
      const valid =
        state.seedQuantityMode === "seed_count"
          ? WHOLE.test(value)
          : /^(0\.[0-9]+|[1-9][0-9]*(\.[0-9]+)?)$/.test(value);
      if (!valid)
        refuse("material.quantity.value", t("details.invalidQuantity"));
    }
    const count = state.groupCount.trim();
    if (
      state.flow === "got-plant" &&
      state.plantKind === "plant_group" &&
      count &&
      !WHOLE.test(count)
    )
      refuse("material.quantity.value", t("details.invalidGroupCount"));
    const cuttings = state.cuttingCount.trim();
    if (state.flow === "got-cuttings" && cuttings && !WHOLE.test(cuttings))
      refuse("material.quantity.value", t("details.invalidQuantity"));
  }
  return errors;
}

/** The step that shows a field, for errors that arrive on the last one. */
export function acquireStepOf(field: string): AcquireStep {
  if (isWithin(field, "identity")) return "species";
  if (
    [
      "supplier",
      "order",
      "material.source_kind",
      "material.source_detail",
      "material.date",
    ].some((prefix) => isWithin(field, prefix))
  )
    return "source";
  return "details";
}

const materialKinds = ["seed_lot", "plant", "plant_group", "vegetative_lot"];

/** The request names the kind inside the material and dates it by kind; the form has one field. */
export const acquireErrorSpec: FormErrorSpec = {
  aliases: {
    "identity.existing_id": "identity.new.scientific_name",
    "identity.new.wfo": "identity.new.scientific_name",
    "acquisition.new.received_on": "material.date",
    ...Object.fromEntries(
      materialKinds.flatMap((kind): [string, string][] => [
        [`material.${kind}`, "material"],
        [`material.${kind}.direct_origin_kind`, "material.source_kind"],
        [`material.${kind}.direct_origin_detail`, "material.source_detail"],
        [`material.${kind}.initial_quantity`, "material.quantity"],
        ...["acquisition_date", "collection_entry_date", "taken_on"].map(
          (date): [string, string] => [
            `material.${kind}.${date}`,
            "material.date",
          ],
        ),
      ]),
    ),
  },
  codes: {
    botanical_identity_not_found: "identity.new.scientific_name",
    wfo_name_mismatch: "identity.new.scientific_name",
    wfo_not_linkable: "identity.new.scientific_name",
    taxonomy_unavailable: "identity.new.scientific_name",
    supplier_not_found: "supplier.existing_id",
    order_not_found: "order.existing_id",
    order_supplier_conflict: "order.existing_id",
    accession_number_taken: "acquisition.new.accession_number",
    location_not_found: "material.location_id",
    location_scope_not_supported: "material.location_id",
  },
  fallback: t("review.saveError"),
};

export function buildAcquirePayload(
  state: AcquireFlowState,
  defaultCurrency = "",
): EntryAcquireRequest {
  const structuredCommonNames = commonNamesToPayload(state.commonNames);
  const identity: EntryAcquireRequest["identity"] =
    state.speciesChoice.kind === "existing"
      ? { existing_id: state.speciesChoice.identity.id }
      : {
          new: {
            scientific_name: state.speciesName.trim(),
            cultivar_name: state.cultivar.trim() || null,
            common_name: null,
            ...(state.cultivarGroup.trim()
              ? { cultivar_group: state.cultivarGroup.trim() }
              : {}),
            ...(state.tradeName.trim()
              ? { trade_name: state.tradeName.trim() }
              : {}),
            ...(state.authorship.trim()
              ? { authorship: state.authorship.trim() }
              : {}),
            ...(structuredCommonNames.length > 0
              ? { common_names: structuredCommonNames }
              : {}),
            wfo:
              state.speciesChoice.kind === "wfo"
                ? {
                    source_taxon_id:
                      state.speciesChoice.candidate.taxon.source_taxon_id,
                  }
                : null,
          },
        };

  const supplier: EntryAcquireRequest["supplier"] =
    state.supplierMode === "existing" && state.supplierId
      ? { existing_id: state.supplierId }
      : state.supplierMode === "new" && state.newSupplierName.trim()
        ? {
            new: {
              name: state.newSupplierName.trim(),
              kind: state.newSupplierKind,
              website: state.newSupplierWebsite.trim() || null,
              notes: state.newSupplierNotes.trim() || null,
            },
          }
        : null;

  const order: EntryAcquireRequest["order"] =
    state.flow !== "got-plant" &&
    state.orderMode === "existing" &&
    state.orderId
      ? { existing_id: state.orderId }
      : state.flow !== "got-plant" && state.orderMode === "new"
        ? {
            new: {
              ordered_on: state.newOrderDate,
              order_reference: state.newOrderReference.trim() || null,
              total_price: state.newOrderPrice.trim() || null,
              currency:
                newOrderCurrencyOf(state, defaultCurrency)
                  .trim()
                  .toUpperCase() || null,
            },
          }
        : null;

  const hasAcquisitionDetails = Boolean(
    state.accessionNumber.trim() ||
    state.provenanceType !== "U" ||
    state.collector.trim() ||
    state.collectorNumber.trim() ||
    state.permitReference.trim(),
  );
  const acquisition: EntryAcquireRequest["acquisition"] = hasAcquisitionDetails
    ? {
        new: {
          accession_number: state.accessionNumber.trim() || null,
          provenance_type: state.provenanceType,
          received_on: state.date,
          collector: state.collector.trim() || null,
          collector_number: state.collectorNumber.trim() || null,
          permit_reference: state.permitReference.trim() || null,
        },
      }
    : null;

  const label = state.label.trim() || null;
  const notes = state.notes.trim() || null;
  const location_id = state.locationId || null;

  let material: EntryAcquireRequest["material"];
  if (state.flow === "got-seeds") {
    const source_kind: components["schemas"]["SeedLotSourceKind"] =
      order && state.origin !== "purchased_fruit"
        ? "purchased"
        : state.origin === "wild_collected"
          ? "self_collected"
          : state.origin;
    const quantity =
      state.seedQuantityMode === "unknown"
        ? null
        : {
            kind: state.seedQuantityMode,
            value: state.seedQuantityValue.trim(),
            unit:
              state.seedQuantityMode === "weight" ? state.seedWeightUnit : null,
            is_approximate: state.seedQuantityApprox,
          };
    material = {
      kind: "seed_lot",
      label,
      source_kind,
      source_detail:
        source_kind === "other" ? state.originDetail.trim() || null : null,
      acquisition_date: state.date,
      quantity,
      location_id,
      notes,
    };
  } else if (state.flow === "got-cuttings") {
    const source_kind = order
      ? "purchased"
      : state.origin === "purchased_fruit"
        ? "purchased"
        : state.origin;
    const rawCount = state.cuttingCount.trim();
    material = {
      kind: "vegetative_lot",
      label,
      material_type: state.cuttingMaterialType,
      source_kind,
      source_detail:
        source_kind === "other" ? state.originDetail.trim() || null : null,
      location_id,
      taken_on: state.date,
      initial_quantity: rawCount
        ? {
            value: Number(rawCount),
            is_approximate: state.cuttingCountApprox,
          }
        : null,
      notes,
    };
  } else {
    const direct_origin_kind: components["schemas"]["DirectOriginKind"] =
      state.origin === "purchased_fruit" || state.origin === "purchased"
        ? "purchased"
        : state.origin === "gift_exchange" || state.origin === "other"
          ? state.origin
          : "unknown";
    const direct_origin_detail =
      direct_origin_kind === "other" ? state.originDetail.trim() || null : null;
    if (state.plantKind === "plant_group") {
      const rawCount = state.groupCount.trim();
      material = {
        kind: "plant_group",
        label,
        direct_origin_kind,
        direct_origin_detail,
        collection_entry_date: state.date,
        location_id,
        quantity: rawCount
          ? { value: Number(rawCount), is_approximate: state.groupCountApprox }
          : null,
        notes,
      };
    } else {
      material = {
        kind: "plant",
        label,
        direct_origin_kind,
        direct_origin_detail,
        collection_entry_date: state.date,
        location_id,
        notes,
      };
    }
  }

  return {
    identity,
    supplier,
    order,
    acquisition,
    material,
  };
}
