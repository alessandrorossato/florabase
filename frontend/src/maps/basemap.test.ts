import {
  map as createMap,
  marker as createMarker,
  type Map as LeafletMap,
} from "leaflet";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  applyMapRuntimeConfig,
  resetMapRuntimeConfig,
} from "../provenance-map/config";
import {
  SATELLITE_HIDE_ZOOM,
  SATELLITE_RETRY_DELAY,
  SATELLITE_TILE_URL,
  addBasemap,
  decodeLine,
  reliefOpacity,
} from "./basemap";
import lines from "./data/basemap-50m.json";
import { getMapStyle, resetMapStyleForTests, setMapStyle } from "./mapStyle";

let container: HTMLElement;
let map: LeafletMap;
beforeEach(() => {
  window.localStorage.clear();
  resetMapRuntimeConfig();
  resetMapStyleForTests();
  container = document.createElement("div");
  document.body.append(container);
  Object.defineProperty(container, "clientWidth", { value: 800 });
  Object.defineProperty(container, "clientHeight", { value: 600 });
  map = createMap(container, { zoomAnimation: false }).setView([45, 10], 4);
});
afterEach(() => {
  map.remove();
  container.remove();
  vi.restoreAllMocks();
  window.localStorage.clear();
  resetMapRuntimeConfig();
  resetMapStyleForTests();
});
const names = () =>
  [...container.querySelectorAll(".basemap-name")].map(
    (name) => name.textContent,
  );

test("lines decode from differences and stay inside the Web Mercator world", () => {
  expect(decodeLine([1200, 4550, -50, 25], 100)).toEqual([
    [45.5, 12],
    [45.75, 11.5],
  ]);
  expect(decodeLine([0, -9000], 100)[0][0]).toBeCloseTo(-85.0511, 3);
});

test("bundled lines are complete and inside the world", () => {
  for (const group of [lines.land, lines.lakes, lines.rivers, lines.borders]) {
    expect(group.length).toBeGreaterThan(100);
    for (const line of group)
      for (const [latitude, longitude] of decodeLine(
        line,
        lines.unitsPerDegree,
      )) {
        expect(Math.abs(latitude)).toBeLessThanOrEqual(85.06);
        expect(Math.abs(longitude)).toBeLessThanOrEqual(180.01);
      }
  }
});

test("the relief is full to zoom 4 and gone once it would only be a blur", () => {
  expect(reliefOpacity(2)).toBe(1);
  expect(reliefOpacity(4)).toBe(1);
  expect(reliefOpacity(5)).toBeLessThan(1);
  expect(reliefOpacity(5)).toBeGreaterThan(reliefOpacity(6));
  expect(reliefOpacity(7)).toBe(0);
});

test("draws relief, land, water and borders without any external request", async () => {
  await addBasemap(map, new AbortController().signal);
  const relief = container.querySelector("img.basemap-relief");
  expect(relief?.getAttribute("src")).not.toMatch(/^https?:/);
  expect(relief).toHaveAttribute("alt", "");
  for (const part of ["land", "coast", "lake", "river", "border"])
    expect(container.querySelector(`path.basemap-${part}`)).not.toBeNull();
  expect(container.textContent).toContain("Natural Earth");
});

test("country names appear with the zoom, are decoration and leave when they stop helping", async () => {
  await addBasemap(map, new AbortController().signal);
  expect(names()).toContain("Italy");
  expect(
    container.querySelector(".basemap-name")?.closest("[aria-hidden=true]"),
  ).not.toBeNull();
  expect(container.querySelector(".basemap-name[tabindex]")).toBeNull();
  map.setZoom(2, { animate: false });
  expect(names()).toEqual([]);
  map.setZoom(9, { animate: false });
  expect(names()).toEqual([]);
});

test("without the relief image the plain map stays", async () => {
  await addBasemap(map, new AbortController().signal);
  container
    .querySelector("img.basemap-relief")
    ?.dispatchEvent(new Event("error"));
  expect(container.querySelector("img.basemap-relief")).toBeNull();
  expect(container.querySelector("path.basemap-land")).not.toBeNull();
});

test("a map closed while the lines load is left alone", async () => {
  const closing = new AbortController();
  const pending = addBasemap(map, closing.signal);
  closing.abort();
  await pending;
  expect(container.querySelector("path.basemap-land")).toBeNull();
});

test("switches between Plain, Relief and Satellite in place without rebuilding the map", async () => {
  const pin = createMarker([45, 10]).bindPopup("Site A").addTo(map);
  pin.openPopup();
  const basemap = await addBasemap(map, new AbortController().signal);

  expect(container.dataset.basemapStyle).toBe("relief");
  expect(container.querySelector("img.basemap-relief")).not.toBeNull();
  expect(
    container.querySelector(".leaflet-basemap-satellite-pane img.leaflet-tile"),
  ).toBeNull();
  expect(container.textContent).not.toContain("NASA Global Imagery Browse");

  basemap.setStyle("plain");
  expect(container.dataset.basemapStyle).toBe("plain");
  expect(container.querySelector("img.basemap-relief")).toBeNull();
  expect(
    container.querySelector(".leaflet-basemap-satellite-pane img.leaflet-tile"),
  ).toBeNull();
  expect(container.textContent).not.toContain("NASA Global Imagery Browse");

  basemap.setStyle("satellite");
  expect(container.dataset.basemapStyle).toBe("satellite");
  expect(container.querySelector("img.basemap-relief")).toBeNull();
  const tiles = [
    ...container.querySelectorAll<HTMLImageElement>(
      ".leaflet-basemap-satellite-pane img.leaflet-tile",
    ),
  ];
  expect(tiles.length).toBeGreaterThan(0);
  expect(tiles[0]?.getAttribute("src")).toMatch(
    /^https:\/\/gibs\.earthdata\.nasa\.gov\/wmts\/epsg3857\/best\/BlueMarble_ShadedRelief_Bathymetry\/default\/GoogleMapsCompatible_Level8\/\d+\/\d+\/\d+\.jpeg$/,
  );
  expect(SATELLITE_TILE_URL).toContain("{z}/{y}/{x}.jpeg");
  expect(container.textContent).toContain(
    "Imagery: NASA Global Imagery Browse Services (GIBS)",
  );

  // Place, zoom and open popup stayed intact.
  expect(map.getZoom()).toBe(4);
  expect(map.getCenter().lat).toBeCloseTo(45, 1);
  expect(map.getCenter().lng).toBeCloseTo(10, 1);
  expect(pin.isPopupOpen()).toBe(true);

  basemap.setStyle("relief");
  expect(container.dataset.basemapStyle).toBe("relief");
  expect(
    container.querySelector(".leaflet-basemap-satellite-pane img.leaflet-tile"),
  ).toBeNull();
  expect(container.textContent).not.toContain("NASA Global Imagery Browse");
});

test("hides satellite imagery at zoom 11+ and restores it when zooming back out", async () => {
  const statuses: string[] = [];
  const basemap = await addBasemap(map, new AbortController().signal, {
    onSatelliteStatus: (status) => {
      statuses.push(status);
    },
  });
  basemap.setStyle("satellite");
  expect(container.dataset.basemapStyle).toBe("satellite");

  map.setZoom(SATELLITE_HIDE_ZOOM, { animate: false });
  expect(statuses).toEqual(["zoomed-in"]);
  expect(container.dataset.basemapStyle).toBe("plain");
  expect(
    container.querySelector(".leaflet-basemap-satellite-pane img.leaflet-tile"),
  ).toBeNull();
  expect(container.textContent).not.toContain("NASA Global Imagery Browse");

  map.setZoom(10, { animate: false });
  expect(statuses).toEqual(["zoomed-in", "ok"]);
  expect(container.dataset.basemapStyle).toBe("satellite");
  expect(
    container.querySelector(".leaflet-basemap-satellite-pane img.leaflet-tile"),
  ).not.toBeNull();
});

// The first error of a tile only schedules another try.
const failForGood = (tile: Element) => {
  tile.dispatchEvent(new Event("error"));
  tile.dispatchEvent(new Event("error"));
};

test("a network change that fails every tile once is retried without a message", async () => {
  const statuses: string[] = [];
  setMapStyle("satellite");
  await addBasemap(map, new AbortController().signal, {
    onSatelliteStatus: (status) => {
      statuses.push(status);
    },
  });
  const tiles = [
    ...container.querySelectorAll<HTMLImageElement>(
      ".leaflet-basemap-satellite-pane img.leaflet-tile",
    ),
  ];
  vi.useFakeTimers();
  try {
    const requests = tiles.map((tile) => vi.spyOn(tile, "setAttribute"));
    for (const tile of tiles) tile.dispatchEvent(new Event("error"));
    expect(container.dataset.basemapStyle).toBe("satellite");
    vi.advanceTimersByTime(SATELLITE_RETRY_DELAY);
    tiles.forEach((tile, index) => {
      expect(requests[index]).toHaveBeenCalledWith("src", tile.src);
      tile.dispatchEvent(new Event("load"));
    });
    expect(statuses).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test("one failed satellite tile does not show an error; several fall back to plain and recover", async () => {
  const statuses: string[] = [];
  setMapStyle("satellite");
  const basemap = await addBasemap(map, new AbortController().signal, {
    onSatelliteStatus: (status) => {
      statuses.push(status);
    },
  });
  const tiles = [
    ...container.querySelectorAll<HTMLImageElement>(
      ".leaflet-basemap-satellite-pane img.leaflet-tile",
    ),
  ];
  expect(tiles.length).toBeGreaterThanOrEqual(2);

  // Single tile error must not trigger unavailable notice.
  failForGood(tiles[0]);
  expect(statuses).toEqual([]);
  expect(container.dataset.basemapStyle).toBe("satellite");

  // Second tile error triggers fallback to plain while keeping saved preference.
  failForGood(tiles[1]);
  expect(statuses).toEqual(["unavailable"]);
  expect(container.dataset.basemapStyle).toBe("plain");
  expect(
    container.querySelector(".leaflet-basemap-satellite-pane img.leaflet-tile"),
  ).toBeNull();
  expect(getMapStyle()).toBe("satellite");

  // Manual retry recovers.
  basemap.retrySatellite();
  expect(statuses).toEqual(["unavailable", "ok"]);
  expect(container.dataset.basemapStyle).toBe("satellite");
  expect(
    container.querySelector(".leaflet-basemap-satellite-pane img.leaflet-tile"),
  ).not.toBeNull();
});

test("choosing Satellite again after a failure clears the unavailable status", async () => {
  const statuses: string[] = [];
  setMapStyle("satellite");
  await addBasemap(map, new AbortController().signal, {
    onSatelliteStatus: (status) => {
      statuses.push(status);
    },
  });
  for (const tile of [
    ...container.querySelectorAll(
      ".leaflet-basemap-satellite-pane img.leaflet-tile",
    ),
  ].slice(0, 2))
    failForGood(tile);
  expect(statuses).toEqual(["unavailable"]);

  setMapStyle("satellite");
  expect(container.dataset.basemapStyle).toBe("satellite");
  expect(statuses).toEqual(["unavailable", "ok"]);
});

test("satellite requests do not tell NASA the address of the installation", async () => {
  setMapStyle("satellite");
  await addBasemap(map, new AbortController().signal);
  const tile = container.querySelector<HTMLImageElement>(
    ".leaflet-basemap-satellite-pane img.leaflet-tile",
  );
  expect(tile?.referrerPolicy).toBe("no-referrer");
});

test("falls back gently when offline and recovers when the connection returns", async () => {
  const onLineSpy = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const statuses: string[] = [];
  setMapStyle("satellite");
  await addBasemap(map, new AbortController().signal, {
    onSatelliteStatus: (status) => {
      statuses.push(status);
    },
  });

  expect(statuses).toEqual(["unavailable"]);
  expect(container.dataset.basemapStyle).toBe("plain");
  expect(
    container.querySelector(".leaflet-basemap-satellite-pane img.leaflet-tile"),
  ).toBeNull();

  onLineSpy.mockReturnValue(true);
  window.dispatchEvent(new Event("online"));
  expect(statuses).toEqual(["unavailable", "ok"]);
  expect(container.dataset.basemapStyle).toBe("satellite");
  expect(
    container.querySelector(".leaflet-basemap-satellite-pane img.leaflet-tile"),
  ).not.toBeNull();
});

test("respects mapSatelliteEnabled: false and cleans up layers and attribution on remove", async () => {
  applyMapRuntimeConfig({ mapSatelliteEnabled: false });
  const basemap = await addBasemap(map, new AbortController().signal);
  basemap.setStyle("satellite");
  expect(container.dataset.basemapStyle).toBe("relief");
  expect(
    container.querySelector(".leaflet-basemap-satellite-pane img.leaflet-tile"),
  ).toBeNull();
  expect(container.textContent).not.toContain("NASA Global Imagery Browse");

  basemap.remove();
  expect(container.classList.contains("has-basemap")).toBe(false);
  expect(container.dataset.basemapStyle).toBeUndefined();
  expect(container.querySelector("path.basemap-land")).toBeNull();
  expect(container.textContent).not.toContain("Natural Earth");
});
