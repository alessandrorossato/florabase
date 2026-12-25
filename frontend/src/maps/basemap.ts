import {
  divIcon,
  imageOverlay,
  layerGroup,
  marker,
  polygon,
  polyline,
  tileLayer,
  type ImageOverlay,
  type LatLngTuple,
  type Layer,
  type Map as LeafletMap,
  type TileEvent,
  type TileLayer,
} from "leaflet";
import { activeLocale } from "../i18n";
import { mapRuntimeConfig } from "../provenance-map/config";
import reliefUrl from "./data/relief.webp";
import { getMapStyle, subscribeMapStyle, type MapStyle } from "./mapStyle";
import "./basemap.css";

/** [ISO 3166-1 code, latitude, longitude, first zoom that has room for the name] */
type CountryLabel = [string, number, number, number];

export interface BasemapLines {
  unitsPerDegree: number;
  land: number[][];
  lakes: number[][];
  rivers: number[][];
  borders: number[][];
  labels: CountryLabel[];
}

/** "zoomed-in": healthy, but closer than the imagery goes, so the plain map is showing. */
export type SatelliteStatus = "ok" | "unavailable" | "zoomed-in";

export interface AddBasemapOptions {
  /** Initial style; defaults to the shared preference. */
  style?: MapStyle;
  /** Follow shared preference updates (default true when `style` is omitted). */
  followPreference?: boolean;
  /** Called whenever satellite imagery availability changes. */
  onSatelliteStatus?: (status: SatelliteStatus) => void;
}

export interface BasemapController {
  setStyle(style: MapStyle): void;
  retrySatellite(): void;
  remove(): void;
}

// Leaflet's square world; the relief image and GIBS Web Mercator matrix set share this projection.
const MERCATOR_LIMIT = 85.0511287798;
const WORLD: [LatLngTuple, LatLngTuple] = [
  [-MERCATOR_LIMIT, -180],
  [MERCATOR_LIMIT, 180],
];

/** NASA Blue Marble with shaded relief and bathymetry, Web Mercator Level 8 (about 500 m). */
export const SATELLITE_TILE_URL =
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg";
export const SATELLITE_MAX_NATIVE_ZOOM = 8;
/** Past zoom 10 enlarged Level 8 tiles are only a blur, so the plain map takes over. */
export const SATELLITE_HIDE_ZOOM = 11;
/** Several failed tiles trigger the fallback notice; a single transient failure does not. */
export const SATELLITE_ERROR_THRESHOLD = 2;
/** A phone changing network fails every tile in flight, so each gets one more try first. */
export const SATELLITE_RETRY_DELAY = 1500;

export const NATURAL_EARTH_ATTRIBUTION =
  'Context: <a href="https://www.naturalearthdata.com/">Natural Earth</a> · 1:50m, public domain';
export const SATELLITE_ATTRIBUTION =
  'Imagery: <a href="https://www.earthdata.nasa.gov/gibs" rel="noopener noreferrer" target="_blank">NASA Global Imagery Browse Services (GIBS)</a>';

/** Lines are stored as a first point and differences, longitude before latitude. */
export function decodeLine(line: number[], unitsPerDegree: number) {
  const points: LatLngTuple[] = [];
  let x = 0;
  let y = 0;
  for (let index = 0; index + 1 < line.length; index += 2) {
    x += line[index];
    y += line[index + 1];
    const latitude = y / unitsPerDegree;
    points.push([
      Math.max(-MERCATOR_LIMIT, Math.min(MERCATOR_LIMIT, latitude)),
      x / unitsPerDegree,
    ]);
  }
  return points;
}

/** The relief is sharp to zoom 4; past that it gives way to the plain map before it blurs. */
export function reliefOpacity(zoom: number): number {
  return zoom <= 4 ? 1 : Math.max(0, 1 - (zoom - 4) * 0.35);
}

// A separate static chunk: only a page that shows a map loads it.
async function loadLines(): Promise<BasemapLines> {
  const data = (await import("./data/basemap-50m.json")).default;
  return data as unknown as BasemapLines;
}

function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && !navigator.onLine;
}

/**
 * The shared background of every Leaflet map: Plain, Relief (default, offline), or
 * optional online Satellite (NASA GIBS). Changing style updates panes and layers in place
 * without rebuilding the map. The promise rejects only when the bundled lines fail to load.
 */
export async function addBasemap(
  map: LeafletMap,
  signal: AbortSignal,
  options?: AddBasemapOptions,
): Promise<BasemapController> {
  const container = map.getContainer();
  const followPreference =
    options?.followPreference ?? options?.style === undefined;
  let requestedStyle: MapStyle = options?.style ?? getMapStyle();
  let removed = signal.aborted;
  let reliefFailed = false;
  let reliefLayer: ImageOverlay | null = null;
  let satelliteLayer: TileLayer | null = null;
  let satelliteAttributionAdded = false;
  let naturalEarthAttributionAdded = false;
  let satelliteUnavailable = false;
  let lastReportedStatus: SatelliteStatus = "ok";
  const failedTiles = new Set<HTMLImageElement>();
  const tileRetries = new Map<HTMLImageElement, number>();
  const forgetTiles = () => {
    failedTiles.clear();
    for (const timer of tileRetries.values()) window.clearTimeout(timer);
    tileRetries.clear();
  };
  const vectorLayers: Layer[] = [];
  let namesLayer: ReturnType<typeof layerGroup> | null = null;
  let placeNamesHandler: (() => void) | null = null;

  const reportSatelliteStatus = (status: SatelliteStatus) => {
    if (status === lastReportedStatus) return;
    lastReportedStatus = status;
    options?.onSatelliteStatus?.(status);
  };

  if (removed) {
    return {
      setStyle: () => undefined,
      retrySatellite: () => undefined,
      remove: () => undefined,
    };
  }

  container.classList.add("has-basemap");
  // Below every tile, grid and marker layer (Leaflet's tiles start at 200).
  const ensurePane = (name: string, zIndex: number) => {
    const element = map.getPane(name) ?? map.createPane(name);
    element.style.zIndex = String(zIndex);
    element.style.pointerEvents = "none";
    return element;
  };
  ensurePane("basemap-land", 140);
  const reliefPane = ensurePane("basemap-relief", 145);
  ensurePane("basemap-satellite", 146);
  ensurePane("basemap-lines", 150);
  const namesPane = ensurePane("basemap-names", 160);
  namesPane.setAttribute("aria-hidden", "true");

  const syncSatelliteAttribution = (active: boolean) => {
    if (active && !satelliteAttributionAdded) {
      map.attributionControl.addAttribution(SATELLITE_ATTRIBUTION);
      satelliteAttributionAdded = true;
    } else if (!active && satelliteAttributionAdded) {
      map.attributionControl.removeAttribution(SATELLITE_ATTRIBUTION);
      satelliteAttributionAdded = false;
    }
  };

  const detachRelief = () => {
    if (reliefLayer) {
      reliefLayer.remove();
      reliefLayer = null;
    }
  };

  const attachRelief = () => {
    if (reliefFailed || reliefLayer) return;
    const layer = imageOverlay(reliefUrl, WORLD, {
      pane: "basemap-relief",
      className: "basemap-relief",
      interactive: false,
      alt: "",
    });
    layer.on("error", () => {
      reliefFailed = true;
      if (reliefLayer === layer) {
        layer.remove();
        reliefLayer = null;
      }
    });
    layer.addTo(map);
    reliefLayer = layer;
  };

  const detachSatellite = () => {
    forgetTiles();
    if (satelliteLayer) {
      satelliteLayer.remove();
      satelliteLayer = null;
    }
    syncSatelliteAttribution(false);
  };

  const markSatelliteUnavailable = () => {
    satelliteUnavailable = true;
    detachSatellite();
    container.dataset.basemapStyle = "plain";
    reportSatelliteStatus("unavailable");
  };

  const attachSatellite = () => {
    if (satelliteLayer) return;
    forgetTiles();
    const layer = tileLayer(SATELLITE_TILE_URL, {
      pane: "basemap-satellite",
      maxNativeZoom: SATELLITE_MAX_NATIVE_ZOOM,
      maxZoom: 19,
      minZoom: 0,
      noWrap: true,
      bounds: WORLD,
      className: "basemap-satellite-tile",
      // NASA has no use for the address of this installation.
      referrerPolicy: "no-referrer",
    });
    layer.on("tileerror", (event: TileEvent) => {
      if (removed || satelliteLayer !== layer) return;
      const { tile } = event;
      if (!(tile instanceof HTMLImageElement)) return;
      if (!tileRetries.has(tile)) {
        tileRetries.set(
          tile,
          window.setTimeout(() => {
            tile.setAttribute("src", tile.src);
          }, SATELLITE_RETRY_DELAY),
        );
        return;
      }
      failedTiles.add(tile);
      if (failedTiles.size >= SATELLITE_ERROR_THRESHOLD) {
        markSatelliteUnavailable();
      }
    });
    const clearTile = (event: TileEvent) => {
      if (event.tile instanceof HTMLImageElement) {
        failedTiles.delete(event.tile);
        window.clearTimeout(tileRetries.get(event.tile));
        tileRetries.delete(event.tile);
      }
    };
    layer.on("tileload", clearTile);
    layer.on("tileunload", clearTile);
    layer.addTo(map);
    satelliteLayer = layer;
    syncSatelliteAttribution(true);
  };

  const applyStyle = () => {
    if (removed) return;
    const style =
      requestedStyle === "satellite" && !mapRuntimeConfig.satelliteEnabled
        ? "relief"
        : requestedStyle;

    if (style !== "satellite") {
      satelliteUnavailable = false;
      detachSatellite();
      reportSatelliteStatus("ok");
    }

    if (style === "relief") {
      attachRelief();
      reliefPane.style.opacity = String(reliefOpacity(map.getZoom()));
      container.dataset.basemapStyle = "relief";
      return;
    }

    detachRelief();

    if (style === "plain") {
      container.dataset.basemapStyle = "plain";
      return;
    }

    // Satellite style: show NASA GIBS below zoom 11 when online and healthy;
    // otherwise fall back cleanly to the plain map underneath.
    if (isBrowserOffline()) {
      markSatelliteUnavailable();
      return;
    }
    if (satelliteUnavailable) {
      detachSatellite();
      container.dataset.basemapStyle = "plain";
      return;
    }
    if (map.getZoom() >= SATELLITE_HIDE_ZOOM) {
      detachSatellite();
      reportSatelliteStatus("zoomed-in");
      container.dataset.basemapStyle = "plain";
      return;
    }

    // Also after a new choice or a changed setting, which start again without the retry button.
    reportSatelliteStatus("ok");
    attachSatellite();
    container.dataset.basemapStyle = "satellite";
  };

  const handleZoom = () => {
    if (removed) return;
    applyStyle();
  };

  const handleOnline = () => {
    if (removed) return;
    if (requestedStyle === "satellite" && satelliteUnavailable) {
      satelliteUnavailable = false;
      forgetTiles();
      applyStyle();
    }
  };

  const handleOffline = () => {
    if (removed) return;
    if (requestedStyle === "satellite" && mapRuntimeConfig.satelliteEnabled) {
      markSatelliteUnavailable();
    }
  };

  const setStyle = (next: MapStyle) => {
    if (removed) return;
    requestedStyle = next;
    satelliteUnavailable = false;
    forgetTiles();
    applyStyle();
  };

  const retrySatellite = () => {
    if (removed || requestedStyle !== "satellite") return;
    if (!mapRuntimeConfig.satelliteEnabled) return;
    if (isBrowserOffline()) {
      markSatelliteUnavailable();
      return;
    }
    satelliteUnavailable = false;
    forgetTiles();
    applyStyle();
  };

  let unsubscribePreference: (() => void) | null = null;

  const remove = () => {
    if (removed) return;
    removed = true;
    signal.removeEventListener("abort", remove);
    unsubscribePreference?.();
    unsubscribePreference = null;
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    }
    map.off("zoomend", handleZoom);
    map.off("unload", remove);
    if (placeNamesHandler) {
      map.off("zoomend", placeNamesHandler);
      placeNamesHandler = null;
    }
    detachRelief();
    detachSatellite();
    for (const layer of vectorLayers) {
      layer.remove();
    }
    vectorLayers.length = 0;
    if (namesLayer) {
      namesLayer.remove();
      namesLayer = null;
    }
    if (naturalEarthAttributionAdded) {
      map.attributionControl.removeAttribution(NATURAL_EARTH_ATTRIBUTION);
      naturalEarthAttributionAdded = false;
    }
    container.classList.remove("has-basemap");
    delete container.dataset.basemapStyle;
  };

  signal.addEventListener("abort", remove, { once: true });
  map.once("unload", remove);
  map.on("zoomend", handleZoom);
  if (typeof window !== "undefined") {
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
  }
  if (followPreference) {
    unsubscribePreference = subscribeMapStyle(() => {
      setStyle(getMapStyle());
    });
  }
  applyStyle();

  const isAborted = () => removed || signal.aborted;
  const lines = await loadLines();
  if (isAborted()) {
    remove();
    return { setStyle, retrySatellite, remove };
  }

  const decode = (group: number[][]) =>
    group.map((line) => decodeLine(line, lines.unitsPerDegree));
  const style = (className: string, target: string) => ({
    pane: target,
    className,
    interactive: false,
  });
  const landRings = decode(lines.land).map((ring) => [ring]);
  const borderLines = decode(lines.borders);

  // Each ring is its own polygon: as one polygon, later rings would become holes.
  vectorLayers.push(
    polygon(landRings, style("basemap-land", "basemap-land")).addTo(map),
    polygon(
      decode(lines.lakes).map((ring) => [ring]),
      style("basemap-lake", "basemap-lines"),
    ).addTo(map),
    polyline(
      decode(lines.rivers),
      style("basemap-river", "basemap-lines"),
    ).addTo(map),
    polygon(landRings, style("basemap-coast", "basemap-lines")).addTo(map),
    polyline(
      borderLines,
      style("basemap-border-casing", "basemap-lines"),
    ).addTo(map),
    polyline(borderLines, style("basemap-border", "basemap-lines")).addTo(map),
  );

  const countryName = new Intl.DisplayNames([activeLocale()], {
    type: "region",
  });
  const shown = layerGroup().addTo(map);
  namesLayer = shown;
  const placeNames = () => {
    shown.clearLayers();
    const zoom = map.getZoom();
    // Far in, one name in the middle of a country says nothing about the place on screen.
    if (zoom < 3 || zoom > 7) return;
    for (const [code, latitude, longitude, first] of lines.labels) {
      if (first > zoom) continue;
      const name = document.createElement("span");
      name.textContent = countryName.of(code) ?? code;
      marker([latitude, longitude], {
        pane: "basemap-names",
        interactive: false,
        keyboard: false,
        icon: divIcon({
          className: "basemap-name",
          html: name,
          iconSize: [0, 0],
        }),
      }).addTo(shown);
    }
  };
  placeNamesHandler = placeNames;
  map.on("zoomend", placeNames);
  placeNames();
  map.attributionControl.addAttribution(NATURAL_EARTH_ATTRIBUTION);
  naturalEarthAttributionAdded = true;

  return { setStyle, retrySatellite, remove };
}
