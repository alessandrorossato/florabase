import { answerDiscard, clickOutside } from "../test/discard";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import type { BotanicalIdentityResponse } from "../botanical-identities/api";
import {
  recordDisplayName,
  recordQualifiedIdentityLabel,
} from "../components/recordPresentation";
import { acquireTestAuth } from "../test/auth";
import { pickReference } from "../test/referencePicker";
import type { IdentificationHistoryResponse } from "./api";
import {
  BACKFILLED_DATE_NOTICE,
  formatQualifiedName,
  isGenusLevelName,
} from "./format";
import {
  IdentificationCard,
  ReadOnlyIdentityField,
} from "./IdentificationCard";
import { ReidentifyDialog } from "./ReidentifyDialog";

const carnosaId = "01900000-0000-7000-8000-000000000101";
const australisId = "01900000-0000-7000-8000-000000000102";
const plantId = "01900000-0000-7000-8000-000000000701";
const idBackfilled = "01900000-0000-7000-8000-000000000901";
const idLatest = "01900000-0000-7000-8000-000000000902";

const identities: BotanicalIdentityResponse[] = [
  {
    id: carnosaId,
    scientific_name: "Hoya carnosa",
    cultivar_name: null,
    common_name: "Wax Plant",
    display_label: "Hoya carnosa",
    created_at: "2026-08-31T10:00:00Z",
    updated_at: "2026-08-31T10:00:00Z",
  },
  {
    id: australisId,
    scientific_name: "Hoya australis",
    cultivar_name: null,
    common_name: null,
    display_label: "Hoya australis",
    created_at: "2026-08-31T10:00:00Z",
    updated_at: "2026-08-31T10:00:00Z",
  },
];

const latestEntry = {
  id: idLatest,
  target_kind: "plant" as const,
  target_id: plantId,
  botanical_identity_id: australisId,
  botanical_identity: {
    id: australisId,
    scientific_name: "Hoya australis",
    cultivar_name: null,
    common_name: null,
    display_label: "Hoya australis",
  },
  qualified_display_label: "Hoya cf. australis",
  determined_by: "Dr. Flora",
  determined_on: { precision: "day" as const, year: 2026, month: 11, day: 2 },
  basis: "flowers" as const,
  qualifier: "cf" as const,
  verification_level: 3,
  remarks: "Confirmed corona shape on open umbel.",
  received_as: false,
  is_current: true,
  is_backfilled: false,
  can_edit: true,
  can_delete: true,
  superseded_at: null,
  created_at: "2026-11-02T14:00:00Z",
  updated_at: "2026-11-02T14:00:00Z",
  created_by_user_id: "01900000-0000-7000-8000-000000000001",
};

const backfilledEntry = {
  id: idBackfilled,
  target_kind: "plant" as const,
  target_id: plantId,
  botanical_identity_id: carnosaId,
  botanical_identity: {
    id: carnosaId,
    scientific_name: "Hoya carnosa",
    cultivar_name: null,
    common_name: "Wax Plant",
    display_label: "Hoya carnosa",
  },
  qualified_display_label: "Hoya carnosa",
  determined_by: null,
  determined_on: null,
  basis: "unknown" as const,
  qualifier: "none" as const,
  verification_level: null,
  remarks: null,
  received_as: true,
  is_current: false,
  is_backfilled: true,
  can_edit: false,
  can_delete: false,
  superseded_at: "2026-11-02T14:00:00Z",
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
  created_by_user_id: null,
};

const historyTwoRows: IdentificationHistoryResponse = {
  target_kind: "plant",
  target_id: plantId,
  total: 2,
  current: latestEntry,
  items: [latestEntry, backfilledEntry],
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let authContextValue: AuthContextValue;

function mockAuthenticatedFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  return vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    return Promise.resolve(handler(url, init));
  });
}

beforeEach(async () => {
  vi.restoreAllMocks();
  authContextValue = (await acquireTestAuth({ csrfToken: "test-csrf" })).auth;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("formatQualifiedName and record presentation", () => {
  test("inserts botanical qualifiers consistently for binomials, cultivars, and genus-only names", () => {
    expect(formatQualifiedName("Hoya australis", "none")).toBe(
      "Hoya australis",
    );
    expect(formatQualifiedName("Hoya australis", "cf")).toBe(
      "Hoya cf. australis",
    );
    expect(formatQualifiedName("Hoya australis", "aff")).toBe(
      "Hoya aff. australis",
    );
    expect(formatQualifiedName("Hoya", "sp")).toBe("Hoya sp.");
    expect(formatQualifiedName("Hoya sp.", "sp")).toBe("Hoya sp.");
    expect(formatQualifiedName("Hoya australis", "provisional")).toBe(
      "Hoya australis (provisional)",
    );
    expect(formatQualifiedName("Hoya australis \u2018Lisa\u2019", "cf")).toBe(
      "Hoya cf. australis \u2018Lisa\u2019",
    );
    expect(formatQualifiedName("Hoya", "cf")).toBe("cf. Hoya");
  });

  test("recordDisplayName and recordQualifiedIdentityLabel reflect provisional qualifiers", () => {
    const identityMap = new Map(identities.map((item) => [item.id, item]));
    const provisionalPlant = {
      label: null,
      botanical_identity_id: australisId,
      botanical_identity: { id: australisId, display_label: "Hoya australis" },
      identification_qualifier: "cf" as const,
    };
    expect(recordDisplayName(provisionalPlant, "Plant", identityMap)).toBe(
      "Hoya cf. australis",
    );
    expect(recordQualifiedIdentityLabel(provisionalPlant, identityMap)).toBe(
      "Hoya cf. australis",
    );

    // Common name keeps the provisional marker in parentheses.
    const commonProvisional = {
      label: null,
      botanical_identity_id: carnosaId,
      botanical_identity: { id: carnosaId, display_label: "Hoya carnosa" },
      identification_qualifier: "aff" as const,
    };
    expect(recordDisplayName(commonProvisional, "Plant", identityMap)).toBe(
      "Wax Plant (aff.)",
    );
  });
});

describe("IdentificationCard", () => {
  test("displays current identification, expands history newest-first with R5 backfilled notice, edits details, and removes latest row", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    const onRequestReidentify = vi.fn();
    let currentHistory = historyTwoRows;
    const calls: { method: string; url: string; body?: unknown }[] = [];

    mockAuthenticatedFetch((url, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const body: unknown =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as unknown)
          : undefined;
      calls.push({ method, url, body });

      if (
        method === "GET" &&
        url.endsWith(`/api/v1/plants/${plantId}/identifications`)
      ) {
        return jsonResponse(currentHistory);
      }
      if (
        method === "PATCH" &&
        url.endsWith(`/api/v1/plants/${plantId}/identifications/${idLatest}`)
      ) {
        const patched = {
          ...currentHistory.items[0],
          remarks: (body as { remarks?: string }).remarks ?? null,
        };
        currentHistory = {
          ...currentHistory,
          current: patched,
          items: [patched, currentHistory.items[1]],
        };
        return jsonResponse(patched);
      }
      if (
        method === "DELETE" &&
        url.endsWith(`/api/v1/plants/${plantId}/identifications/${idLatest}`)
      ) {
        const restored = {
          ...currentHistory.items[1],
          is_current: true,
          can_edit: true,
          can_delete: false,
          superseded_at: null,
        };
        currentHistory = {
          ...currentHistory,
          total: 1,
          current: restored,
          items: [restored],
        };
        return new Response(null, { status: 204 });
      }
      return jsonResponse({ detail: "Not mocked" }, 404);
    });

    render(
      <AuthContext.Provider value={authContextValue}>
        <IdentificationCard
          kind="plant"
          recordId={plantId}
          recordLabel="Shelf A"
          currentIdentityId={australisId}
          identities={identities}
          onRequestReidentify={onRequestReidentify}
          onChanged={onChanged}
        />
      </AuthContext.Provider>,
    );

    expect(await screen.findByText("Hoya cf. australis")).toBeInTheDocument();
    expect(screen.getByText("cf.")).toBeInTheDocument();
    expect(screen.getByText("Flowers")).toBeInTheDocument();
    expect(screen.getByText("Dr. Flora")).toBeInTheDocument();
    expect(screen.getByText("2026-11-02")).toBeInTheDocument();

    // Expand history and verify newest-first order + R5 backfilled wording.
    await user.click(screen.getByRole("button", { name: /History \(2\)/i }));
    const list = screen.getByRole("list");
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Hoya cf. australis");
    expect(items[0]).toHaveTextContent("Current");
    expect(items[1]).toHaveTextContent("Hoya carnosa");
    expect(items[1]).toHaveTextContent("Received as");
    expect(items[1]).toHaveTextContent(BACKFILLED_DATE_NOTICE);

    // Edit metadata of latest identification (no taxon combobox in edit mode).
    await user.click(screen.getByRole("button", { name: "Edit details" }));
    const editDialog = await screen.findByRole("dialog", {
      name: /Edit current identification details/i,
    });
    expect(
      within(editDialog).queryByRole("combobox", {
        name: /Botanical identity/i,
      }),
    ).not.toBeInTheDocument();
    const remarks = within(editDialog).getByLabelText("Remarks");
    await user.clear(remarks);
    await user.type(remarks, "Checked against herbarium photo.");
    await user.click(
      within(editDialog).getByRole("button", { name: "Save details" }),
    );

    await waitFor(() => {
      expect(
        calls.some(
          (call) =>
            call.method === "PATCH" &&
            call.url.endsWith(`/identifications/${idLatest}`),
        ),
      ).toBe(true);
    });
    expect(onChanged).toHaveBeenCalledTimes(1);

    // Remove latest non-backfilled identification with confirmation.
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(
      screen.getByRole("button", { name: "Remove and restore previous" }),
    );
    await waitFor(() => {
      expect(
        calls.some(
          (call) =>
            call.method === "DELETE" &&
            call.url.endsWith(`/identifications/${idLatest}`),
        ),
      ).toBe(true);
    });
    expect(onChanged).toHaveBeenCalledTimes(2);
    expect(
      await screen.findByRole("button", { name: /History \(1\)/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Hoya carnosa").length).toBeGreaterThanOrEqual(
      1,
    );
    expect(
      screen.queryByRole("button", { name: "Remove" }),
    ).not.toBeInTheDocument();
  });
});

describe("sp. qualifier and system basis guards", () => {
  test("isGenusLevelName accepts one-word genus names only", () => {
    expect(isGenusLevelName("Hoya")).toBe(true);
    expect(isGenusLevelName("Hoya sp.")).toBe(true);
    expect(isGenusLevelName("Hoya spp.")).toBe(true);
    expect(isGenusLevelName("Hoya australis")).toBe(false);
    expect(isGenusLevelName("  ")).toBe(false);
  });

  test("dialog disables sp. for a species, hides Inherited from parent and labels none as No qualifier", async () => {
    render(
      <AuthContext.Provider value={authContextValue}>
        <ReidentifyDialog
          kind="plant"
          recordId={plantId}
          recordLabel="Shelf A"
          currentIdentityId={carnosaId}
          identities={identities}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </AuthContext.Provider>,
    );
    const dialog = await screen.findByRole("dialog", { name: /Re-identify/i });
    const qualifier = within(dialog).getByLabelText("Qualifier");
    expect(
      within(qualifier).getByRole("option", { name: /^sp\./ }),
    ).toBeDisabled();
    expect(
      within(qualifier).getByRole("option", { name: "No qualifier" }),
    ).toBeInTheDocument();
    const basis = within(dialog).getByLabelText("Basis");
    expect(
      within(basis).queryByRole("option", { name: "Inherited from parent" }),
    ).not.toBeInTheDocument();
  });
});

describe("ReidentifyDialog and ReadOnlyIdentityField", () => {
  test("pre-fills current identity (R4) and submits re-identification with basis, date, and qualifier", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSaved = vi.fn();
    let postedBody: Record<string, unknown> | null = null;

    mockAuthenticatedFetch((url, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (
        method === "POST" &&
        url.endsWith(`/api/v1/plants/${plantId}/identifications`)
      ) {
        postedBody =
          typeof init?.body === "string"
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : null;
        return jsonResponse(historyTwoRows.items[0], 201);
      }
      return jsonResponse({ detail: "Not mocked" }, 404);
    });

    render(
      <AuthContext.Provider value={authContextValue}>
        <ReidentifyDialog
          kind="plant"
          recordId={plantId}
          recordLabel="Shelf A"
          currentIdentityId={carnosaId}
          identities={identities}
          onClose={onClose}
          onSaved={onSaved}
        />
      </AuthContext.Provider>,
    );

    const dialog = await screen.findByRole("dialog", { name: /Re-identify/i });
    const picker = within(dialog).getByRole("combobox", {
      name: /Botanical identity/i,
    });
    expect(picker).toHaveValue("Hoya carnosa");

    await pickReference(user, picker, "Hoya australis");
    await user.selectOptions(within(dialog).getByLabelText("Basis"), "flowers");
    await user.selectOptions(within(dialog).getByLabelText("Qualifier"), "cf");
    await user.type(
      within(dialog).getByLabelText("Determined by"),
      "Dr. Flora",
    );
    await user.selectOptions(
      within(dialog).getByLabelText("Determined on precision"),
      "day",
    );
    await user.type(within(dialog).getByLabelText("Year"), "2026");
    await user.type(within(dialog).getByLabelText("Month"), "11");
    await user.type(within(dialog).getByLabelText("Day"), "2");
    await user.selectOptions(
      within(dialog).getByLabelText(/Verification level/i),
      "3",
    );

    await user.click(
      within(dialog).getByRole("button", { name: "Save identification" }),
    );

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(postedBody).toMatchObject({
      botanical_identity_id: australisId,
      basis: "flowers",
      qualifier: "cf",
      determined_by: "Dr. Flora",
      determined_on: { year: 2026, month: 11, day: 2 },
      verification_level: 3,
    });
  });

  test("ReadOnlyIdentityField displays qualified name and invokes onReidentify (R2)", async () => {
    const user = userEvent.setup();
    const onReidentify = vi.fn();
    render(
      <ReadOnlyIdentityField
        displayLabel="Hoya cf. australis"
        onReidentify={onReidentify}
      />,
    );
    expect(screen.getByText("Hoya cf. australis")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Re-identify…" }));
    expect(onReidentify).toHaveBeenCalledTimes(1);
  });
});

test("re-identify closes on a click outside and asks once something changed", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  mockAuthenticatedFetch(() => jsonResponse({ detail: "Not mocked" }, 404));
  render(
    <AuthContext.Provider value={authContextValue}>
      <ReidentifyDialog
        kind="plant"
        recordId={plantId}
        currentIdentityId={carnosaId}
        identities={identities}
        onClose={onClose}
        onSaved={vi.fn()}
      />
    </AuthContext.Provider>,
  );
  const dialog = screen.getByRole("dialog");
  clickOutside(dialog);
  expect(onClose).toHaveBeenCalledOnce();
  await user.type(screen.getByLabelText("Remarks"), "Leaf margin");
  clickOutside(dialog);
  await answerDiscard(user, "keep");
  expect(onClose).toHaveBeenCalledOnce();
  clickOutside(dialog);
  await answerDiscard(user, "discard");
  expect(onClose).toHaveBeenCalledTimes(2);
});
