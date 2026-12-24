import type { Map as LeafletMap } from "leaflet";

interface Viewport {
  center: [number, number];
  zoom: number;
}
let shown: LeafletMap | null = null;
let carried: (Viewport & { hash: string }) | null = null;

/** The page's map, whose place and zoom the switch between the maps hands on. */
export function trackMap(map: LeafletMap): () => void {
  shown = map;
  return () => {
    if (shown === map) shown = null;
  };
}

// Going anywhere else ends the hand-over, so the same address opened later frames its own content.
function expire() {
  if (carriedViewport()) return;
  carried = null;
  window.removeEventListener("hashchange", expire);
}

/** Called when a link to another Geography map is followed. */
export function carryViewport(hash: string): void {
  if (shown) {
    const { lat, lng } = shown.getCenter();
    carried = { hash, center: [lat, lng], zoom: shown.getZoom() };
  }
  // A page without a map (a species that cannot be drawn) passes on what it received.
  else carried = carriedViewport() && carried && { ...carried, hash };
  window.addEventListener("hashchange", expire);
}

/** The place to open at, only at the address the switch led to: later choices frame their own. */
export function carriedViewport(): Viewport | null {
  return carried?.hash === window.location.hash ? carried : null;
}

/** Opens a map where the previous one was. False when nothing was handed on. */
export function openCarried(map: LeafletMap): boolean {
  const start = carriedViewport();
  if (!start) return false;
  // The maps snap to different zoom steps; the handed-on zoom is kept as it was.
  const { zoomSnap } = map.options;
  map.options.zoomSnap = 0;
  map.setView(start.center, start.zoom, { animate: false });
  map.options.zoomSnap = zoomSnap;
  return true;
}
