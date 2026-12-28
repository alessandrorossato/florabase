import {
  latLngBounds,
  map as createMap,
  tileLayer,
  type Map as LeafletMap,
  type TileLayer,
  type TileEvent,
} from "leaflet";
import { useEffect, useRef, useState } from "react";
import { mapRuntimeConfig } from "../provenance-map/config";
import {
  addBasemap,
  type BasemapController,
  type SatelliteStatus,
} from "../maps/basemap";
import { SatelliteNotice } from "../maps/SatelliteNotice";
import { openCarried, trackMap } from "../maps/viewport";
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
  wheelZoom = false,
}: {
  identityId: string;
  grid: DensityGrid;
  /** [south, west, north, east]; framed once per species, refreshes keep the viewport. */
  bounds?: number[] | null;
  /** Geography pages and the identity Maps tab zoom with the wheel; embedded maps let the page scroll. */
  wheelZoom?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const overlayRef = useRef<DensityGridLayer | null>(null);
  const onlineRef = useRef<TileLayer | null>(null);
  const basemapRef = useRef<BasemapController | null>(null);
  // Framing reads the bounds current at map creation; later refreshes keep the viewport.
  const boundsRef = useRef(bounds);
  useEffect(() => {
    boundsRef.current = bounds;
  }, [bounds]);
  const basemapFailures = useRef(new Map<HTMLImageElement, string>());
  const [basemapErrors, setBasemapErrors] = useState(0);
  const [online, setOnline] = useState(false);
  const [localMapError, setLocalMapError] = useState(false);
  const [satelliteStatus, setSatelliteStatus] = useState<SatelliteStatus>("ok");
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // PROD-FIX-001: stay inside one world (no out-of-range tile requests).
    const map = createMap(container, {
      minZoom: 1,
      maxZoom: MAX_ZOOM,
      maxBounds: WORLD_BOUNDS,
      maxBoundsViscosity: 1,
      scrollWheelZoom: wheelZoom,
      worldCopyJump: false,
    }).setView([20, 0], 2);
    mapRef.current = map;
    const untrack = trackMap(map);
    map.createPane("occurrence-basemap").style.zIndex = "180";
    const gridPane = map.createPane("occurrence-grid");
    gridPane.style.zIndex = "250";
    gridPane.style.pointerEvents = "none";
    const initial = boundsRef.current;
    if (!openCarried(map) && initial?.length === 4) {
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
        if (!basemap.signal.aborted) setLocalMapError(true);
      });
    // Country names stay readable over the shaded occurrence areas.
    const names = map.getPane("basemap-names");
    if (names) names.style.zIndex = "260";
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (container.clientWidth > 0 && container.clientHeight > 0)
              map.invalidateSize({ pan: false });
          });
    observer?.observe(container);
    return () => {
      basemap.abort();
      basemapRef.current = null;
      observer?.disconnect();
      untrack();
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
      onlineRef.current = null;
    };
  }, [identityId, wheelZoom]);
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
  return (
    <>
      <div className="occurrence-layer-status" aria-live="polite">
        <SatelliteNotice
          status={satelliteStatus}
          onRetry={() => {
            basemapRef.current?.retrySatellite();
          }}
        />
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
    </>
  );
}
