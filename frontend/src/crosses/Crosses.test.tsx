import { answerDiscard, clickOutside } from "../test/discard";
import { expectInvalidField } from "../components/form/formTestHelpers";
import { ApiError } from "../auth/api";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import {
  listPlantGroups,
  listPlants,
  type PlantGroupResponse,
  type PlantResponse,
} from "../plants/api";
import { acquireTestAuth } from "../test/auth";
import {
  createCross,
  getPedigree,
  listCrosses,
  listExternalParents,
  updateCross,
  type Cross,
  type ExternalParent,
  type Pedigree,
} from "./api";
import { CrossDialog } from "./CrossDialog";
import { CrossesCard } from "./CrossesCard";
import { PedigreePanel } from "./PedigreePanel";

vi.mock("../plants/api", () => ({
  listPlants: vi.fn(),
  listPlantGroups: vi.fn(),
}));
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  createCross: vi.fn(),
  getPedigree: vi.fn(),
  listCrosses: vi.fn(),
  listExternalParents: vi.fn(),
  updateCross: vi.fn(),
}));

let auth: AuthContextValue;

const sampleCross: Cross = {
  id: "cross-1",
  code: "2026-07",
  seed_parent: {
    kind: "plant",
    id: "plant-seed",
    label: "Mother Hoya",
    lifecycle: "active",
    botanical_identity: { id: "id-1", display_label: "Hoya carnosa" },
  },
  pollen_kind: "plant",
  pollen_parent: {
    kind: "plant",
    id: "plant-pollen",
    label: "Father Hoya",
    lifecycle: "active",
    botanical_identity: { id: "id-2", display_label: "Hoya pubicalyx" },
  },
  external_parent: null,
  occurred_on: { precision: "day", year: 2026, month: 6, day: 15 },
  status: "pollinated",
  notes: "Hand pollinated at dusk",
  seed_lots: [],
  created_at: "2026-06-15T10:00:00Z",
  updated_at: "2026-06-15T10:00:00Z",
};

beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf-cross" })).auth;
  vi.mocked(listPlants).mockResolvedValue([
    {
      id: "plant-seed",
      label: "Mother Hoya",
      lifecycle: "active",
      botanical_identity: { id: "id-1", display_label: "Hoya carnosa" },
    },
    {
      id: "plant-pollen",
      label: "Father Hoya",
      lifecycle: "active",
      botanical_identity: { id: "id-2", display_label: "Hoya pubicalyx" },
    },
    {
      id: "plant-reversed",
      label: "Reversed Hoya",
      lifecycle: "reversed",
      botanical_identity: { id: "id-1", display_label: "Hoya carnosa" },
    },
  ] as PlantResponse[]);
  vi.mocked(listPlantGroups).mockResolvedValue([
    {
      id: "group-pollen",
      label: "Bench group A",
      lifecycle: "active",
      botanical_identity: { id: "id-2", display_label: "Hoya pubicalyx" },
    },
  ] as PlantGroupResponse[]);
  vi.mocked(listExternalParents).mockResolvedValue([
    {
      id: "ext-1",
      name: "Hoya 'Splash'",
      botanical_identity: null,
      notes: null,
      created_at: "2026-06-01T00:00:00Z",
      updated_at: "2026-06-01T00:00:00Z",
    },
  ] as ExternalParent[]);
  vi.mocked(createCross).mockResolvedValue(sampleCross);
  vi.mocked(updateCross).mockResolvedValue({ ...sampleCross, status: "set" });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("CrossDialog filters out seed parent and historical records and submits plant pollen payload", async () => {
  const done = vi.fn();
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <CrossDialog
        seedParent={{ kind: "plant", id: "plant-seed", label: "Mother Hoya" }}
        onDone={done}
        onCancel={vi.fn()}
      />
    </AuthContext.Provider>,
  );

  const picker = await screen.findByRole("combobox", { name: "Pollen Plant" });
  await user.click(picker);
  expect(
    screen.queryByRole("option", { name: /Mother Hoya/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("option", { name: /Reversed Hoya/ }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: /Father Hoya/ }));

  await user.type(screen.getByLabelText("Cross code"), "2026-07");
  await user.type(
    screen.getByLabelText("Method notes"),
    "Hand pollinated at dusk",
  );
  await user.click(screen.getByRole("button", { name: "Record cross" }));

  await waitFor(() => {
    expect(done).toHaveBeenCalledWith(sampleCross);
  });
  expect(createCross).toHaveBeenCalledWith(
    expect.objectContaining({
      seed_parent: { kind: "plant", id: "plant-seed" },
      pollen: { kind: "plant", id: "plant-pollen" },
      code: "2026-07",
      notes: "Hand pollinated at dusk",
      status: "pollinated",
    }),
    "csrf-cross",
    auth.capability,
  );
});

test("CrossDialog supports plant_group, external reuse/create, open, unknown and self pollen kinds", async () => {
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <CrossDialog
        seedParent={{ kind: "plant", id: "plant-seed", label: "Mother Hoya" }}
        onDone={vi.fn()}
        onCancel={vi.fn()}
      />
    </AuthContext.Provider>,
  );
  await screen.findByRole("combobox", { name: "Pollen Plant" });

  // Plant group pollen
  await user.click(screen.getByLabelText("Plant group"));
  const groupPicker = screen.getByRole("combobox", {
    name: "Pollen Plant group",
  });
  await user.click(groupPicker);
  await user.click(screen.getByRole("option", { name: /Bench group A/ }));
  await user.click(screen.getByRole("button", { name: "Record cross" }));
  await waitFor(() => {
    expect(createCross).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pollen: { kind: "plant_group", id: "group-pollen" },
      }),
      "csrf-cross",
      auth.capability,
    );
  });

  // External parent reusing an existing name (case-insensitive)
  await user.click(screen.getByLabelText("External parent"));
  const extInput = screen.getByLabelText("Clone or cultivar name");
  await user.type(extInput, "hoya 'splash'");
  await waitFor(() => {
    expect(listExternalParents).toHaveBeenCalled();
  });
  await user.click(screen.getByRole("button", { name: "Record cross" }));
  await waitFor(() => {
    expect(createCross).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pollen: { kind: "external", external_parent_id: "ext-1" },
      }),
      "csrf-cross",
      auth.capability,
    );
  });

  // External parent with a brand new name
  await user.clear(extInput);
  await user.type(extInput, "Hoya 'New Clone'");
  await user.click(screen.getByRole("button", { name: "Record cross" }));
  await waitFor(() => {
    expect(createCross).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pollen: {
          kind: "external",
          external_parent: { name: "Hoya 'New Clone'" },
        },
      }),
      "csrf-cross",
      auth.capability,
    );
  });

  // Open, unknown, self
  for (const [label, kind] of [
    ["Open pollinated", "open"],
    ["Unknown", "unknown"],
    ["Self", "self"],
  ] as const) {
    await user.click(screen.getByLabelText(label));
    if (kind === "self") {
      expect(
        screen.getByText(/Pollen from the seed parent itself/),
      ).toBeInTheDocument();
    }
    await user.click(screen.getByRole("button", { name: "Record cross" }));
    await waitFor(() => {
      expect(createCross).toHaveBeenLastCalledWith(
        expect.objectContaining({ pollen: { kind } }),
        "csrf-cross",
        auth.capability,
      );
    });
  }
});

test("PedigreePanel renders both parents, leaves, repeated ancestor note, truncation and generations select", async () => {
  const user = userEvent.setup();
  const pedigree: Pedigree = {
    subject: "plant:offspring",
    generations: 4,
    truncated: true,
    members: [
      {
        key: "plant:offspring",
        record: {
          kind: "plant",
          id: "offspring",
          label: "F1 Seedling",
          lifecycle: "active",
          botanical_identity: { id: "id-1", display_label: "Hoya hybrid" },
        },
      },
      {
        key: "plant:mother",
        record: {
          kind: "plant",
          id: "mother",
          label: "Mother Hoya",
          lifecycle: "active",
          botanical_identity: { id: "id-1", display_label: "Hoya carnosa" },
        },
      },
      {
        key: "plant:father",
        record: {
          kind: "plant",
          id: "father",
          label: "Father Hoya",
          lifecycle: "active",
          botanical_identity: { id: "id-2", display_label: "Hoya pubicalyx" },
        },
      },
      {
        key: "plant:grandparent",
        record: {
          kind: "plant",
          id: "grandparent",
          label: "Shared Ancestor",
          lifecycle: "active",
          botanical_identity: { id: "id-1", display_label: "Hoya carnosa" },
        },
      },
    ],
    links: [
      {
        child: "plant:offspring",
        parent: "plant:mother",
        role: "seed",
        generation: 1,
        via_cross: {
          id: "cross-1",
          code: "2026-07",
          pollen_kind: "plant",
          occurred_on: { precision: "day", year: 2026, month: 6, day: 15 },
          status: "harvested",
          pollen_parent: null,
          external_parent: null,
        },
        via_seed_lot: {
          kind: "seed_lot",
          id: "lot-1",
          label: "Lot F1",
          lifecycle: "active",
          botanical_identity: { id: "id-1", display_label: "Hoya hybrid" },
        },
        via_vegetative_lot: null,
        leaf: null,
      },
      {
        child: "plant:offspring",
        parent: "plant:father",
        role: "pollen",
        generation: 1,
        via_cross: null,
        via_seed_lot: null,
        via_vegetative_lot: null,
        leaf: null,
      },
      {
        child: "plant:mother",
        parent: "plant:grandparent",
        role: "seed",
        generation: 2,
        via_cross: null,
        via_seed_lot: null,
        via_vegetative_lot: null,
        leaf: null,
      },
      {
        child: "plant:mother",
        parent: null,
        role: "pollen",
        generation: 2,
        via_cross: null,
        via_seed_lot: null,
        via_vegetative_lot: null,
        leaf: {
          kind: "external",
          label: "Hoya 'Splash'",
          external_parent: {
            id: "ext-1",
            name: "Hoya 'Splash'",
            botanical_identity: null,
          },
        },
      },
      {
        child: "plant:father",
        parent: "plant:grandparent",
        role: "seed",
        generation: 2,
        via_cross: null,
        via_seed_lot: null,
        via_vegetative_lot: null,
        leaf: null,
      },
    ],
  };
  vi.mocked(getPedigree).mockResolvedValue(pedigree);

  render(
    <AuthContext.Provider value={auth}>
      <PedigreePanel endpoint="plants" id="offspring" />
    </AuthContext.Provider>,
  );

  const tree = await screen.findByRole("list", { name: "Pedigree tree" });
  expect(within(tree).getByText("F1 Seedling")).toBeInTheDocument();
  expect(within(tree).getByText("Mother Hoya")).toBeInTheDocument();
  expect(within(tree).getByText("Father Hoya")).toBeInTheDocument();
  expect(within(tree).getByText("Hoya 'Splash'")).toBeInTheDocument();
  expect(
    within(tree).getByText("Shown above; see its parents there."),
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      "Older generations are recorded. Choose more generations to see them.",
    ),
  ).toBeInTheDocument();

  await user.selectOptions(screen.getByLabelText("Generations"), "6");
  await waitFor(() => {
    expect(getPedigree).toHaveBeenLastCalledWith(
      "plants",
      "offspring",
      6,
      auth.capability,
      expect.any(AbortSignal),
    );
  });
});

test("CrossesCard lists crosses and allows manual status changes", async () => {
  const user = userEvent.setup();
  vi.mocked(listCrosses).mockResolvedValue({
    items: [sampleCross],
    total: 1,
    limit: 100,
    offset: 0,
  });

  render(
    <AuthContext.Provider value={auth}>
      <CrossesCard kind="plant" recordId="plant-seed" canWrite />
    </AuthContext.Provider>,
  );

  expect(await screen.findByText("2026-07")).toBeInTheDocument();
  expect(screen.getByText(/Seed parent/)).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Status"), "set");
  await waitFor(() => {
    expect(updateCross).toHaveBeenCalledWith(
      sampleCross,
      { status: "set" },
      "csrf-cross",
      auth.capability,
    );
  });
});

test("CrossDialog asks for the pollen parent and shows a used code next to it", async () => {
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <CrossDialog
        seedParent={{ kind: "plant", id: "plant-seed", label: "Mother Hoya" }}
        onDone={vi.fn()}
        onCancel={vi.fn()}
      />
    </AuthContext.Provider>,
  );
  const picker = await screen.findByRole("combobox", { name: "Pollen Plant" });
  await user.click(screen.getByRole("button", { name: "Record cross" }));
  await expectInvalidField(picker, "Enter a value.");
  expect(createCross).not.toHaveBeenCalled();

  await user.click(
    screen.getByRole("radio", {
      name: "External parent",
    }),
  );
  const name = screen.getByLabelText("Clone or cultivar name");
  await user.click(screen.getByRole("button", { name: "Record cross" }));
  await expectInvalidField(name, "Enter a value.");
  await user.type(name, "Hoya 'Lisa'");
  await user.type(screen.getByLabelText("Cross code"), "2026-07");
  vi.mocked(createCross).mockRejectedValueOnce(
    new ApiError(409, null, {
      detail: {
        code: "cross_code_taken",
        message: "Another cross already uses this code",
      },
    }),
  );
  await user.click(screen.getByRole("button", { name: "Record cross" }));
  await expectInvalidField(
    screen.getByLabelText("Cross code"),
    "Another cross already uses this code",
  );
});

test("CrossDialog closes on a click outside and asks once something changed", async () => {
  const user = userEvent.setup();
  const onCancel = vi.fn();
  render(
    <AuthContext.Provider value={auth}>
      <CrossDialog
        seedParent={{ kind: "plant", id: "plant-seed", label: "Mother Hoya" }}
        onDone={vi.fn()}
        onCancel={onCancel}
      />
    </AuthContext.Provider>,
  );
  await screen.findByRole("combobox", { name: "Pollen Plant" });
  const dialog = screen.getByRole("dialog");
  clickOutside(dialog);
  expect(onCancel).toHaveBeenCalledOnce();
  await user.type(screen.getByLabelText("Cross code"), "2026-07");
  clickOutside(dialog);
  await answerDiscard(user, "keep");
  expect(onCancel).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "discard");
  expect(onCancel).toHaveBeenCalledTimes(2);
});
