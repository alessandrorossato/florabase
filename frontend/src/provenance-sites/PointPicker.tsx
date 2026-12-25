import {
  circle,
  divIcon,
  map as createMap,
  marker as createMarker,
  tileLayer,
  type Circle,
  type Map as LeafletMap,
  type Marker as LeafletMarker,
} from "leaflet";
import { useCallback, useEffect, useRef, useState } from "react";
import { requestCurrentPosition } from "../field-capture/geolocation";
import { addBasemap, type BasemapController } from "../maps/basemap";
import { SatelliteNotice } from "../maps/SatelliteNotice";
import { mapRuntimeConfig } from "../provenance-map/config";
import "../provenance-map/origins.css";
import "./point-picker.css";
import {
  pickAccuracy,
  readDetailedMap,
  saveDetailedMap,
  type PickedPoint,
} from "./pointPicking";
import { TownSearch } from "./TownSearch";
import { getT } from "../i18n";
import { provenanceSitesCatalog } from "../i18n/catalogs/provenanceSites";
const t = getT(provenanceSitesCatalog);

/** The bundled map has nothing more to show past this zoom. */
const OFFLINE_MAX_ZOOM = 9;
const ONLINE_MAX_ZOOM = 19;

const icon = () =>
  divIcon({
    className:
      "provenance-map-marker origins-marker origins-marker--selected point-picker__pin",
    html: '<span aria-hidden="true"></span>',
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });

function parsePoint(
  latitude: string,
  longitude: string,
): [number, number] | null {
  if (!latitude.trim() || !longitude.trim()) return null;
  const lat = Number(latitude);
  const lon = Number(longitude);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}

/**
 * Places one point by tapping the map or dragging the pin. The page owns the values, so typed
 * coordinates move the pin as well. Keyboard: arrows move the map, "Place at the centre" drops
 * the pin there.
 */
export function PointPicker({
  latitude,
  longitude,
  accuracy,
  disabled,
  onPick,
  onClear,
}: {
  latitude: string;
  longitude: string;
  accuracy: string;
  disabled: boolean;
  onPick: (point: PickedPoint) => void;
  onClear: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const basemapRef = useRef<BasemapController | null>(null);
  const markerRef = useRef<LeafletMarker | null>(null);
  const circleRef = useRef<Circle | null>(null);
  const [detailed, setDetailed] = useState(
    () => mapRuntimeConfig.onlineConfigured && readDetailedMap(),
  );
  const [tileFailed, setTileFailed] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [satelliteUnavailable, setSatelliteUnavailable] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  const online = detailed && !tileFailed;
  const point = parsePoint(latitude, longitude);

  // Leaflet handlers live as long as the map; they read the current props from here.
  const current = useRef({ online, disabled, onPick });
  useEffect(() => {
    current.current = { online, disabled, onPick };
  });
  const pick = useCallback((lat: number, lng: number) => {
    const map = mapRef.current;
    if (!map || current.current.disabled) return;
    setLocationMessage("");
    current.current.onPick({
      latitude: lat.toFixed(6),
      longitude: lng.toFixed(6),
      accuracyM: pickAccuracy(lat, map.getZoom(), current.current.online),
    });
  }, []);

  const initialPoint = useRef(point);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const map = createMap(element, {
      zoomAnimation: !still,
      fadeAnimation: !still,
      markerZoomAnimation: !still,
      inertia: !still,
      minZoom: 1,
      maxZoom: OFFLINE_MAX_ZOOM,
      worldCopyJump: true,
    });
    if (initialPoint.current) map.setView(initialPoint.current, 7);
    else map.setView([20, 0], 1);
    mapRef.current = map;
    const basemap = new AbortController();
    addBasemap(map, basemap.signal, {
      onSatelliteStatus: (status) => {
        if (!basemap.signal.aborted)
          setSatelliteUnavailable(status === "unavailable");
      },
    })
      .then((controller) => {
        if (!basemap.signal.aborted) basemapRef.current = controller;
      })
      .catch(() => {
        if (!basemap.signal.aborted) setMapFailed(true);
      });
    map.on("click", (event) => {
      const { lat, lng } = event.latlng.wrap();
      pick(lat, lng);
    });
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (element.clientWidth > 0)
              map.invalidateSize({ pan: false, animate: false });
          });
    observer?.observe(element);
    return () => {
      basemap.abort();
      basemapRef.current = null;
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      circleRef.current = null;
    };
  }, [pick]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setMaxZoom(online ? ONLINE_MAX_ZOOM : OFFLINE_MAX_ZOOM);
    if (!online) return;
    const layer = tileLayer(mapRuntimeConfig.tileUrl, {
      attribution: mapRuntimeConfig.attribution,
      // Only the app origin leaves, as in the collection origins map.
      referrerPolicy: "strict-origin-when-cross-origin",
    }).addTo(map);
    layer.on("tileerror", () => {
      setTileFailed(true);
    });
    return () => {
      layer.remove();
    };
  }, [online]);

  const lat = point?.[0];
  const lon = point?.[1];
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (lat === undefined || lon === undefined) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    if (!markerRef.current) {
      const pin = createMarker([lat, lon], {
        icon: icon(),
        draggable: true,
        keyboard: false,
        title: t("pointPicker.pin"),
      }).addTo(map);
      pin.on("dragend", () => {
        const moved = pin.getLatLng().wrap();
        pick(moved.lat, moved.lng);
      });
      markerRef.current = pin;
    } else markerRef.current.setLatLng([lat, lon]);
    if (!map.getBounds().contains([lat, lon]))
      map.panTo([lat, lon], { animate: false });
  }, [lat, lon, pick]);

  useEffect(() => {
    const dragging = markerRef.current?.dragging;
    if (disabled) dragging?.disable();
    else dragging?.enable();
  }, [disabled, lat, lon]);

  const radius = Number(accuracy);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || lat === undefined || lon === undefined || !(radius > 0)) return;
    const ring = circle([lat, lon], {
      radius,
      color: "var(--primary)",
      fillOpacity: 0.08,
      weight: 1,
      interactive: false,
    }).addTo(map);
    circleRef.current = ring;
    return () => {
      ring.remove();
      circleRef.current = null;
    };
  }, [lat, lon, radius]);

  async function locate() {
    setLocating(true);
    setLocationMessage("");
    const outcome = await requestCurrentPosition();
    setLocating(false);
    if (outcome.status !== "ready") {
      setLocationMessage(
        outcome.status === "denied"
          ? t("pointPicker.locationDenied")
          : t("pointPicker.locationUnavailable"),
      );
      return;
    }
    current.current.onPick(outcome.fix);
    const map = mapRef.current;
    map?.setView(
      [Number(outcome.fix.latitude), Number(outcome.fix.longitude)],
      Math.min(15, map.getMaxZoom()),
    );
  }

  return (
    <div className="point-picker">
      <TownSearch
        disabled={disabled}
        onChoose={(town) => {
          const map = mapRef.current;
          // Close enough to recognise the surroundings; the point is still the person's to place.
          map?.setView(
            [town.latitude, town.longitude],
            Math.min(12, map.getMaxZoom()),
          );
        }}
      />
      <SatelliteNotice
        unavailable={satelliteUnavailable}
        onRetry={() => {
          basemapRef.current?.retrySatellite();
        }}
      />
      <div
        ref={container}
        className="provenance-map point-picker__map"
        role="region"
        aria-label={t("pointPicker.map")}
      />
      <div className="point-picker__actions">
        <button
          type="button"
          className="button--secondary"
          disabled={disabled || locating}
          onClick={() => void locate()}
        >
          {locating
            ? t("pointPicker.locating")
            : t("pointPicker.useMyPosition")}
        </button>
        <button
          type="button"
          className="button--quiet"
          disabled={disabled}
          onClick={() => {
            const centre = mapRef.current?.getCenter().wrap();
            if (centre) pick(centre.lat, centre.lng);
          }}
        >
          {t("pointPicker.placeAtCentre")}
        </button>
        {point && (
          <button
            type="button"
            className="button--quiet"
            disabled={disabled}
            onClick={onClear}
          >
            {t("pointPicker.clearPoint")}
          </button>
        )}
      </div>
      <p className="field-help" role="status">
        {locationMessage ||
          (point
            ? radius >= 1000
              ? t("pointPicker.pointWithinKm", {
                  point: `${latitude}, ${longitude}`,
                  kilometres: Math.round(radius / 100) / 10,
                })
              : radius > 0
                ? t("pointPicker.pointWithin", {
                    point: `${latitude}, ${longitude}`,
                    metres: radius,
                  })
                : t("pointPicker.point", { point: `${latitude}, ${longitude}` })
            : t("pointPicker.tapTheMap"))}
      </p>
      {mapRuntimeConfig.onlineConfigured && !tileFailed && (
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={detailed}
            onChange={(event) => {
              setDetailed(event.currentTarget.checked);
              saveDetailedMap(event.currentTarget.checked);
            }}
          />
          {t("pointPicker.detailedMap")}
        </label>
      )}
      <p className="field-help">
        {mapFailed
          ? t("pointPicker.mapUnavailable")
          : tileFailed
            ? t("pointPicker.detailedMapUnavailable")
            : online
              ? t("pointPicker.detailedMapDiscloses")
              : mapRuntimeConfig.onlineConfigured
                ? t("pointPicker.approximateTurnOn")
                : t("pointPicker.approximate")}
      </p>
    </div>
  );
}
