import {
  latLngBounds,
  map as createMap,
  svgOverlay,
  type LatLngBounds,
  type Map as LeafletMap,
} from "leaflet";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  addBasemap,
  type BasemapController,
  type SatelliteStatus,
} from "./basemap";
import { SatelliteNotice } from "./SatelliteNotice";
import { openCarried, trackMap } from "./viewport";

/** [left, top, right, bottom] in the units of a square Web Mercator world. */
export type Frame = readonly number[];
const WORLD = latLngBounds([-85.0511287798, -180], [85.0511287798, 180]);
const TILE_SIZE = 256;
/** As far in as the 1:50m shapes stay true, like the density map. */
const MAX_ZOOM = 6;

function frameBounds(frames: Frame[], world: number): LatLngBounds {
  const longitude = (x: number) => (x / world) * 360 - 180;
  const latitude = (y: number) =>
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / world))) * 180) / Math.PI;
  return latLngBounds(
    frames.flatMap(([left, top, right, bottom]) => [
      [latitude(top), longitude(left)] as [number, number],
      [latitude(bottom), longitude(right)] as [number, number],
    ]),
  );
}

/**
 * An SVG drawing on the shared map background. The caller renders the `<svg>`, whose view box
 * is a square Web Mercator world of `world` units; Leaflet only places and scales it.
 */
export function TerritoryLayer({
  world,
  frames,
  reveal,
  label,
  wheelZoom = false,
  onContextError,
  children,
}: {
  world: number;
  /** What the map opens on; later changes keep the place on screen. */
  frames: Frame[];
  /** Brought into view, without changing the zoom, each time a new frame is passed. */
  reveal?: Frame;
  label: string;
  /** Geography pages and the identity Maps tab zoom with the wheel; embedded maps let the page scroll. */
  wheelZoom?: boolean;
  onContextError: () => void;
  /** Receives the drawing units in one CSS pixel at the current zoom. */
  children: (unitsPerPixel: number) => ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const basemapRef = useRef<BasemapController | null>(null);
  const openingRef = useRef({ frames, world, wheelZoom, onContextError });
  const [surface, setSurface] = useState<SVGSVGElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [satelliteStatus, setSatelliteStatus] = useState<SatelliteStatus>("ok");
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const opening = openingRef.current;
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    // Two quick clicks choose two territories, or one and back: they must not also zoom.
    const map = createMap(container, {
      zoomAnimation: !reducedMotion,
      fadeAnimation: !reducedMotion,
      inertia: !reducedMotion,
      minZoom: 1,
      maxZoom: MAX_ZOOM,
      zoomSnap: 0.25,
      maxBounds: WORLD,
      maxBoundsViscosity: 1,
      scrollWheelZoom: opening.wheelZoom,
      doubleClickZoom: false,
    }).setView([20, 0], 1);
    mapRef.current = map;
    const untrack = trackMap(map);
    const hasSize = () =>
      Boolean(container.clientWidth && container.clientHeight);
    const open = () => {
      if (!openCarried(map) && opening.frames.length)
        map.fitBounds(frameBounds(opening.frames, opening.world), {
          padding: [24, 24],
          maxZoom: 5,
          animate: false,
        });
    };
    // A map in a hidden phone pane is framed once it is shown and has a size.
    let pending = !hasSize();
    open();
    const measure = () => {
      setZoom(map.getZoom());
    };
    map.on("zoomend", measure);
    measure();
    const basemap = new AbortController();
    addBasemap(map, basemap.signal, {
      onSatelliteStatus: (status) => {
        if (!basemap.signal.aborted) setSatelliteStatus(status);
      },
    })
      .then((controller) => {
        if (!basemap.signal.aborted) basemapRef.current = controller;
      })
      .catch(() => {
        if (!basemap.signal.aborted) opening.onContextError();
      });
    map.createPane("territories").style.zIndex = "250";
    // Country names stay readable over the shaded territories.
    const names = map.getPane("basemap-names");
    if (names) names.style.zIndex = "260";
    const element = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "svg",
    );
    // Not "interactive": that would let every path take the pointer, outlines included. The
    // caller's own styles say which shapes answer.
    svgOverlay(element, WORLD, { pane: "territories" }).addTo(map);
    setSurface(element);
    // The click that ends a drag moves the map; it does not choose the territory below.
    let dragged = false;
    const press = () => {
      dragged = false;
    };
    const click = (event: MouseEvent) => {
      if (dragged && event.detail > 0) event.stopPropagation();
      dragged = false;
    };
    map.on("dragstart", () => {
      dragged = true;
    });
    container.addEventListener("pointerdown", press, true);
    container.addEventListener("click", click, true);
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (!hasSize()) return;
            map.invalidateSize({ pan: false, animate: false });
            if (pending) {
              pending = false;
              open();
            }
          });
    observer?.observe(container);
    return () => {
      basemap.abort();
      basemapRef.current = null;
      observer?.disconnect();
      container.removeEventListener("pointerdown", press, true);
      container.removeEventListener("click", click, true);
      untrack();
      map.remove();
      mapRef.current = null;
      setSurface(null);
    };
  }, []);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !reveal) return;
    const center = frameBounds([reveal], world).getCenter();
    if (!map.getBounds().contains(center))
      map.panTo(center, {
        animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
  }, [reveal, world]);
  return (
    <>
      <SatelliteNotice
        status={satelliteStatus}
        onRetry={() => {
          basemapRef.current?.retrySatellite();
        }}
      />
      <div
        ref={containerRef}
        aria-label={label}
        className="territory-map"
        role="region"
      />
      {surface &&
        createPortal(children(world / (TILE_SIZE * 2 ** zoom)), surface)}
    </>
  );
}
