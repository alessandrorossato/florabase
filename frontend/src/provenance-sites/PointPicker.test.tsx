import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("../maps/basemap", () => ({
  addBasemap: vi.fn(() => Promise.resolve()),
}));
const requestCurrentPosition = vi.hoisted(() => vi.fn());
vi.mock("../field-capture/geolocation", () => ({ requestCurrentPosition }));

import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { mapRuntimeConfig } from "../provenance-map/config";
import { PointPicker } from "./PointPicker";

let auth: AuthContextValue;

function Harness({ start = ["", "", ""] }: { start?: string[] }) {
  const [[latitude, longitude, accuracy], set] = useState(start);
  return (
    <AuthContext.Provider value={auth}>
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
    </AuthContext.Provider>
  );
}

beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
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
    /Point: 20\.0+, 0\.0+, within about \d+ km/,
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

test("choosing a town moves the map there without placing a point", async () => {
  const asked: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      asked.push(path);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            items: path.includes("palermo")
              ? [
                  {
                    name: "Palermo",
                    region: "Sicily",
                    country_code: "IT",
                    latitude: 38.1158,
                    longitude: 13.3614,
                    population: 668405,
                  },
                ]
              : [],
            attribution: "GeoNames, CC BY 4.0",
          }),
        ),
      );
    }),
  );
  render(<Harness />);
  const search = await screen.findByRole("searchbox", {
    name: "Go to a town",
  });
  expect(screen.getByText("Town list: GeoNames, CC BY 4.0")).toBeVisible();
  await userEvent.type(search, "palermo");
  await userEvent.click(
    await screen.findByRole("button", { name: "Palermo Sicily, Italy" }),
  );
  expect(asked).toEqual(["/api/v1/towns", "/api/v1/towns?q=palermo"]);
  expect(search).toHaveValue("");
  expect(screen.queryByTitle("Drag to move the point")).not.toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Place at the centre" }),
  );
  expect(screen.getByText(/^Point:/)).toHaveTextContent(
    /Point: 38\.11\d+, 13\.36\d+, within about 5 km/,
  );

  await userEvent.type(search, "zzzz");
  expect(await screen.findByText(/No town with this name/)).toBeVisible();
});

test("without a town list the search is not offered", async () => {
  const fetched = vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify({ items: [], attribution: null })),
    ),
  );
  vi.stubGlobal("fetch", fetched);
  render(<Harness />);
  await waitFor(() => {
    expect(fetched).toHaveBeenCalled();
  });
  expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  expect(
    screen.getByRole("region", { name: "Map to place the point" }),
  ).toBeVisible();
});

test("a failed town search is forgotten when the text is cleared", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) =>
      Promise.resolve(
        path.includes("?q=")
          ? new Response("{}", { status: 500 })
          : new Response(JSON.stringify({ items: [], attribution: "Towns" })),
      ),
    ),
  );
  render(<Harness />);
  const search = await screen.findByRole("searchbox", { name: "Go to a town" });
  await userEvent.type(search, "palermo");
  expect(await screen.findByText(/town search is unavailable/)).toBeVisible();
  await userEvent.clear(search);
  expect(
    screen.queryByText(/town search is unavailable/),
  ).not.toBeInTheDocument();
});
