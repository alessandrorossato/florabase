import { FullscreenButton } from "../components/FullscreenButton";
import { useFullscreen } from "../components/useFullscreen";
import {
  map as createMap,
  polygon,
  tileLayer,
  type Map as LeafletMap,
  type TileLayer,
  type TileEvent,
} from "leaflet";
import { useEffect, useRef, useState } from "react";
import type { ProtectedRequestCapability } from "../auth/api";
import { mapRuntimeConfig } from "../provenance-map/config";
import { loadGeometry } from "../native-ranges/geometry";
import { occurrenceTileUrl } from "./api";
import {
  EvidenceTiles,
  WORLD_BOUNDS,
  type TileStatus,
} from "./EvidenceTiles";
import { getT } from "../i18n";
import { occurrenceMapCatalog } from "../i18n/catalogs/occurrenceMap";
const t = getT(occurrenceMapCatalog);

export function OccurrenceDensityMap({
  identityId,
  generation,
  localOnly = true,
  capability,
}: {
  identityId: string;
  generation?: string | null;
  localOnly?: boolean;
  capability: ProtectedRequestCapability;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const overlayRef = useRef<EvidenceTiles | null>(null);
  const onlineRef = useRef<TileLayer | null>(null);
  const [status, setStatus] = useState<TileStatus>({
    failed: 0,
    missing: 0,
    pending: 0,
  });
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
      maxZoom: 16,
      maxBounds: WORLD_BOUNDS,
      maxBoundsViscosity: 1,
      scrollWheelZoom: false,
    }).setView([20, 0], 2);
    mapRef.current = map;
    map.createPane("occurrence-context").style.zIndex = "150";
    map.createPane("occurrence-basemap").style.zIndex = "180";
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
      overlayRef.current?.cancel();
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
      onlineRef.current = null;
    };
  }, [identityId]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const overlay = new EvidenceTiles(
      (coords) => {
        const base = occurrenceTileUrl(identityId)
          .replace("{z}", String(coords.z))
          .replace("{x}", String(coords.x))
          .replace("{y}", String(coords.y));
        return `${base}?${new URLSearchParams({ ...(generation ? { generation } : {}), local_only: String(localOnly) })}`;
      },
      setStatus,
      capability,
    ).addTo(map);
    overlayRef.current = overlay;
    return () => {
      overlay.cancel();
      overlay.remove();
      overlayRef.current = null;
    };
  }, [identityId, generation, localOnly, capability]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !online || !mapRuntimeConfig.onlineConfigured) return;
    const layer = tileLayer(mapRuntimeConfig.tileUrl, {
      pane: "occurrence-basemap",
      attribution: mapRuntimeConfig.attribution,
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
        {(status.failed > 0 || status.missing > 0) && (
          <div role="status" className="notice">
            <p>
              {status.failed > 0
                ? t("occurrenceDensityMap.gbifTilesUnavailable", {
                    failed: String(status.failed),
                  })
                : ""}
              {status.missing > 0
                ? t("occurrenceDensityMap.areasHaveNoSavedTile", {
                    missing: String(status.missing),
                  })
                : ""}
              {t("occurrenceDensityMap.countsRemainReadable")}
              {localOnly
                ? t("occurrenceDensityMap.viewingLocalEvidenceOnlyUse")
                : ""}
            </p>
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                overlayRef.current?.retryFailed();
              }}
            >
              {t("occurrenceDensityMap.retryMissingOccurrenceTiles")}
            </button>
          </div>
        )}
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
