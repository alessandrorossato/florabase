import {
  circle,
  divIcon,
  latLngBounds,
  map as createMap,
  marker as createMarker,
  polygon,
  tileLayer,
  type Layer,
  type Map as LeafletMap,
  type Marker as LeafletMarker,
  type TileLayer,
} from "leaflet";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { loadGeometry } from "../native-ranges/geometry";
import { mapRuntimeConfig } from "./config";
import "./origins.css";
import { FullscreenButton } from "../components/FullscreenButton";
import { useFullscreen } from "../components/useFullscreen";
import { getT } from "../i18n";
import { provenanceMapCatalog } from "../i18n/catalogs/provenanceMap";
const t = getT(provenanceMapCatalog);

export interface MapPoint {
  id: string;
  name: string;
  geographic_place_path: string | null;
  latitude: string;
  longitude: string;
  coordinate_accuracy_m?: string | null;
  usage?: { total?: number };
}
const markerIcon = (selected: boolean, unlinked: boolean) =>
  divIcon({
    className: `provenance-map-marker origins-marker${selected ? " origins-marker--selected" : ""}${unlinked ? " origins-marker--unlinked" : ""}`,
    html: '<span aria-hidden="true"></span>',
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    tooltipAnchor: [0, -22],
  });
function position(site: MapPoint): [number, number] {
  return [Number(site.latitude), Number(site.longitude)];
}
/** Where "Photos on hover" renders its covers inside a marker's tooltip. */
const photoSlotClass = "origins-tooltip-photos";
function tooltipContent(site: MapPoint): HTMLElement {
  const container = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = site.name;
  container.append(
    title,
    document.createElement("br"),
    document.createTextNode(
      site.usage?.total != null
        ? t("provenanceMap.linkedRecords", { count: site.usage.total })
        : t("provenanceMap.storedProvenanceSite"),
    ),
  );
  const photos = document.createElement("span");
  photos.className = photoSlotClass;
  container.append(photos);
  return container;
}
function bindMarkerInteractions(
  marker: LeafletMarker,
  siteId: string,
  onSelect: (id: string) => void,
) {
  const element = marker.getElement();
  if (!element || element.dataset.originsInteractions === "bound") return;
  element.dataset.originsInteractions = "bound";
  element.dataset.siteId = siteId;
  element.addEventListener("focus", () => marker.openTooltip());
  element.addEventListener("blur", () => marker.closeTooltip());
  element.addEventListener("keydown", (event) => {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      onSelect(siteId);
    }
  });
}
function fitSites(map: LeafletMap, sites: MapPoint[]) {
  if (sites.length)
    map.fitBounds(latLngBounds(sites.map(position)), {
      padding: [36, 36],
      maxZoom: 12,
      animate: false,
    });
}

export function ProvenanceMap({
  sites,
  selectedId,
  onSelect,
  label = t("provenanceMap.interactiveCollectionProvenanceMap"),
  hoverContent,
  controls,
}: {
  sites: MapPoint[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  label?: string;
  /** Extra tooltip content for a hovered or focused site ("Photos on hover"). */
  hoverContent?: (siteId: string) => ReactNode;
  /** Page-owned controls shown with the map's own (e.g. the photo switch). */
  controls?: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layersRef = useRef<Layer[]>([]);
  const markersRef = useRef<Map<string, LeafletMarker>>(new Map());
  const onSelectRef = useRef(onSelect);
  const lastBoundsRef = useRef("");
  const lastSelectedRef = useRef<string | null>(null);
  const slotsRef = useRef<Map<string, HTMLElement>>(new Map());
  // The site whose tooltip is open, and (after a short pause) the one whose photos show.
  const [hovered, setHovered] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{
    site: string;
    slot: HTMLElement;
  } | null>(null);
  const onlineRef = useRef<TileLayer | null>(null);
  const [online, setOnline] = useState(false);
  const [tileFailed, setTileFailed] = useState(false);
  const [localError, setLocalError] = useState(false);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const map = createMap(container, {
      zoomAnimation: !reducedMotion,
      fadeAnimation: !reducedMotion,
      markerZoomAnimation: !reducedMotion,
      inertia: !reducedMotion,
      scrollWheelZoom: true,
      minZoom: 1,
      maxZoom: 19,
    }).setView([20, 0], 2);
    mapRef.current = map;
    map.createPane("origins-context").style.zIndex = "150";
    let active = true;
    void loadGeometry()
      .then((geometry) => {
        if (!active) return;
        for (const path of Object.values(geometry.units)) {
          // Existing bundled equirectangular drawing vertices, reprojected through Leaflet.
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
            pane: "origins-context",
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
        if (active) setLocalError(true);
      });
    const resize = () => {
      if (container.clientWidth > 0 && container.clientHeight > 0)
        map.invalidateSize({ pan: false, animate: false });
    };
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(container);
    window.addEventListener("resize", resize);
    const markers = markersRef.current;
    return () => {
      active = false;
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      layersRef.current = [];
      markers.clear();
      map.remove();
      mapRef.current = null;
      lastBoundsRef.current = "";
    };
  }, []);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !online || !mapRuntimeConfig.onlineConfigured || tileFailed)
      return;
    const layer = tileLayer(mapRuntimeConfig.tileUrl, {
      attribution: mapRuntimeConfig.attribution,
      // Send only the app origin across origins, as required by public tile policies.
      // Hash/query/record IDs are never included. Leave User-Agent and cache behavior native.
      referrerPolicy: "strict-origin-when-cross-origin",
    }).addTo(map);
    onlineRef.current = layer;
    layer.on("tileerror", () => {
      layer.remove();
      onlineRef.current = null;
      setOnline(false);
      setTileFailed(true);
    });
    return () => {
      layer.remove();
      onlineRef.current = null;
    };
  }, [online, tileFailed]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const layer of layersRef.current) layer.remove();
    layersRef.current = [];
    markersRef.current.clear();
    slotsRef.current.clear();
    // Old tooltip slots are detached now; the next rest on a marker finds the new one.
    setPhoto(null);
    for (const site of sites) {
      const accuracy = Number(site.coordinate_accuracy_m);
      if (
        site.coordinate_accuracy_m != null &&
        Number.isFinite(accuracy) &&
        accuracy > 0
      ) {
        layersRef.current.push(
          circle(position(site), {
            radius: accuracy,
            color: "var(--primary)",
            fillOpacity: 0.08,
            weight: 1,
            interactive: false,
          }).addTo(map),
        );
      }
      const tooltip = tooltipContent(site);
      const slot = tooltip.querySelector<HTMLElement>(`.${photoSlotClass}`);
      if (slot) slotsRef.current.set(site.id, slot);
      const marker = createMarker(position(site), {
        icon: markerIcon(false, site.usage?.total === 0),
        title: t("provenanceMap.linked", {
          name: site.name,
          value:
            site.geographic_place_path ??
            t("provenanceMap.noNamedGeographicPlace"),
          value2: String(site.usage?.total ?? t("provenanceMap.unknown")),
          value3: t("provenanceMap.recordNoun", {
            count: site.usage?.total ?? 0,
          }),
        }),
        keyboard: true,
        autoPanOnFocus: false,
        riseOnHover: true,
      })
        .bindTooltip(tooltip, { direction: "top" })
        .on("click", () => {
          onSelectRef.current(site.id);
        })
        .on("tooltipopen", () => {
          setHovered(site.id);
        })
        .on("tooltipclose", () => {
          setHovered((current) => (current === site.id ? null : current));
        })
        .addTo(map);
      markersRef.current.set(site.id, marker);
      layersRef.current.push(marker);
    }
    // Record-only filtering and selection must preserve a manually chosen viewport.
    const boundsKey = sites
      .map((site) => `${site.id}:${site.latitude}:${site.longitude}`)
      .sort()
      .join("|");
    if (boundsKey !== lastBoundsRef.current) {
      fitSites(map, sites);
      lastBoundsRef.current = boundsKey;
    }
  }, [sites]);
  useEffect(() => {
    for (const site of sites) {
      const selected = site.id === selectedId;
      const marker = markersRef.current.get(site.id);
      marker?.setIcon(markerIcon(selected, site.usage?.total === 0));
      if (marker)
        bindMarkerInteractions(marker, site.id, (id) => {
          onSelectRef.current(id);
        });
      marker?.setZIndexOffset(selected ? 1000 : 0);
      marker?.getElement()?.setAttribute("aria-pressed", String(selected));
    }
    // A site chosen in the list is brought into view, without changing the zoom.
    const map = mapRef.current;
    const site = sites.find((item) => item.id === selectedId);
    if (map && site && selectedId !== lastSelectedRef.current) {
      const target = position(site);
      if (!map.getBounds().contains(target))
        map.panTo(target, {
          animate: !window.matchMedia("(prefers-reduced-motion: reduce)")
            .matches,
        });
    }
    // A preselected site whose marker arrives later still gets its pan.
    if (site || selectedId === null) lastSelectedRef.current = selectedId;
  }, [sites, selectedId]);
  useEffect(() => {
    if (!hovered || !hoverContent) return;
    // Thumbnails load only after the pointer rests, not while it sweeps the map.
    const timer = window.setTimeout(() => {
      const slot = slotsRef.current.get(hovered);
      if (slot) setPhoto({ site: hovered, slot });
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [hovered, hoverContent]);
  const {
    active: fullscreenActive,
    toggle: toggleFullscreen,
    setFrame,
    frameClass,
  } = useFullscreen<HTMLDivElement>();
  const shownPhoto =
    photo && hoverContent && photo.site === hovered ? photo : null;
  useEffect(() => {
    // The tooltip grew or shrank: let Leaflet place it again above its marker.
    if (hovered) markersRef.current.get(hovered)?.getTooltip()?.update();
  }, [hovered, shownPhoto]);
  return (
    <div ref={setFrame} className={`provenance-map-frame${frameClass}`}>
      {shownPhoto &&
        hoverContent &&
        createPortal(hoverContent(shownPhoto.site), shownPhoto.slot)}
      <div className="origins-map-controls">
        <button
          type="button"
          className="button--secondary"
          disabled={!sites.length}
          onClick={() => {
            if (mapRef.current) fitSites(mapRef.current, sites);
          }}
        >
          {t("provenanceMap.fitVisibleSites")}
        </button>
        <FullscreenButton
          active={fullscreenActive}
          toggle={toggleFullscreen}
          label={label}
        />
        {/* Not offered at all unless the operator enabled a provider (docs/operate/deployment.md). */}
        {mapRuntimeConfig.onlineConfigured && (
          <label>
            <input
              type="checkbox"
              checked={online}
              disabled={tileFailed}
              onChange={(event) => {
                setOnline(event.currentTarget.checked);
              }}
            />
            {t("provenanceMap.onlineBasemap")}
          </label>
        )}
        {controls}
        <span className="origins-marker-key">
          <span aria-hidden="true">●</span>{" "}
          {t("provenanceMap.recordedSiteRingsShowAccuracy")}
        </span>
      </div>
      <div
        ref={containerRef}
        aria-label={label}
        className="provenance-map"
        role="region"
      />
      {tileFailed && (
        <p className="notice" role="status">
          {t("provenanceMap.onlineBasemapUnavailableItHas")}
        </p>
      )}
      {localError && (
        <p className="notice" role="status">
          {t("provenanceMap.localOverviewUnavailableRecordedCoordinates")}
        </p>
      )}
      <p className="origins-provider-note">
        {online
          ? t("provenanceMap.onlineTilesDiscloseTheViewed")
          : mapRuntimeConfig.onlineConfigured
            ? t("provenanceMap.localOverviewOnlineOptional")
            : t("provenanceMap.localOverviewOnlineDisabled")}
      </p>
    </div>
  );
}
