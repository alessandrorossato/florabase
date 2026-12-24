import { answerDiscard, clickOutside } from "../test/discard";
import { expectInvalidField } from "../components/form/formTestHelpers";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { listLocations, type LocationResponse } from "../locations/api";
import { localDay } from "../schedule/calendar";
import { acquireTestAuth } from "../test/auth";
import {
  createMove,
  listMoves,
  previewMove,
  type MovePreview,
  type MoveResult,
} from "./api";
import { ReadOnlyLocationField } from "./LocationField";
import { MoveDialog } from "./MoveDialog";
import { MoveHistoryCard } from "./MoveHistoryCard";

vi.mock("../locations/api", () => ({ listLocations: vi.fn() }));
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  createMove: vi.fn(),
  listMoves: vi.fn(),
  previewMove: vi.fn(),
}));

let auth: AuthContextValue;
beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
  vi.mocked(listLocations).mockResolvedValue([
    {
      id: "bench",
      display_path: "Greenhouse → Bench",
      retired_at: null,
      usage_scopes: ["vegetative_lots", "plants"],
    },
    {
      id: "drawer",
      display_path: "Cabinet → Drawer",
      retired_at: null,
      usage_scopes: ["seed_lots"],
    },
  ] as LocationResponse[]);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const preview: MovePreview = {
  target_location_id: "bench",
  target_location: "Greenhouse → Bench",
  target_updated_at: "2026-11-01T00:00:00Z",
  selected_count: 1,
  move_count: 1,
  unchanged_count: 0,
  can_apply: true,
  rows: [
    {
      kind: "vegetative_lot",
      id: "lot",
      label: "Fig cuttings",
      current_location_id: "terrace",
      current_location: "Terrace",
      updated_at: "2026-11-02T00:00:00Z",
      status: "move",
      code: null,
      message: null,
    },
  ],
};
const result: MoveResult = {
  batch_id: "batch",
  moved_count: 1,
  unchanged_count: 0,
  results: [
    {
      kind: "vegetative_lot",
      id: "lot",
      label: "Fig cuttings",
      status: "moved",
      from_location: { id: "terrace", display_path: "Terrace" },
      to_location: { id: "bench", display_path: "Greenhouse → Bench" },
      updated_at: "2026-11-03T00:00:00Z",
    },
  ],
};

test("a single-record Move is dated, carries its reason and shows the result before Done", async () => {
  vi.mocked(previewMove).mockResolvedValue(preview);
  vi.mocked(createMove).mockResolvedValue(result);
  const done = vi.fn();
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <MoveDialog
        targets={[{ kind: "vegetative_lot", id: "lot" }]}
        onDone={done}
      />
    </AuthContext.Provider>,
  );
  const dialog = screen.getByRole("dialog", { name: "Move to location" });
  expect(dialog).toHaveTextContent("Move this cuttings lot");
  await user.click(
    await within(dialog).findByRole("combobox", { name: "Target Location" }),
  );
  // Only Locations supporting the record kind are offered.
  expect(
    within(dialog).queryByRole("option", { name: "Cabinet → Drawer" }),
  ).not.toBeInTheDocument();
  await user.click(
    within(dialog).getByRole("option", { name: "Greenhouse → Bench" }),
  );
  await user.type(
    within(dialog).getByRole("textbox", { name: "Reason" }),
    "Rooted, moved to bench",
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Preview move" }),
  );
  expect(previewMove).toHaveBeenCalledWith(
    [{ kind: "vegetative_lot", id: "lot" }],
    "bench",
    "csrf",
    auth.capability,
    expect.any(AbortSignal),
  );
  expect(
    await within(dialog).findByText("Terrace →", { exact: false }),
  ).toBeVisible();
  await user.click(
    within(dialog).getByRole("button", { name: "Apply move (1)" }),
  );
  const [year, month, day] = localDay().split("-").map(Number);
  expect(createMove).toHaveBeenCalledWith(
    preview,
    { precision: "day", year, month, day },
    "Rooted, moved to bench",
    "csrf",
    auth.capability,
  );
  const summary = await within(dialog).findByRole("region", {
    name: "Move result",
  });
  expect(summary).toHaveTextContent("1 moved");
  expect(summary).toHaveTextContent("Moved");
  expect(done).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "Done" }));
  expect(done).toHaveBeenCalledWith(result);
});

test("Cancel closes without a result and never calls the server", async () => {
  const cancel = vi.fn();
  const done = vi.fn();
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <MoveDialog
        targets={[{ kind: "plant", id: "plant" }]}
        onDone={done}
        onCancel={cancel}
      />
    </AuthContext.Provider>,
  );
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(cancel).toHaveBeenCalledOnce();
  expect(done).not.toHaveBeenCalled();
  expect(previewMove).not.toHaveBeenCalled();
  expect(createMove).not.toHaveBeenCalled();
});

test("history lists dated moves with reasons and states when recording started", async () => {
  vi.mocked(listMoves).mockResolvedValue({
    recorded_since: "2026-11-29T10:00:00Z",
    items: [
      {
        id: "m2",
        source: "movement",
        occurred_on: { precision: "month", year: 2026, month: 11 },
        from_location: { id: "terrace", display_path: "Terrace" },
        to_location: { id: "bench", display_path: "Greenhouse → Bench" },
        reason: "Moved for winter",
        created_at: "2026-11-29T11:00:00Z",
        created_by: null,
      },
    ],
  });
  const request = vi.fn();
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <MoveHistoryCard
        kind="seed_lot"
        recordId="seed"
        onRequestMove={request}
      />
    </AuthContext.Provider>,
  );
  const card = screen.getByRole("region", { name: "Moves" });
  expect(await within(card).findByText("Moved for winter")).toBeVisible();
  expect(card).toHaveTextContent("Terrace → Greenhouse → Bench");
  expect(card).toHaveTextContent(/Moves before .* were not recorded\./);
  expect(listMoves).toHaveBeenCalledWith(
    "seed_lot",
    "seed",
    auth.capability,
    expect.any(AbortSignal),
  );
  await user.click(within(card).getByRole("button", { name: "Move…" }));
  expect(request).toHaveBeenCalledOnce();
});

test("empty history names the start of recording", async () => {
  vi.mocked(listMoves).mockResolvedValue({
    recorded_since: "2026-11-29T10:00:00Z",
    items: [],
  });
  render(
    <AuthContext.Provider value={auth}>
      <MoveHistoryCard kind="harvest_inventory" recordId="inventory" />
    </AuthContext.Provider>,
  );
  expect(await screen.findByText(/^No moves recorded since /)).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Move…" }),
  ).not.toBeInTheDocument();
});

test("the edit-form location is read-only until a warned correction is opened", async () => {
  const move = vi.fn();
  function Harness() {
    const [correcting, setCorrecting] = useState(false);
    return (
      <>
        <ReadOnlyLocationField
          label="Storage location"
          displayLabel="Cabinet → Drawer"
          onMove={move}
          correcting={correcting}
          onCorrectingChange={setCorrecting}
        >
          <label>
            Picker
            <input />
          </label>
        </ReadOnlyLocationField>
        <output aria-label="Correcting">{String(correcting)}</output>
      </>
    );
  }
  const user = userEvent.setup();
  render(<Harness />);
  expect(screen.getByText("Cabinet → Drawer")).toBeVisible();
  expect(screen.queryByLabelText("Picker")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Move…" }));
  expect(move).toHaveBeenCalledOnce();
  await user.click(screen.getByText("Correct location without history"));
  expect(screen.getByRole("note")).toHaveTextContent(
    "the location is overwritten and no move is recorded",
  );
  expect(screen.getByLabelText("Picker")).toBeVisible();
  expect(screen.getByLabelText("Correcting")).toHaveTextContent("true");
});

test("a move without a complete date marks the date and sends nothing", async () => {
  vi.mocked(previewMove).mockResolvedValue(preview);
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <MoveDialog
        targets={[{ kind: "vegetative_lot", id: "lot" }]}
        onDone={vi.fn()}
      />
    </AuthContext.Provider>,
  );
  const target = await screen.findByRole("combobox", {
    name: "Target Location",
  });
  await user.click(screen.getByRole("button", { name: "Preview move" }));
  await expectInvalidField(target, "Enter a value.");
  expect(previewMove).not.toHaveBeenCalled();
  await user.click(target);
  await user.click(screen.getByRole("option", { name: "Greenhouse → Bench" }));
  await user.click(screen.getByRole("button", { name: "Preview move" }));
  await user.click(screen.getByRole("radio", { name: "Another date" }));
  await user.click(
    await screen.findByRole("button", { name: "Apply move (1)" }),
  );
  const date = screen.getByRole("group", { name: /When did it happen/ });
  expect(date).toHaveAttribute("data-field", "occurred_on");
  expect(date).toHaveAccessibleDescription(/date/i);
  expect(date).toContainElement(document.activeElement as HTMLElement);
  expect(createMove).not.toHaveBeenCalled();
});

test("a half-filled Move asks before it closes", async () => {
  const cancel = vi.fn();
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <MoveDialog
        targets={[{ kind: "plant", id: "plant" }]}
        onDone={vi.fn()}
        onCancel={cancel}
      />
    </AuthContext.Provider>,
  );
  const dialog = screen.getByRole("dialog");
  await user.type(await screen.findByLabelText("Reason"), "More light");
  clickOutside(dialog);
  await answerDiscard(user, "keep");
  expect(cancel).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  await answerDiscard(user, "discard");
  expect(cancel).toHaveBeenCalledOnce();
});
