import { beforeEach, describe, expect, it } from "vitest";

import {
  getRecordChoices,
  isExactChoiceLabel,
  matchesRecordChoice,
} from "./choices";
import {
  acquireReducer,
  buildAcquirePayload,
  createInitialAcquireState,
  locationScopeForAcquireFlow,
  newOrderCurrencyOf,
  validateAcquireStep,
} from "./flowState";
import {
  readSmartDefaults,
  recordChoiceUsage,
  recordScopeKey,
  topRecentChoiceIds,
  writeSmartDefaults,
} from "./storage";

beforeEach(() => {
  window.localStorage.clear();
});

describe("ENTRY-FLOW-001 choices & synonyms", () => {
  it("exposes all 13 approved choices and matches by English synonyms", () => {
    const choices = getRecordChoices();
    expect(choices).toHaveLength(13);

    const byQuery = (q: string) =>
      choices.filter((c) => matchesRecordChoice(c, q)).map((c) => c.id);

    expect(byQuery("water")).toContain("journal");
    expect(byQuery("cutting")).toEqual(
      expect.arrayContaining(["got-cuttings", "took-cuttings"]),
    );
    expect(byQuery("sowing")).toContain("sowed");
    expect(byQuery("move")).toContain("moved");
    expect(byQuery("hybrid")).toContain("cross");
    expect(byQuery("qr")).toContain("scan-label");
  });

  it("identifies exact label matches case-insensitively (Q5)", () => {
    const seeds = getRecordChoices().find((c) => c.id === "got-seeds");
    if (!seeds) throw new Error("expected got-seeds choice");
    expect(isExactChoiceLabel(seeds, "i got seeds")).toBe(true);
    expect(isExactChoiceLabel(seeds, "I got")).toBe(false);
  });
});

describe("ENTRY-FLOW-001 per-device storage (Recently used & smart defaults)", () => {
  it("returns the top 3 most-used choices and isolates per server + user", () => {
    const scopeA = recordScopeKey("user-a", "https://a.example");
    const scopeB = recordScopeKey("user-b", "https://a.example");
    const scopeOtherServer = recordScopeKey("user-a", "https://b.example");
    const allowed = new Set(getRecordChoices().map((c) => c.id));

    recordChoiceUsage(scopeA, "got-seeds");
    recordChoiceUsage(scopeA, "got-seeds");
    recordChoiceUsage(scopeA, "got-seeds");
    recordChoiceUsage(scopeA, "got-seeds");
    recordChoiceUsage(scopeA, "journal");
    recordChoiceUsage(scopeA, "journal");
    recordChoiceUsage(scopeA, "journal");
    recordChoiceUsage(scopeA, "sowed");
    recordChoiceUsage(scopeA, "moved");
    recordChoiceUsage(scopeA, "moved");

    recordChoiceUsage(scopeB, "cross");
    recordChoiceUsage(scopeOtherServer, "harvested");

    expect(topRecentChoiceIds(scopeA, allowed, 3)).toEqual([
      "got-seeds",
      "journal",
      "moved",
    ]);
    expect(topRecentChoiceIds(scopeB, allowed, 3)).toEqual(["cross"]);
    expect(topRecentChoiceIds(scopeOtherServer, allowed, 3)).toEqual([
      "harvested",
    ]);
  });

  it("persists smart defaults isolated per server + user", () => {
    const scopeA = recordScopeKey("user-a", "https://a.example");
    const scopeB = recordScopeKey("user-b", "https://a.example");
    writeSmartDefaults(scopeA, {
      supplierId: "sup-1",
      plantLocationId: "loc-1",
    });
    expect(readSmartDefaults(scopeA)).toEqual({
      supplierId: "sup-1",
      plantLocationId: "loc-1",
    });
    expect(readSmartDefaults(scopeB)).toEqual({});
  });
});

describe("ENTRY-FLOW-001 step-flow reducer, validation, payload & Save and record another", () => {
  it("validates species, inline supplier, paired order price/currency, and numeric quantities", () => {
    let state = createInitialAcquireState("got-seeds", {});
    expect(validateAcquireStep(state, "species")).toEqual([
      {
        field: "identity.new.scientific_name",
        message: "Enter a species name before continuing.",
      },
    ]);

    state = acquireReducer(state, {
      type: "PATCH",
      patch: { speciesName: "Acer palmatum", supplierMode: "new" },
    });
    expect(validateAcquireStep(state, "species")).toEqual([]);
    expect(validateAcquireStep(state, "source")).toEqual([
      { field: "supplier.new.name", message: "Enter the new supplier's name." },
    ]);

    state = acquireReducer(state, {
      type: "PATCH",
      patch: {
        newSupplierName: "Alpine Seeds",
        orderMode: "new",
        newOrderPrice: "15.00",
        newOrderCurrency: "",
      },
    });
    expect(validateAcquireStep(state, "source")).toEqual([
      {
        field: "order.new.currency",
        message:
          "Enter both goods total and 3-letter currency, or leave both blank.",
      },
    ]);

    state = acquireReducer(state, {
      type: "PATCH",
      patch: { newOrderCurrency: "EUR" },
    });
    expect(validateAcquireStep(state, "source")).toEqual([]);

    state = acquireReducer(state, {
      type: "PATCH",
      patch: { seedQuantityMode: "seed_count", seedQuantityValue: "0" },
    });
    expect(validateAcquireStep(state, "details")).toEqual([
      {
        field: "material.quantity.value",
        message: "Enter a valid positive number for quantity.",
      },
    ]);
  });

  it("uses the default currency for a new order only with an amount and until one is typed (ORDER-002)", () => {
    const patch = (
      from: ReturnType<typeof createInitialAcquireState>,
      changes: Partial<typeof from>,
    ) => acquireReducer(from, { type: "PATCH", patch: changes });
    const order = (from: ReturnType<typeof createInitialAcquireState>) =>
      buildAcquirePayload(from, "GBP").order;
    const empty = patch(createInitialAcquireState("got-seeds", {}), {
      speciesName: "Acer palmatum",
      orderMode: "new",
    });
    expect(newOrderCurrencyOf(empty, "GBP")).toBe("");
    expect(order(empty)).toMatchObject({
      new: { total_price: null, currency: null },
    });

    const priced = patch(empty, { newOrderPrice: "15.00" });
    expect(newOrderCurrencyOf(priced, "GBP")).toBe("GBP");
    expect(validateAcquireStep(priced, "source", "GBP")).toEqual([]);
    expect(order(priced)).toMatchObject({
      new: { total_price: "15.00", currency: "GBP" },
    });
    // Without a default the currency is still asked for.
    expect(validateAcquireStep(priced, "source")).toHaveLength(1);

    expect(order(patch(priced, { newOrderCurrency: "usd" }))).toMatchObject({
      new: { currency: "USD" },
    });
    // A cleared currency is a choice: the default does not come back.
    const cleared = patch(priced, { newOrderCurrency: "" });
    expect(newOrderCurrencyOf(cleared, "GBP")).toBe("");
    expect(validateAcquireStep(cleared, "source", "GBP")).toHaveLength(1);
  });

  it("builds atomic seed-lot payload with new species, supplier, order and acquisition (R3)", () => {
    let state = createInitialAcquireState("got-seeds", {});
    state = acquireReducer(state, {
      type: "PATCH",
      patch: {
        speciesName: "Lavandula angustifolia",
        supplierMode: "new",
        newSupplierName: "Hilltop Seeds",
        newSupplierKind: "seller",
        orderMode: "new",
        newOrderReference: "ORD-42",
        newOrderPrice: "12.50",
        newOrderCurrency: "EUR",
        label: "Packet #1",
        seedQuantityMode: "seed_count",
        seedQuantityValue: "50",
        seedQuantityApprox: true,
        accessionNumber: "2026-0042",
        provenanceType: "G",
      },
    });

    const payload = buildAcquirePayload(state);
    expect(payload.identity).toMatchObject({
      new: { scientific_name: "Lavandula angustifolia" },
    });
    expect(payload.supplier).toMatchObject({
      new: { name: "Hilltop Seeds", kind: "seller" },
    });
    expect(payload.order).toMatchObject({
      new: {
        order_reference: "ORD-42",
        total_price: "12.50",
        currency: "EUR",
      },
    });
    expect(payload.acquisition).toMatchObject({
      new: { accession_number: "2026-0042", provenance_type: "G" },
    });
    expect(payload.material).toMatchObject({
      kind: "seed_lot",
      source_kind: "purchased",
      label: "Packet #1",
      quantity: {
        kind: "seed_count",
        value: "50",
        unit: null,
        is_approximate: true,
      },
    });
  });

  it("SAVE_AND_ANOTHER returns to Step 1 with species preselected and retains shared defaults (Q2)", () => {
    let state = createInitialAcquireState("got-seeds", {});
    state = acquireReducer(state, {
      type: "PATCH",
      patch: {
        stepIndex: 3,
        speciesName: "Acer palmatum",
        supplierMode: "new",
        newSupplierName: "Nursery A",
        orderMode: "new",
        newOrderReference: "ORD-1",
        locationId: "loc-1",
        origin: "purchased",
        label: "Packet 1",
        seedQuantityMode: "seed_count",
        seedQuantityValue: "25",
        notes: "Batch note",
        accessionNumber: "ACC-1",
      },
    });

    const next = acquireReducer(state, {
      type: "SAVE_AND_ANOTHER",
      resolvedSpeciesDisplay: "Acer palmatum",
      result: {
        record_kind: "seed_lot",
        record_id: "lot-1",
        identity_id: "id-1",
        identity_display_label: "Acer palmatum",
        identity_created: true,
        wfo_linked: false,
        supplier_id: "sup-1",
        supplier_created: true,
        order_id: "ord-1",
        order_created: true,
        acquisition_id: null,
        acquisition_created: false,
      },
    });

    expect(next.stepIndex).toBe(0);
    expect(next.speciesName).toBe("Acer palmatum");
    expect(next.speciesChoice.kind).toBe("existing");
    expect(next.supplierMode).toBe("existing");
    expect(next.supplierId).toBe("sup-1");
    expect(next.orderMode).toBe("existing");
    expect(next.orderId).toBe("ord-1");
    expect(next.locationId).toBe("loc-1");
    expect(next.date).toEqual(state.date);
    expect(next.origin).toBe("purchased");
    // Per-item fields cleared
    expect(next.label).toBe("");
    expect(next.seedQuantityMode).toBe("unknown");
    expect(next.seedQuantityValue).toBe("");
    expect(next.notes).toBe("");
    expect(next.accessionNumber).toBe("");
  });

  it("maps each acquire flow to its backend location scope (seeds, plants, vegetative_lots)", () => {
    expect(locationScopeForAcquireFlow("got-seeds")).toBe("seed_lots");
    expect(locationScopeForAcquireFlow("got-plant")).toBe("plants");
    expect(locationScopeForAcquireFlow("got-cuttings")).toBe("vegetative_lots");
  });

  it("plant payload never writes English 'Collected in the wild' into direct_origin_detail", () => {
    let state = createInitialAcquireState("got-plant", {});
    state = acquireReducer(state, {
      type: "PATCH",
      patch: { speciesName: "Olea europaea", origin: "wild_collected" },
    });
    const payload = buildAcquirePayload(state);
    expect(payload.material).toMatchObject({
      kind: "plant",
      direct_origin_kind: "unknown",
      direct_origin_detail: null,
    });
  });
});
