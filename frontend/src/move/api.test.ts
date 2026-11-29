import { afterEach, expect, test, vi } from "vitest";
import { acquireTestAuth } from "../test/auth";
import {
  createMove,
  listMoves,
  locationEdit,
  previewMove,
  type MovePreview,
} from "./api";

afterEach(() => {
  vi.restoreAllMocks();
});

function requestBody(init?: RequestInit): unknown {
  if (typeof init?.body !== "string") throw new Error("Expected JSON body");
  return JSON.parse(init.body) as unknown;
}

test("Move requests send typed targets, preview versions, the date and a trimmed reason", async () => {
  const { capability } = await acquireTestAuth();
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() =>
      Promise.resolve(
        new Response("{}", { headers: { "Content-Type": "application/json" } }),
      ),
    );
  await previewMove(
    [{ kind: "vegetative_lot", id: "lot" }],
    "bench",
    "csrf",
    capability,
  );
  expect(fetch.mock.calls[0][0]).toBe("/api/v1/moves/preview");
  expect(new Headers(fetch.mock.calls[0][1]?.headers).get("X-CSRF-Token")).toBe(
    "csrf",
  );
  expect(requestBody(fetch.mock.calls[0][1])).toEqual({
    targets: [{ kind: "vegetative_lot", id: "lot" }],
    to_location_id: "bench",
  });
  const preview = {
    target_location_id: "bench",
    target_updated_at: "2026-11-01T00:00:00Z",
    rows: [
      {
        kind: "vegetative_lot",
        id: "lot",
        updated_at: "2026-11-02T00:00:00Z",
        label: "Fig cuttings",
        status: "move",
      },
    ],
  } as MovePreview;
  const date = { precision: "month" as const, year: 2026, month: 11 };
  await createMove(preview, date, "  Moved for winter  ", "csrf", capability);
  expect(fetch.mock.calls[1][0]).toBe("/api/v1/moves");
  expect(requestBody(fetch.mock.calls[1][1])).toEqual({
    to_location_id: "bench",
    expected_target_updated_at: "2026-11-01T00:00:00Z",
    occurred_on: date,
    reason: "Moved for winter",
    targets: [
      {
        kind: "vegetative_lot",
        id: "lot",
        expected_updated_at: "2026-11-02T00:00:00Z",
      },
    ],
  });
  await createMove(preview, date, "   ", "csrf", capability);
  expect(requestBody(fetch.mock.calls[2][1])).toMatchObject({ reason: null });
  await listMoves("plant_group", "group", capability);
  expect(fetch.mock.calls[3][0]).toBe("/api/v1/plant-groups/group/moves");
  await listMoves("harvest_inventory", "inv", capability);
  expect(fetch.mock.calls[4][0]).toBe("/api/v1/harvest-inventory/inv/moves");
});

test("an edit without a correction leaves the Location out so the server keeps it", () => {
  const body = { label: "Packet", location_id: "stale" };
  expect(locationEdit(body, false)).toEqual({
    label: "Packet",
    location_correction: false,
  });
  expect(locationEdit(body, false)).not.toHaveProperty("location_id");
  expect(locationEdit({ ...body, location_id: null }, true)).toEqual({
    label: "Packet",
    location_id: null,
    location_correction: true,
  });
  expect(body).toEqual({ label: "Packet", location_id: "stale" });
});
