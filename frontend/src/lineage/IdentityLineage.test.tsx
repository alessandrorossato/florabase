import type { ReactElement } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { ApiError, requestJson } from "../auth/api";
import { acquireTestAuth } from "../test/auth";
import { IdentityLineage } from "./IdentityLineage";
import { LineageHome } from "./LineageHome";
import {
  buildForest,
  recordedLines,
  type GraphNode,
  type IdentityLineageGraph,
} from "./identityForest";

let auth: AuthContextValue;
function renderWithAuth(ui: ReactElement) {
  return render(<AuthContext.Provider value={auth}>{ui}</AuthContext.Provider>);
}
beforeEach(async () => {
  auth = (await acquireTestAuth()).auth;
});

vi.mock("../auth/api", async (original) => ({
  ...(await original<typeof import("../auth/api")>()),
  requestJson: vi.fn(),
}));
const request = vi.mocked(requestJson);

const basil = { id: "basil", display_label: "Ocimum basilicum" };
const other = { id: "thai", display_label: "Ocimum thyrsiflorum" };

function node(
  kind: GraphNode["record"]["kind"],
  id: string,
  extra: {
    lifecycle?: string;
    in_identity?: boolean;
    origin?: GraphNode["origin"];
    photo?: GraphNode["photo"];
  } = {},
): GraphNode {
  const {
    lifecycle = "active",
    in_identity = true,
    origin = null,
    photo = null,
  } = extra;
  const identity = in_identity ? basil : other;
  const record = (
    kind === "sowing" || kind === "propagation_attempt"
      ? { kind, id, label: id, lifecycle }
      : { kind, id, label: id, lifecycle, botanical_identity: identity }
  ) as GraphNode["record"];
  return {
    record,
    origin,
    harvest_conversion: null,
    descendant_count: 0,
    in_identity,
    photo,
  };
}
const edge = (
  parent: GraphNode,
  child: GraphNode,
  role: "seed" | "pollen" | null = null,
): IdentityLineageGraph["edges"][number] => ({
  parent_kind: parent.record.kind,
  parent_id: parent.record.id,
  child_kind: child.record.kind,
  child_id: child.record.id,
  role,
});

const packet = node("seed_lot", "Packet A", { origin: "purchased" });
const sowing = node("sowing", "Packet A sowing", { lifecycle: "completed" });
const mother = node("plant", "Mother plant", { lifecycle: "dead" });
const nextLot = node("seed_lot", "Own seed");
const gift = node("plant", "Gifted plant", { origin: "gift_exchange" });
const foreign = node("plant", "Thai mother", { in_identity: false });
const crossLot = node("seed_lot", "Seed from Thai mother");

function graph(
  overrides: Partial<IdentityLineageGraph> = {},
): IdentityLineageGraph {
  return {
    botanical_identity: basil,
    total: 6,
    limit: 500,
    truncated: false,
    nodes: [packet, sowing, mother, nextLot, gift, crossLot, foreign],
    edges: [
      edge(packet, sowing),
      edge(sowing, mother),
      edge(mother, nextLot),
      edge(foreign, crossLot),
    ],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test("forest keeps independent records apart and starts lines at recorded roots", () => {
  const forest = buildForest(graph());
  expect(forest.roots.map((root) => root.record.id)).toEqual([
    "Packet A",
    // A foreign parent starts its own line after the identity's own starts.
    "Thai mother",
  ]);
  expect(forest.independent.map((item) => item.record.id)).toEqual([
    "Gifted plant",
  ]);
  expect(
    forest.children.get("sowing:Packet A sowing")?.map((c) => c.record.id),
  ).toEqual(["Mother plant"]);
});

test("forest still shows records caught in a cycle", () => {
  const a = node("plant", "A");
  const b = node("seed_lot", "B");
  const forest = buildForest(
    graph({ nodes: [a, b], edges: [edge(a, b), edge(b, a)], total: 2 }),
  );
  expect(forest.roots.map((root) => root.record.id)).toEqual(["A"]);
  expect(forest.independent).toEqual([]);
});

test("each line is complete, and a selfed plant is one relationship", () => {
  const left = node("plant", "Left");
  const right = node("plant", "Right");
  const shared = node("seed_lot", "Shared");
  const selfed = node("seed_lot", "Selfed");
  const forest = buildForest(
    graph({
      nodes: [left, right, shared, selfed],
      edges: [
        edge(left, shared, "seed"),
        edge(right, shared, "pollen"),
        edge(left, selfed, "seed"),
        edge(left, selfed, "pollen"),
      ],
    }),
  );
  expect(
    recordedLines(forest).map((line) => line.nodes.map((n) => n.record.id)),
  ).toEqual([
    ["Left", "Shared", "Selfed"],
    ["Right", "Shared"],
  ]);
  expect(forest.parents.get("seed_lot:Selfed")).toEqual([
    { node: left, roles: ["seed", "pollen"] },
  ]);
});

test("one recorded line is shown at a time with the selected item described", async () => {
  request.mockResolvedValue(graph());
  renderWithAuth(<IdentityLineage identityId="basil" />);
  const lineageTitle = await screen.findByRole("heading", {
    name: "Ocimum basilicum",
  });
  expect(lineageTitle.querySelector(".scientific-name")).toHaveTextContent(
    "Ocimum basilicum",
  );
  expect(request).toHaveBeenCalledWith(
    "/api/v1/lineage/identities/basil/graph",
    expect.anything(),
  );
  expect(
    screen.getByText("6 items · 2 recorded lines · 1 on their own"),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open identity" })).toHaveAttribute(
    "href",
    "#/identities/basil",
  );

  // The first line opens on its root, nested as recorded.
  const line = screen.getByRole("group", { name: "Packet A" });
  expect(
    within(line)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label")),
  ).toEqual([
    "Packet A, Seed lot",
    "Packet A sowing, Sowing",
    "Mother plant, Plant, Dead",
    "Own seed, Seed lot",
  ]);
  // The status is a visible word, not only a colour or a label.
  expect(within(line).getByText("Dead")).toBeInTheDocument();
  const selected = screen.getByRole("region", { name: "Selected item" });
  expect(selected).toHaveTextContent(
    "Purchased. Independently acquired; no earlier collection item.",
  );

  await userEvent.click(
    within(line).getByRole("button", { name: /^Mother plant/ }),
  );
  expect(selected).toHaveTextContent("Packet A sowing: grown into this");
  expect(selected).toHaveTextContent("Source recorded on this plant");
  expect(
    within(selected).getByRole("link", {
      name: "Explore ancestry from Mother plant",
    }),
  ).toHaveAttribute("href", "#/lineage/plant/Mother plant");
  expect(
    within(selected).getByRole("link", { name: "Open Mother plant" }),
  ).toHaveAttribute("href", "#/plants/Mother plant");
});

test("other identities are marked and unrelated items stay on their own", async () => {
  request.mockResolvedValue(graph());
  renderWithAuth(<IdentityLineage identityId="basil" />);
  const lines = await screen.findByRole("list", { name: "Recorded lines" });
  await userEvent.click(
    within(lines).getByRole("button", { name: /Thai mother/ }),
  );
  const thai = within(
    screen.getByRole("group", { name: "Thai mother" }),
  ).getByRole("button", { name: "Thai mother, Plant, Outside this identity" });
  expect(thai).toHaveAttribute("data-outside", "true");
  expect(
    screen.getByRole("region", { name: "Selected item" }),
  ).toHaveTextContent("Outside this identity: Ocimum thyrsiflorum");

  await userEvent.click(
    within(lines).getByRole("button", { name: /On their own/ }),
  );
  const alone = screen.getByRole("group", { name: "On their own" });
  expect(alone).toHaveTextContent(
    "No relationship was recorded for these items.",
  );
  expect(within(alone).getAllByRole("button")).toHaveLength(1);
  expect(
    screen.getByRole("link", { name: "Open Gifted plant" }),
  ).toHaveAttribute("href", "#/plants/Gifted plant");
});

test("a record with two recorded parents is in both lines and names each parent", async () => {
  const left = node("plant", "Left");
  const right = node("plant", "Right");
  const shared = node("seed_lot", "Shared");
  request.mockResolvedValue(
    graph({
      total: 3,
      nodes: [left, right, shared],
      edges: [edge(left, shared, "seed"), edge(right, shared, "pollen")],
    }),
  );
  renderWithAuth(<IdentityLineage identityId="basil" />);
  await userEvent.click(
    await screen.findByRole("button", { name: "Shared, Seed lot, 2 parents" }),
  );
  const parents = screen.getByRole("list", { name: "Recorded parents" });
  expect(parents).toHaveTextContent("Left: produced this");
  expect(parents).toHaveTextContent("Right: pollen parent");
  // Following a parent into its own line keeps keyboard focus on it.
  await userEvent.click(within(parents).getByRole("button", { name: "Right" }));
  expect(screen.getByRole("group", { name: "Right" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Right, Plant" })).toHaveFocus();
});

test("a record reached twice in one line is drawn once and referenced after", async () => {
  const start = node("plant", "Start");
  const left = node("seed_lot", "Left");
  const right = node("seed_lot", "Right");
  const shared = node("seed_lot", "Shared");
  request.mockResolvedValue(
    graph({
      total: 4,
      nodes: [start, left, right, shared],
      edges: [
        edge(start, left),
        edge(start, right),
        edge(left, shared, "seed"),
        edge(right, shared, "pollen"),
      ],
    }),
  );
  renderWithAuth(<IdentityLineage identityId="basil" />);
  await screen.findByRole("group", { name: "Start" });
  expect(
    screen
      .getAllByRole("button", { name: /^Shared/ })
      .map((button) => button.getAttribute("aria-label")),
  ).toEqual([
    "Shared, Seed lot, 2 parents",
    "Shared, Seed lot, Also shown in this line, 2 parents",
  ]);
});

test("a species photo is never presented as the item's own", async () => {
  const thumbnail_url = "/api/v1/media-assets/a/thumbnail";
  request.mockResolvedValue(
    graph({
      total: 2,
      nodes: [
        node("plant", "Own", { photo: { thumbnail_url, source: "record" } }),
        node("plant", "Borrowed", {
          photo: { thumbnail_url, source: "identity_cover" },
        }),
      ],
      edges: [],
    }),
  );
  renderWithAuth(<IdentityLineage identityId="basil" />);
  expect(
    await screen.findByRole("button", { name: "Own, Plant" }),
  ).toBeInTheDocument();
  const selected = screen.getByRole("region", { name: "Selected item" });
  expect(selected).not.toHaveTextContent("Species photo");
  await userEvent.click(
    screen.getByRole("button", { name: "Borrowed, Plant, Species photo" }),
  );
  expect(selected).toHaveTextContent("Species photo");
});

test("truncated, empty, missing and failed graphs say so", async () => {
  request.mockResolvedValueOnce(
    graph({ total: 900, limit: 500, truncated: true }),
  );
  renderWithAuth(<IdentityLineage identityId="basil" />);
  expect(
    await screen.findByText(
      "Showing the first 500 of 900 items. Open an item’s ancestry to follow the rest.",
    ),
  ).toBeInTheDocument();
  cleanup();

  request.mockResolvedValueOnce(graph({ total: 0, nodes: [], edges: [] }));
  renderWithAuth(<IdentityLineage identityId="basil" />);
  expect(
    await screen.findByText("No items use this identity yet."),
  ).toBeInTheDocument();
  cleanup();

  request.mockRejectedValueOnce(new ApiError(404));
  renderWithAuth(<IdentityLineage identityId="nope" />);
  expect(
    await screen.findByText("This botanical identity was not found."),
  ).toBeInTheDocument();
  cleanup();

  request
    .mockRejectedValueOnce(new ApiError(500))
    .mockResolvedValueOnce(graph());
  renderWithAuth(<IdentityLineage identityId="basil" />);
  await userEvent.click(
    await screen.findByRole("button", { name: "Retry lineage" }),
  );
  const lineageTitle = await screen.findByRole("heading", {
    name: "Ocimum basilicum",
  });
  expect(lineageTitle.querySelector(".scientific-name")).toHaveTextContent(
    "Ocimum basilicum",
  );
});

test("lineage home searches identities and lineage records and links to their views", async () => {
  request.mockResolvedValue({
    query: "basil",
    total: 2,
    offset: 0,
    limit: 8,
    groups: [
      {
        kind: "plant",
        total: 1,
        items: [
          {
            kind: "plant",
            id: "p1",
            title: "Windowsill basil",
            context: "Ocimum basilicum",
            href: "#/plants/p1",
          },
        ],
      },
      {
        kind: "botanical_identity",
        total: 1,
        items: [
          {
            kind: "botanical_identity",
            id: "basil",
            title: "Ocimum basilicum",
            context: "Basil",
            href: "#/identities/basil",
          },
        ],
      },
      { kind: "seed_lot", total: 0, items: [] },
    ],
  });
  renderWithAuth(<LineageHome />);
  // Before a search the stage lists the collection's identities instead.
  expect(
    screen.getByRole("heading", {
      name: "Botanical identities in the collection",
    }),
  ).toBeInTheDocument();
  await userEvent.type(
    screen.getByLabelText("Find an identity or item"),
    "basil",
  );
  expect(
    await screen.findByRole("link", { name: "Ocimum basilicum" }),
  ).toHaveAttribute("href", "#/lineage/identity/basil");
  expect(
    screen.getByRole("link", { name: "Windowsill basil" }),
  ).toHaveAttribute("href", "#/lineage/plant/p1");
  expect(
    screen.queryByRole("heading", { name: "Seed lot items" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
  ).toEqual(["Botanical identities", "Plant items"]);
  const [path] = request.mock.calls[request.mock.calls.length - 1];
  expect(path).toBe(
    "/api/v1/search?q=basil&limit=8&kind=botanical_identity&kind=plant&kind=plant_group&kind=seed_lot&kind=sowing",
  );
});
