import { FullscreenButton } from "../components/FullscreenButton";
import { useFullscreen } from "../components/useFullscreen";
import {
  latLngBounds,
  map as createMap,
  polygon,
  tileLayer,
  type Map as LeafletMap,
  type TileLayer,
  type TileEvent,
} from "leaflet";
import { useEffect, useRef, useState } from "react";
import { mapRuntimeConfig } from "../provenance-map/config";
import { loadGeometry } from "../native-ranges/geometry";
import {
  DensityGridLayer,
  MAX_ZOOM,
  WORLD_BOUNDS,
  type DensityGrid,
} from "./DensityGridLayer";
import { getT } from "../i18n";
import { occurrenceMapCatalog } from "../i18n/catalogs/occurrenceMap";
const t = getT(occurrenceMapCatalog);

export function OccurrenceDensityMap({
  identityId,
  grid,
  bounds,
}: {
  identityId: string;
  grid: DensityGrid;
  /** [south, west, north, east]; framed once per species, refreshes keep the viewport. */
  bounds?: number[] | null;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const overlayRef = useRef<DensityGridLayer | null>(null);
  const onlineRef = useRef<TileLayer | null>(null);
  // Framing reads the bounds current at map creation; later refreshes keep the viewport.
  const boundsRef = useRef(bounds);
  useEffect(() => {
    boundsRef.current = bounds;
  }, [bounds]);
  const basemapFailures = useRef(new Map<HTMLImageElement, string>());
  const [basemapErrors, setBasemapErrors] = useState(0);
  const [online, setOnline] = useState(false);
  const [localMapError, setLocalMapError] = useState(false);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // PROD-FIX-001: stay inside one world (no out-of-range tile requests) and leave the
    // wheel to page scrolling; buttons, pinch and double-click still zoom.
    const map = createMap(container, {
      minZoom: 1,
      maxZoom: MAX_ZOOM,
      maxBounds: WORLD_BOUNDS,
      maxBoundsViscosity: 1,
      scrollWheelZoom: false,
      worldCopyJump: false,
    }).setView([20, 0], 2);
    mapRef.current = map;
    map.createPane("occurrence-context").style.zIndex = "150";
    map.createPane("occurrence-basemap").style.zIndex = "180";
    const gridPane = map.createPane("occurrence-grid");
    gridPane.style.zIndex = "250";
    gridPane.style.pointerEvents = "none";
    const initial = boundsRef.current;
    if (initial?.length === 4) {
      const [south, west, north, east] = initial;
      map.fitBounds(latLngBounds([south, west], [north, east]), {
        padding: [24, 24],
        maxZoom: 5,
      });
    }
    const overlay = new DensityGridLayer({ resolution: 512, cells: {} }).addTo(
      map,
    );
    overlayRef.current = overlay;
    map.attributionControl.addAttribution(
      'Occurrence data: <a href="https://www.gbif.org" rel="noreferrer">GBIF.org</a> and contributing publishers',
    );
    let active = true;
    void loadGeometry()
      .then((geometry) => {
        if (!active) return;
        // The bundled asset uses x=(longitude+180)*2, y=(90-latitude)*2.
        // Reproject vertices through Leaflet; never stretch an equirectangular image onto Mercator.
        for (const path of Object.values(geometry.units)) {
          const rings = path
            .split("M")
            .filter(Boolean)
            .map((ring) =>
              ring
                .replace(/Z/g, "")
                .split("L")
                .map((point) => {
                  const [x, y] = point.split(",").map(Number);
                  return [
                    Math.max(-85.051, Math.min(85.051, 90 - y / 2)),
                    x / 2 - 180,
                  ] as [number, number];
                }),
            );
          polygon(rings, {
            pane: "occurrence-context",
            interactive: false,
            color: "var(--border-strong)",
            weight: 0.5,
            fillColor: "var(--surface)",
            fillOpacity: 1,
          }).addTo(map);
        }
        map.attributionControl.addAttribution(
          'Context: <a href="https://www.naturalearthdata.com/">Natural Earth</a> · 1:110m, public domain',
        );
      })
      .catch(() => {
        if (active) setLocalMapError(true);
      });
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (container.clientWidth > 0 && container.clientHeight > 0)
              map.invalidateSize({ pan: false });
          });
    observer?.observe(container);
    return () => {
      active = false;
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
      onlineRef.current = null;
    };
  }, [identityId]);
  useEffect(() => {
    overlayRef.current?.setGrid(grid);
  }, [grid]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !online || !mapRuntimeConfig.onlineConfigured) return;
    const layer = tileLayer(mapRuntimeConfig.tileUrl, {
      pane: "occurrence-basemap",
      attribution: mapRuntimeConfig.attribution,
      noWrap: true,
      maxZoom: MAX_ZOOM,
    }).addTo(map);
    onlineRef.current = layer;
    const failed = new Map<HTMLImageElement, string>();
    basemapFailures.current = failed;
    const update = (event: TileEvent, error: boolean) => {
      if (!(event.tile instanceof HTMLImageElement)) return;
      if (error) failed.set(event.tile, event.tile.src);
      else failed.delete(event.tile);
      setBasemapErrors(failed.size);
    };
    layer.on("tileerror", (event) => {
      update(event, true);
    });
    layer.on(t("occurrenceDensityMap.tileloadTileunload"), (event) => {
      update(event as TileEvent, false);
    });
    return () => {
      layer.remove();
      onlineRef.current = null;
      setBasemapErrors(0);
    };
  }, [online, identityId]);
  const {
    active: fullscreenActive,
    toggle: toggleFullscreen,
    setFrame,
    frameClass,
  } = useFullscreen<HTMLDivElement>();
  return (
    <div ref={setFrame} className={`occurrence-map-frame${frameClass}`}>
      <FullscreenButton
        active={fullscreenActive}
        toggle={toggleFullscreen}
        label={t("occurrenceDensityMap.occurrenceDensityMap")}
      />
      <div className="occurrence-layer-status" aria-live="polite">
        {basemapErrors > 0 && (
          <div className="notice" role="status">
            <p>{t("occurrenceDensityMap.onlineBasemapTilesAreIncomplete")}</p>
            <button
              type="button"
              onClick={() => {
                for (const [tile, url] of basemapFailures.current)
                  tile.setAttribute("src", url);
              }}
            >
              {t("occurrenceDensityMap.retryOnlineBasemapTiles")}
            </button>
          </div>
        )}
        {localMapError && (
          <p role="status">
            {t("occurrenceDensityMap.localGeographicContextUnavailableDensity")}
          </p>
        )}
      </div>
      <div
        ref={containerRef}
        aria-label={t(
          "occurrenceDensityMap.interactiveGbifOccurrenceRecordDensity",
        )}
        className="occurrence-density-map"
        role="region"
        tabIndex={0}
      />
      {/* Offered only when the operator enabled a tile provider (docs/operate/deployment.md). */}
      {mapRuntimeConfig.onlineConfigured && (
        <label className="occurrence-online-basemap">
          <input
            type="checkbox"
            checked={online}
            onChange={(event) => {
              setOnline(event.target.checked);
            }}
          />{" "}
          {t("occurrenceDensityMap.onlineBasemap")}{" "}
          <span className="field-help">
            {t("occurrenceDensityMap.optionalSendsYourIpAnd")}
          </span>
        </label>
      )}
    </div>
  );
}
