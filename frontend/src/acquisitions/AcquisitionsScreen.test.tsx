import type { SyntheticEvent } from "react";
import { answerDiscard, clickOutside } from "../test/discard";
import { expectInvalidField } from "../components/form/formTestHelpers";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { AcquisitionsScreen } from "./AcquisitionsScreen";
import {
  AcquisitionFact,
  ChooseAcquisitionDialog,
  LinkedAcquisition,
} from "./LinkedAcquisition";
import { ProvenanceQuestion } from "./ProvenanceQuestion";
import { blankAccession } from "./provenance";

const sessionExpired = vi.fn();
let auth: AuthContextValue;
beforeEach(async () => {
  const acquired = await acquireTestAuth({ csrfToken: "csrf-test" });
  auth = { ...acquired.auth, sessionExpired };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const acquisition = {
  id: "acq-1",
  accession_number: "2026-0001",
  provenance_type: "W",
  received_on: { precision: "year", year: 2026 },
  collector: "A. Collector",
  collector_number: "AC 12",
  permit_reference: "EXP-1",
  notes: null,
  material_count: 1,
  material_counts: { seed_lot: 1 },
  material_names: ["Ridge seeds"],
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function show(id?: string) {
  render(
    <AuthContext.Provider value={auth}>
      <AcquisitionsScreen initialId={id} />
    </AuthContext.Provider>,
  );
}

test("ACQUISITION-001 the directory lists accessions in plain words and filters by origin", async () => {
  const fetch = vi.fn((path: string) => {
    if (path.startsWith("/api/v1/acquisitions?"))
      return Promise.resolve(
        json({
          items: path.includes("provenance_type=G") ? [] : [acquisition],
          total: 1,
          offset: 0,
          limit: 100,
        }),
      );
    return Promise.resolve(json({}));
  });
  vi.stubGlobal("fetch", fetch);
  show();
  expect(screen.getByRole("link", { name: "Orders" })).toHaveAttribute(
    "href",
    "#/orders",
  );
  const link = await screen.findByRole("link", { name: /2026-0001/ });
  expect(link).toHaveAttribute("href", "#/acquisitions/acq-1");
  expect(link).toHaveTextContent(
    "Collected in the wild · 2026 · 1 seed lot · A. Collector AC 12",
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /^Filters/ }));
  await user.selectOptions(screen.getByLabelText("Origin"), "G");
  expect(
    await screen.findByText("No acquisition matches these filters."),
  ).toBeVisible();
});

test("ACQUISITION-001 the detail shows the wild data and unlinks a material", async () => {
  const calls: string[] = [];
  const fetch = vi.fn((path: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (path === "/api/v1/acquisitions/acq-1")
      return Promise.resolve(
        json({
          ...acquisition,
          materials: calls.some((call) => call.startsWith("DELETE"))
            ? []
            : [
                {
                  kind: "seed_lot",
                  id: "lot-1",
                  label: "Ridge seeds",
                  botanical_identity_label: "Gentiana lutea",
                  lifecycle: "active",
                },
              ],
        }),
      );
    if (init?.method === "DELETE")
      return Promise.resolve(json({ ...acquisition, materials: [] }));
    return Promise.resolve(json({}));
  });
  vi.stubGlobal("fetch", fetch);
  show("acq-1");
  expect(
    await screen.findByRole("heading", { name: "2026-0001" }),
  ).toBeVisible();
  expect(screen.getByText("A. Collector · AC 12")).toBeVisible();
  expect(screen.getByText("EXP-1")).toBeVisible();
  expect(screen.getByRole("link", { name: "Ridge seeds" })).toHaveAttribute(
    "href",
    "#/seeds/lot-1",
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Unlink Ridge seeds" }));
  await waitFor(() => {
    expect(calls).toContain(
      "DELETE /api/v1/acquisitions/acq-1/seed-lots/lot-1",
    );
  });
  expect(await screen.findByText(/No material is linked yet/)).toBeVisible();
});

test("ACQUISITION-001 choosing an acquisition shows the server refusal for derived records", async () => {
  const fetch = vi.fn((path: string) => {
    if (path.startsWith("/api/v1/acquisitions?"))
      return Promise.resolve(
        json({ items: [acquisition], total: 1, offset: 0, limit: 100 }),
      );
    return Promise.resolve(json({}));
  });
  vi.stubGlobal("fetch", fetch);
  const { ApiError } = await import("../auth/api");
  const onChoose = vi.fn(() =>
    Promise.reject(
      new ApiError(409, null, {
        detail: {
          code: "acquisition_on_derived_record",
          message: "This record shows the acquisition of its parent.",
        },
      }),
    ),
  );
  render(
    <AuthContext.Provider value={auth}>
      <ChooseAcquisitionDialog
        current=""
        onChoose={onChoose}
        onCancel={() => undefined}
      />
    </AuthContext.Provider>,
  );
  const user = userEvent.setup();
  const picker = await screen.findByRole("combobox", { name: "Acquisition" });
  await user.type(picker, "2026");
  await user.click(screen.getByRole("option", { name: /2026-0001/ }));
  await user.click(screen.getByRole("button", { name: "Link" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This record shows the acquisition of its parent.",
  );
  expect(onChoose).toHaveBeenCalledWith("acq-1");
});

test("UI-POLISH-008 empty acquisitions list shows a clear heading and direct create CTA", async () => {
  const fetch = vi.fn((path: string) => {
    if (path.startsWith("/api/v1/acquisitions?"))
      return Promise.resolve(
        json({ items: [], total: 0, offset: 0, limit: 100 }),
      );
    return Promise.resolve(json({}));
  });
  vi.stubGlobal("fetch", fetch);
  show();
  expect(
    await screen.findByRole("heading", {
      name: "No acquisitions yet",
    }),
  ).toBeVisible();
  expect(
    screen.getByText(
      /a parcel from a nursery, a seed swap, a day of collecting/,
    ),
  ).toBeVisible();
  expect(
    screen.getByText("You do not need this to use Florabase."),
  ).toBeVisible();
  const user = userEvent.setup();
  const ctaButtons = screen.getAllByRole("button", {
    name: "New acquisition",
  });
  expect(ctaButtons).toHaveLength(1);
  expect(ctaButtons[0].closest(".acquisitions-empty-state")).not.toBeNull();
  await user.click(ctaButtons[0]);
  expect(
    await screen.findByRole("dialog", { name: "New acquisition" }),
  ).toBeVisible();
});

test("an acquisition marks a wrong year, then every field the server refuses", async () => {
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        requests.push(path);
        return Promise.resolve(
          json(
            {
              detail: [
                {
                  loc: ["body", "accession_number"],
                  msg: "Value error, Accession number must be a single line",
                  type: "value_error",
                },
                {
                  loc: ["body", "received_on", "year"],
                  msg: "Input should be less than or equal to 9999",
                  type: "less_than_equal",
                  ctx: { le: 9999 },
                },
              ],
            },
            422,
          ),
        );
      }
      if (path.startsWith("/api/v1/acquisitions?"))
        return Promise.resolve(
          json({ items: [acquisition], total: 1, offset: 0, limit: 100 }),
        );
      return Promise.resolve(json({}));
    }),
  );
  show();
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "New acquisition" }),
  );
  const year = await screen.findByLabelText("Year received");
  await user.type(year, "26");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await expectInvalidField(year, "Enter the year with four digits.");
  expect(requests).toEqual([]);
  await user.type(year, "00");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await expectInvalidField(
    screen.getByLabelText("Accession number"),
    "Accession number must be a single line",
    { focused: false },
  );
  await expectInvalidField(year, "Enter a value of at most 9999.");
  const dialog = screen.getByRole("dialog", { name: "New acquisition" });
  clickOutside(dialog);
  await answerDiscard(user, "keep");
  expect(year).toHaveValue("2600");
  clickOutside(dialog);
  await answerDiscard(user, "discard");
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByRole("button", { name: "New acquisition" }));
  clickOutside(screen.getByRole("dialog", { name: "New acquisition" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the directory shows the numbering template and where to change it (ORDER-002)", async () => {
  let template: string | null = "{year}-{seq:04}";
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) =>
      Promise.resolve(
        json(
          path === "/api/v1/application-settings"
            ? { accession_template: template }
            : { items: [], total: 0, offset: 0, limit: 100 },
        ),
      ),
    ),
  );
  show();
  expect(await screen.findByText("{year}-{seq:04}")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Change in Settings" }),
  ).toHaveAttribute("href", "#/recording-defaults");
  expect(screen.queryByRole("button", { name: /numbering/i })).toBeNull();

  cleanup();
  template = null;
  show();
  await screen.findByRole("heading", { name: "No acquisitions yet" });
  expect(screen.queryByText(/Accession numbers/)).toBeNull();
  expect(screen.queryByRole("link", { name: "Change in Settings" })).toBeNull();
});

test("a new acquisition reads its type from the answer and links what arrived", async () => {
  const sent: { method: string; path: string; body: unknown }[] = [];
  let refuseLink = true;
  const saved = { ...acquisition, id: "acq-9", materials: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") {
        sent.push({
          method: init.method,
          path,
          body:
            typeof init.body === "string"
              ? (JSON.parse(init.body) as unknown)
              : null,
        });
        if (path.endsWith("/seed-lots/lot-1") && refuseLink) {
          refuseLink = false;
          return Promise.resolve(json({ detail: "no" }, 500));
        }
        return Promise.resolve(json(saved));
      }
      if (path.startsWith("/api/v1/seed-lots"))
        return Promise.resolve(
          json([
            {
              id: "lot-1",
              label: "Ridge seeds",
              botanical_identity_id: "identity-1",
              botanical_identity: { display_label: "Gentiana lutea" },
              acquisition: { id: "acq-1", accession_number: "2026-0001" },
            },
          ]),
        );
      if (path.startsWith("/api/v1/acquisitions?"))
        return Promise.resolve(
          json({ items: [acquisition], total: 1, offset: 0, limit: 100 }),
        );
      return Promise.resolve(json(path.startsWith("/api/v1/plants") ? [] : {}));
    }),
  );
  show();
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "New acquisition" }),
  );
  expect(screen.getByLabelText("Collector")).not.toBeVisible();
  await user.click(
    screen.getByRole("radio", { name: "Collected in the wild" }),
  );
  await user.type(screen.getByLabelText("Collector"), "A. Collector");
  await user.click(
    screen.getByRole("button", { name: "Add plants, seeds or cuttings" }),
  );
  await user.click(screen.getByRole("radio", { name: "Seed lot" }));
  await user.type(
    await screen.findByRole("combobox", { name: "Seed lot" }),
    "Ridge",
  );
  await user.click(
    screen.getByRole("option", { name: /Ridge seeds.*already in 2026-0001/ }),
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(
    await screen.findByText(/saved, but Ridge seeds .* could not be linked/),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(window.location.hash).toBe("#/acquisitions/acq-9");
  });
  // The retry updates the acquisition that exists; it never creates a second one.
  expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
    "POST /api/v1/acquisitions",
    "PUT /api/v1/acquisitions/acq-9/seed-lots/lot-1",
    "PUT /api/v1/acquisitions/acq-9",
    "PUT /api/v1/acquisitions/acq-9/seed-lots/lot-1",
  ]);
  expect(sent[0].body).toMatchObject({
    provenance_type: "W",
    collector: "A. Collector",
  });
  // The number allocated on the first save survives the retry.
  expect(sent[2].body).toMatchObject({ accession_number: "2026-0001" });
});

test("a collector typed for wild material is not sent with another answer", async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        bodies.push(JSON.parse(init.body as string) as Record<string, unknown>);
        return Promise.resolve(json({ ...acquisition, materials: [] }));
      }
      if (path.startsWith("/api/v1/acquisitions?"))
        return Promise.resolve(
          json({ items: [acquisition], total: 1, offset: 0, limit: 100 }),
        );
      return Promise.resolve(json({}));
    }),
  );
  show();
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "New acquisition" }),
  );
  await user.click(
    screen.getByRole("radio", { name: "Collected in the wild" }),
  );
  await user.type(screen.getByLabelText("Collector"), "Nobody");
  await user.click(
    screen.getByRole("radio", { name: "From a garden, nursery or grower" }),
  );
  expect(screen.getByLabelText("Collector")).not.toBeVisible();
  await user.click(
    screen.getByRole("radio", { name: "Collected in the wild" }),
  );
  expect(screen.getByLabelText("Collector")).toBeVisible();
  expect(screen.getByLabelText("Collector")).toHaveValue("Nobody");
  await user.click(
    screen.getByRole("radio", { name: "From a garden, nursery or grower" }),
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(bodies).toHaveLength(1);
  });
  expect(bodies[0]).toMatchObject({ provenance_type: "G", collector: null });
});

test("the search keeps its name but shows no label, so it lines up with the toolbar buttons", () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(json({ items: [], total: 0, offset: 0, limit: 100 })),
    ),
  );
  show();
  expect(
    screen.getByRole("searchbox", { name: "Search acquisitions" }),
  ).toBeVisible();
  expect(screen.getByText("Search acquisitions")).toHaveClass("sr-only");
});

test("ACQUISITION-003 row titles cover 0, 1, 2, many and unlabelled items and never say No accession number", async () => {
  const items = [
    {
      ...acquisition,
      id: "acq-0",
      accession_number: null,
      provenance_type: "U",
      received_on: null,
      collector: null,
      collector_number: null,
      material_count: 0,
      material_counts: {},
      material_names: [],
    },
    {
      ...acquisition,
      id: "acq-1-unlabelled",
      accession_number: null,
      provenance_type: "G",
      received_on: { precision: "year", year: 2025 },
      collector: null,
      collector_number: null,
      material_count: 1,
      material_counts: { seed_lot: 1 },
      material_names: ["Gentiana lutea"],
    },
    {
      ...acquisition,
      id: "acq-2-same",
      accession_number: null,
      provenance_type: "G",
      received_on: { precision: "year", year: 2025 },
      collector: null,
      collector_number: null,
      material_count: 2,
      material_counts: { seed_lot: 2 },
      material_names: ["Okra Burgundy", "Okra Burgundy"],
    },
    {
      ...acquisition,
      id: "acq-2-distinct",
      accession_number: null,
      provenance_type: "Z",
      received_on: { precision: "year", year: 2024 },
      collector: null,
      collector_number: null,
      material_count: 2,
      material_counts: { plant: 1, vegetative_lot: 1 },
      material_names: ["Okra Burgundy", "Tomato Roma"],
    },
    {
      ...acquisition,
      id: "acq-many",
      accession_number: null,
      provenance_type: "W",
      received_on: { precision: "year", year: 2023 },
      collector: "J. Botanist",
      collector_number: null,
      material_count: 5,
      material_counts: { plant: 2, seed_lot: 3 },
      material_names: ["Alpine Gentian", "Mountain Thyme"],
    },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) =>
      Promise.resolve(
        json(
          path.startsWith("/api/v1/acquisitions?")
            ? { items, total: items.length, offset: 0, limit: 100 }
            : {},
        ),
      ),
    ),
  );
  show();
  expect(
    await screen.findByRole("link", { name: /Nothing linked yet/ }),
  ).toHaveTextContent("Unknown");
  expect(
    screen.getByRole("link", { name: /Gentiana lutea/ }),
  ).toHaveTextContent("From a garden, nursery or grower · 2025 · 1 seed lot");
  expect(
    screen.getByRole("link", { name: /Okra Burgundy and 1 more/ }),
  ).toHaveTextContent("From a garden, nursery or grower · 2025 · 2 seed lots");
  expect(
    screen.getByRole("link", { name: /Okra Burgundy, Tomato Roma/ }),
  ).toHaveTextContent(
    "Grown from wild material · 2024 · 1 plant, 1 cuttings lot",
  );
  expect(
    screen.getByRole("link", {
      name: /Alpine Gentian, Mountain Thyme and 3 more/,
    }),
  ).toHaveTextContent(
    "Collected in the wild · 2023 · 2 plants, 3 seed lots · J. Botanist",
  );
  expect(screen.queryByText(/No accession number/i)).toBeNull();
});

test("ACQUISITION-003 detail page shows plain origin with small ITF2 note and form links to Settings", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      if (path === "/api/v1/acquisitions/acq-1")
        return Promise.resolve(json({ ...acquisition, materials: [] }));
      return Promise.resolve(json({ next_accession_number: null }));
    }),
  );
  show("acq-1");
  expect(
    await screen.findByRole("heading", { name: "2026-0001" }),
  ).toBeVisible();
  expect(screen.getByText("Origin")).toBeVisible();
  expect(screen.getByText("Collected in the wild")).toBeVisible();
  expect(
    screen.getByText("ITF2 code W, used by botanic gardens"),
  ).toBeVisible();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Edit" }));
  expect(
    await screen.findByRole("link", { name: /Settings/i }),
  ).toHaveAttribute("href", "#/recording-defaults");
});

test("ACQUISITION-003 inherited acquisitions and ProvenanceQuestion use plain origin labels", () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(json({ next_accession_number: null }))),
  );
  render(
    <AuthContext.Provider value={auth}>
      <AcquisitionFact
        acquisition={{
          id: "acq-inh",
          accession_number: null,
          provenance_type: "Z",
          inherited: true,
          source_kind: "seed_lot",
          source_id: "lot-7",
        }}
      />
      <LinkedAcquisition
        kind="plant"
        recordId="plant-7"
        acquisition={{
          id: "acq-inh",
          accession_number: "2026-0009",
          provenance_type: "W",
          inherited: true,
          source_kind: "seed_lot",
          source_id: "lot-7",
        }}
        onChanged={() => undefined}
      />
      <ProvenanceQuestion
        answer="own"
        onAnswer={() => undefined}
        accession={blankAccession()}
        onAccession={() => undefined}
        slots={{}}
      />
    </AuthContext.Provider>,
  );
  expect(
    screen.getByRole("link", { name: "Grown from wild material" }),
  ).toHaveAttribute("href", "#/acquisitions/acq-inh");
  expect(
    screen.getByRole("link", { name: "2026-0009 · Collected in the wild" }),
  ).toHaveAttribute("href", "#/acquisitions/acq-inh");
  expect(screen.queryByText(/No accession number/i)).toBeNull();
  expect(screen.getByLabelText("Origin")).toBeInTheDocument();
  expect(
    screen.getByText(
      /Suggested for this answer: From a garden, nursery or grower\./,
    ),
  ).toBeInTheDocument();
});

test("ACQUISITION-003 creating from a record pre-fills What arrived and handles save, cancel, refusal and focus", async () => {
  const onChanged = vi.fn();
  const onRecordSubmit = vi.fn(
    (event: SyntheticEvent<HTMLFormElement, SubmitEvent>) => {
      event.preventDefault();
    },
  );
  let refuseFirst = true;
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${path}`);
      if (path.startsWith("/api/v1/acquisitions?"))
        return Promise.resolve(
          json({ items: [acquisition], total: 1, offset: 0, limit: 100 }),
        );
      if (path === "/api/v1/acquisitions" && init?.method === "POST")
        return Promise.resolve(
          json({
            ...acquisition,
            id: "acq-new",
            accession_number: null,
            materials: [],
          }),
        );
      if (path === "/api/v1/acquisitions/acq-new" && init?.method === "PUT")
        return Promise.resolve(
          json({
            ...acquisition,
            id: "acq-new",
            accession_number: null,
            materials: [],
          }),
        );
      if (
        path === "/api/v1/acquisitions/acq-new/seed-lots/lot-42" &&
        init?.method === "PUT"
      ) {
        if (refuseFirst) {
          refuseFirst = false;
          return Promise.resolve(
            json(
              {
                detail: {
                  code: "acquisition_on_derived_record",
                  message: "This record shows the acquisition of its parent.",
                },
              },
              409,
            ),
          );
        }
        return Promise.resolve(
          json({ ...acquisition, id: "acq-new", materials: [] }),
        );
      }
      return Promise.resolve(json({ next_accession_number: null }));
    }),
  );

  render(
    <AuthContext.Provider value={auth}>
      <form onSubmit={onRecordSubmit}>
        <label>
          Draft note
          <input type="text" defaultValue="" />
        </label>
        <LinkedAcquisition
          kind="seed_lot"
          recordId="lot-42"
          recordLabel="Okra Burgundy"
          acquisition={null}
          onChanged={onChanged}
        />
      </form>
    </AuthContext.Provider>,
  );

  const user = userEvent.setup();
  const noteInput = screen.getByLabelText("Draft note");
  await user.type(noteInput, "Keep this edit");

  const trigger = screen.getByRole("button", { name: "Link acquisition…" });
  await user.click(trigger);
  expect(
    await screen.findByRole("dialog", { name: "Choose an acquisition" }),
  ).toBeVisible();
  expect(screen.queryByRole("link", { name: "Acquisitions" })).toBeNull();

  // Open New acquisition… and immediately cancel via Escape: no discard prompt, focus returns, draft kept.
  await user.click(screen.getByRole("button", { name: "New acquisition…" }));
  const formDialog = await screen.findByRole("dialog", {
    name: "New acquisition",
  });
  expect(formDialog).toHaveTextContent("Okra Burgundy");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(noteInput).toHaveValue("Keep this edit");
  expect(trigger).toHaveFocus();
  expect(onChanged).not.toHaveBeenCalled();

  // Open again, save with refusal, then retry save and succeed without losing draft note.
  await user.click(trigger);
  await user.click(
    await screen.findByRole("button", { name: "New acquisition…" }),
  );
  await user.click(
    screen.getByRole("radio", { name: "From a garden, nursery or grower" }),
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(onRecordSubmit).not.toHaveBeenCalled();
  expect(noteInput).toHaveValue("Keep this edit");
  expect(
    await screen.findByText(
      /This record shows the acquisition of its parent\./,
    ),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(noteInput).toHaveValue("Keep this edit");
  expect(trigger).toHaveFocus();
  expect(
    calls.filter((call) => call === "POST /api/v1/acquisitions"),
  ).toHaveLength(1);
});

test("ACQUISITION-003 read-only demo hides write controls and Settings links", async () => {
  const demoAuth: AuthContextValue = {
    ...auth,
    state:
      auth.state.status === "authenticated"
        ? {
            ...auth.state,
            session: { ...auth.state.session, demo_readonly: true },
          }
        : auth.state,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) =>
      Promise.resolve(
        json(
          path === "/api/v1/application-settings"
            ? { accession_template: "{year}-{seq:04}" }
            : { items: [acquisition], total: 1, offset: 0, limit: 100 },
        ),
      ),
    ),
  );
  render(
    <AuthContext.Provider value={demoAuth}>
      <AcquisitionsScreen />
    </AuthContext.Provider>,
  );
  expect(await screen.findByRole("link", { name: /2026-0001/ })).toBeVisible();
  expect(screen.getByText("{year}-{seq:04}")).toBeVisible();
  expect(screen.queryByRole("button", { name: "New acquisition" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Change in Settings" })).toBeNull();
});

test("ACQUISITION-003 derived records without an inherited acquisition cannot create one", () => {
  render(
    <AuthContext.Provider value={auth}>
      <LinkedAcquisition
        kind="seed_lot"
        recordId="derived-lot"
        acquisition={null}
        derived
        onChanged={() => undefined}
      />
    </AuthContext.Provider>,
  );
  expect(screen.getByText(/cannot have its own acquisition/)).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /link acquisition/i }),
  ).toBeNull();
});

test("ACQUISITION-003 linking an existing acquisition does not submit the record form", async () => {
  const onRecordSubmit = vi.fn();
  const onChanged = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      if (path.startsWith("/api/v1/acquisitions?"))
        return Promise.resolve(
          json({ items: [acquisition], total: 1, offset: 0, limit: 100 }),
        );
      return Promise.resolve(json(acquisition));
    }),
  );
  render(
    <AuthContext.Provider value={auth}>
      <form onSubmit={onRecordSubmit}>
        <label>
          Draft note
          <input defaultValue="Keep this edit" />
        </label>
        <LinkedAcquisition
          kind="seed_lot"
          recordId="lot-42"
          acquisition={{
            id: "acq-1",
            accession_number: "2026-0001",
            provenance_type: "W",
            inherited: false,
          }}
          onChanged={onChanged}
        />
      </form>
    </AuthContext.Provider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Change…" }));
  await user.click(await screen.findByRole("button", { name: "Link" }));
  await waitFor(() => {
    expect(onChanged).toHaveBeenCalledOnce();
  });
  expect(onRecordSubmit).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Draft note")).toHaveValue("Keep this edit");
});

test("ACQUISITION-003 confirms leaving an edited acquisition for Settings", async () => {
  const requestDeparture = vi.fn<(proceed: () => void) => void>();
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      if (path.startsWith("/api/v1/acquisitions?"))
        return Promise.resolve(
          json({ items: [], total: 0, offset: 0, limit: 100 }),
        );
      return Promise.resolve(json({ next_accession_number: null }));
    }),
  );
  render(
    <AuthContext.Provider value={auth}>
      <form>
        <label>
          Draft note
          <input defaultValue="Keep this edit" />
        </label>
        <LinkedAcquisition
          kind="seed_lot"
          recordId="lot-42"
          acquisition={null}
          onChanged={() => undefined}
          requestDeparture={requestDeparture}
        />
      </form>
    </AuthContext.Provider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Link acquisition…" }));
  await user.click(
    await screen.findByRole("button", { name: "New acquisition…" }),
  );
  await user.click(
    screen.getByRole("radio", { name: "From a garden, nursery or grower" }),
  );
  await user.click(screen.getByText("Accession number and notes"));
  await user.click(
    screen.getByRole("link", { name: "set a template in Settings" }),
  );
  await answerDiscard(user, "keep");
  expect(requestDeparture).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog", { name: "New acquisition" })).toBeVisible();
  expect(screen.getByLabelText("Draft note")).toHaveValue("Keep this edit");
  await user.click(
    screen.getByRole("link", { name: "set a template in Settings" }),
  );
  await answerDiscard(user, "discard");
  expect(requestDeparture).toHaveBeenCalledOnce();
  requestDeparture.mock.calls[0][0]();
  expect(window.location.hash).toBe("#/recording-defaults");
});
