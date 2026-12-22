import {
  divIcon,
  imageOverlay,
  layerGroup,
  marker,
  polygon,
  polyline,
  type LatLngTuple,
  type Map as LeafletMap,
} from "leaflet";
import { activeLocale } from "../i18n";
import reliefUrl from "./data/relief.webp";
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

// Leaflet's square world; the relief image is stored in exactly this projection.
const MERCATOR_LIMIT = 85.0511287798;
const WORLD: [LatLngTuple, LatLngTuple] = [
  [-MERCATOR_LIMIT, -180],
  [MERCATOR_LIMIT, 180],
];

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

/**
 * The bundled background of every Leaflet map: relief, land, lakes, rivers, borders and
 * country names. It makes no external request. The relief is decoration: without it the
 * plain map stays. The promise rejects only when the lines themselves cannot be loaded.
 */
export async function addBasemap(
  map: LeafletMap,
  signal: AbortSignal,
): Promise<void> {
  map.getContainer().classList.add("has-basemap");
  // Below every tile, grid and marker layer (Leaflet's tiles start at 200).
  const pane = (name: string, zIndex: number) => {
    const element = map.createPane(name);
    element.style.zIndex = String(zIndex);
    element.style.pointerEvents = "none";
    return element;
  };
  pane("basemap-land", 140);
  const reliefPane = pane("basemap-relief", 145);
  pane("basemap-lines", 150);
  const names = pane("basemap-names", 160);
  names.setAttribute("aria-hidden", "true");

  const relief = imageOverlay(reliefUrl, WORLD, {
    pane: "basemap-relief",
    className: "basemap-relief",
    interactive: false,
    alt: "",
  });
  relief.on("error", () => {
    relief.remove();
  });
  relief.addTo(map);
  const fade = () => {
    reliefPane.style.opacity = String(reliefOpacity(map.getZoom()));
  };
  map.on("zoomend", fade);
  fade();

  const lines = await loadLines();
  if (signal.aborted) return;
  const decode = (group: number[][]) =>
    group.map((line) => decodeLine(line, lines.unitsPerDegree));
  const style = (className: string, target: string) => ({
    pane: target,
    className,
    interactive: false,
  });
  // Each ring is its own polygon: as one polygon, later rings would become holes.
  polygon(
    decode(lines.land).map((ring) => [ring]),
    style("basemap-land", "basemap-land"),
  ).addTo(map);
  polygon(
    decode(lines.lakes).map((ring) => [ring]),
    style("basemap-lake", "basemap-lines"),
  ).addTo(map);
  polyline(decode(lines.rivers), style("basemap-river", "basemap-lines")).addTo(
    map,
  );
  polygon(
    decode(lines.land).map((ring) => [ring]),
    style("basemap-coast", "basemap-lines"),
  ).addTo(map);
  polyline(
    decode(lines.borders),
    style("basemap-border", "basemap-lines"),
  ).addTo(map);

  const countryName = new Intl.DisplayNames([activeLocale()], {
    type: "region",
  });
  const shown = layerGroup().addTo(map);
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
  map.on("zoomend", placeNames);
  placeNames();
  map.attributionControl.addAttribution(
    'Context: <a href="https://www.naturalearthdata.com/">Natural Earth</a> · 1:50m, public domain',
  );
}
