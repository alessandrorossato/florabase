import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("../maps/basemap", () => ({
  addBasemap: vi.fn(() => Promise.resolve()),
}));
const requestCurrentPosition = vi.hoisted(() => vi.fn());
vi.mock("../field-capture/geolocation", () => ({ requestCurrentPosition }));

import { mapRuntimeConfig } from "../provenance-map/config";
import { PointPicker } from "./PointPicker";

function Harness({ start = ["", "", ""] }: { start?: string[] }) {
  const [[latitude, longitude, accuracy], set] = useState(start);
  return (
    <>
      <PointPicker
        latitude={latitude}
        longitude={longitude}
        accuracy={accuracy}
        disabled={false}
        onPick={(point) => {
          set([
            point.latitude,
            point.longitude,
            point.accuracyM === null ? "" : String(point.accuracyM),
          ]);
        }}
        onClear={() => {
          set(["", "", ""]);
        }}
      />
      <button
        type="button"
        onClick={() => {
          set(["38.1", "13.3", ""]);
        }}
      >
        Type
      </button>
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  mapRuntimeConfig.onlineConfigured = false;
  requestCurrentPosition.mockReset();
  vi.unstubAllGlobals();
});

test("places a point, says it is approximate, and clears it", async () => {
  render(<Harness />);
  expect(screen.getByText(/You can also save without one/)).toBeVisible();
  expect(screen.getByText(/placed here is approximate/)).toBeVisible();
  expect(
    screen.queryByRole("checkbox", { name: "Detailed online map" }),
  ).not.toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Place at the centre" }),
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    /Point: 20\.0+, 0\.0+, within about \d+ m/,
  );
  expect(screen.getByTitle("Drag to move the point")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Clear point" }));
  expect(screen.queryByTitle("Drag to move the point")).not.toBeInTheDocument();
});

test("a tap on the map places the point and typed coordinates move the pin", async () => {
  render(<Harness />);
  await userEvent.click(
    screen.getByRole("region", { name: "Map to place the point" }),
  );
  expect(screen.getByRole("status")).toHaveTextContent(/^Point: /);
  await userEvent.click(screen.getByRole("button", { name: "Type" }));
  expect(screen.getByRole("status")).toHaveTextContent("Point: 38.1, 13.3");
  expect(screen.getAllByTitle("Drag to move the point")).toHaveLength(1);
});

test("the detailed map is asked for once and then remembered", async () => {
  mapRuntimeConfig.onlineConfigured = true;
  const first = render(<Harness />);
  const toggle = screen.getByRole("checkbox", { name: "Detailed online map" });
  expect(toggle).not.toBeChecked();
  await userEvent.click(toggle);
  expect(screen.getByText(/tells its provider which area/)).toBeVisible();
  first.unmount();
  render(<Harness />);
  expect(
    screen.getByRole("checkbox", { name: "Detailed online map" }),
  ).toBeChecked();
});

test("the device position fills the point, and a refusal explains itself", async () => {
  requestCurrentPosition
    .mockResolvedValueOnce({ status: "denied" })
    .mockResolvedValueOnce({
      status: "ready",
      fix: { latitude: "38.016000", longitude: "13.366000", accuracyM: 12 },
    });
  render(<Harness />);
  const locate = screen.getByRole("button", { name: "Use my position" });
  await userEvent.click(locate);
  expect(await screen.findByText(/Location access is off/)).toBeVisible();
  await userEvent.click(locate);
  await waitFor(() => {
    expect(screen.getByRole("status")).toHaveTextContent(
      "Point: 38.016000, 13.366000, within about 12 m",
    );
  });
});
