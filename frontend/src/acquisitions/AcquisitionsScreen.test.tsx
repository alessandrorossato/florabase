import { answerDiscard, clickOutside } from "../test/discard";
import { expectInvalidField } from "../components/form/formTestHelpers";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { AcquisitionsScreen } from "./AcquisitionsScreen";
import { ChooseAcquisitionDialog } from "./LinkedAcquisition";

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

test("ACQUISITION-001 the directory lists accessions with their ITF2 type and filters by type", async () => {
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
  const link = await screen.findByRole("link", { name: /2026-0001/ });
  expect(link).toHaveAttribute("href", "#/acquisitions/acq-1");
  expect(link).toHaveTextContent("W · Wild-collected");
  expect(link).toHaveTextContent("A. Collector · AC 12 · 1 linked");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /^Filters/ }));
  await user.selectOptions(screen.getByLabelText("ITF2 provenance"), "G");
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
  await user.click(screen.getByRole("option", { name: /2026-0001 · W/ }));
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
      name: "No acquisitions recorded yet",
    }),
  ).toBeVisible();
  const user = userEvent.setup();
  const ctaButtons = screen.getAllByRole("button", {
    name: "New acquisition",
  });
  expect(ctaButtons.length).toBeGreaterThanOrEqual(2);
  await user.click(ctaButtons[ctaButtons.length - 1]);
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
  expect(
    await screen.findByText("Accession numbers are typed by hand."),
  ).toBeVisible();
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
