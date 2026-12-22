import { useEffect, useRef, useState } from "react";
import { getT } from "../i18n";
import { fieldCaptureCatalog } from "../i18n/catalogs/fieldCapture";
import { mapRuntimeConfig } from "../provenance-map/config";
import { CoordinateFields } from "../provenance-sites/CoordinateFields";
import type { ExifCoordinates } from "./exifGps";
import { LOW_ACCURACY_THRESHOLD_M } from "./geolocation";

const t = getT(fieldCaptureCatalog);

export type PositionStatus =
  | "idle"
  | "loading"
  | "ready"
  | "denied"
  | "timeout"
  | "unavailable"
  | "insecure";

function MiniMapPreview({
  latitude,
  longitude,
}: {
  latitude: number;
  longitude: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const tileUrl = mapRuntimeConfig.tileUrl;
  const online = typeof navigator === "undefined" ? true : navigator.onLine;

  useEffect(() => {
    const element = containerRef.current;
    if (!element || !tileUrl || !online) return;
    let active = true;
    let cleanup: (() => void) | undefined;

    void import("leaflet").then((leaflet) => {
      if (!active || !containerRef.current) return;
      const map = leaflet.map(containerRef.current, {
        center: [latitude, longitude],
        zoom: 15,
        zoomControl: false,
        attributionControl: false,
        dragging: false,
        scrollWheelZoom: false,
        doubleClickZoom: false,
        boxZoom: false,
        keyboard: false,
      });
      leaflet.tileLayer(tileUrl, { maxZoom: 19 }).addTo(map);
      leaflet
        .circleMarker([latitude, longitude], {
          radius: 7,
          color: "#153a2c",
          fillColor: "#2e7d5b",
          fillOpacity: 0.85,
          weight: 2,
        })
        .addTo(map);
      cleanup = () => {
        map.remove();
      };
    });

    return () => {
      active = false;
      cleanup?.();
    };
  }, [latitude, longitude, tileUrl, online]);

  if (!tileUrl || !online) return null;
  return (
    <div
      ref={containerRef}
      className="field-capture-map"
      aria-label={t("positionCard.mapPreviewLabel")}
    />
  );
}

export function PositionCard({
  status,
  latitude,
  longitude,
  accuracyM,
  isManual,
  exifFallback,
  disabled,
  onRequestPosition,
  onManualChange,
  onUseExif,
  onClear,
}: {
  status: PositionStatus;
  latitude: string;
  longitude: string;
  accuracyM: number | null;
  isManual: boolean;
  exifFallback: ExifCoordinates | null;
  disabled: boolean;
  onRequestPosition: () => void;
  onManualChange: (latitude: string, longitude: string) => void;
  onUseExif: (coords: ExifCoordinates) => void;
  onClear: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const hasCoords = Boolean(latitude.trim() && longitude.trim());
  const latNum = Number(latitude);
  const lonNum = Number(longitude);
  // A half-entered position is something to correct, so its fields stay on the page.
  const partial = Boolean(latitude.trim()) !== Boolean(longitude.trim());
  const validPair =
    hasCoords &&
    Number.isFinite(latNum) &&
    Number.isFinite(lonNum) &&
    latNum >= -90 &&
    latNum <= 90 &&
    lonNum >= -180 &&
    lonNum <= 180;
  const lowAccuracy =
    !isManual && accuracyM !== null && accuracyM > LOW_ACCURACY_THRESHOLD_M;

  return (
    <section
      className="field-capture-card"
      aria-label={t("positionCard.position")}
    >
      <div className="field-capture-card__header">
        <h2 className="field-capture-card__title">
          {t("positionCard.position")}
        </h2>
        <div className="field-capture-card__actions">
          <button
            type="button"
            className="button button--secondary"
            disabled={disabled || status === "loading"}
            onClick={onRequestPosition}
          >
            {status === "loading"
              ? t("positionCard.gettingPosition")
              : t("positionCard.useMyPosition")}
          </button>
          <button
            type="button"
            className="button button--quiet"
            disabled={disabled}
            onClick={() => {
              setEditing((prev) => !prev);
            }}
          >
            {editing
              ? t("positionCard.hideEditor")
              : t("positionCard.editCoordinates")}
          </button>
        </div>
      </div>

      {validPair ? (
        <div className="field-capture-coords">
          <div className="field-capture-coords__summary">
            <code className="field-capture-coords__value">
              {t("positionCard.coordinatesSummary", {
                latitude: latNum.toFixed(6),
                longitude: lonNum.toFixed(6),
              })}
            </code>
            {!isManual && accuracyM !== null && (
              <span className="field-capture-badge">
                {t("positionCard.accuracy", {
                  metres: String(Math.round(accuracyM)),
                })}
              </span>
            )}
            <button
              type="button"
              className="button button--quiet"
              disabled={disabled}
              onClick={onClear}
            >
              {t("positionCard.clearCoordinates")}
            </button>
          </div>
          {isManual && (
            <p className="field-help">{t("positionCard.manualPosition")}</p>
          )}
          <MiniMapPreview latitude={latNum} longitude={lonNum} />
        </div>
      ) : (
        status !== "loading" && (
          <p className="field-help">{t("positionCard.noPosition")}</p>
        )
      )}

      {lowAccuracy && (
        <div
          className="field-capture-notice field-capture-notice--warning"
          role="status"
        >
          {t("positionCard.lowAccuracy", {
            metres: String(Math.round(accuracyM)),
          })}
        </div>
      )}

      {status === "denied" && (
        <div
          className="field-capture-notice field-capture-notice--warning"
          role="status"
        >
          {t("positionCard.denied")}
        </div>
      )}
      {status === "timeout" && (
        <div
          className="field-capture-notice field-capture-notice--warning"
          role="status"
        >
          {t("positionCard.timeout")}
        </div>
      )}
      {status === "unavailable" && (
        <div
          className="field-capture-notice field-capture-notice--warning"
          role="status"
        >
          {t("positionCard.unavailable")}
        </div>
      )}
      {status === "insecure" && (
        <div
          className="field-capture-notice field-capture-notice--warning"
          role="status"
        >
          {t("positionCard.insecure")}
        </div>
      )}

      {exifFallback && !validPair && (
        <div className="field-capture-exif">
          <span>
            {t("positionCard.exifFound", {
              latitude: exifFallback.latitude,
              longitude: exifFallback.longitude,
            })}
          </span>
          <button
            type="button"
            className="button button--secondary"
            disabled={disabled}
            onClick={() => {
              onUseExif(exifFallback);
            }}
          >
            {t("positionCard.usePhotoPosition")}
          </button>
        </div>
      )}

      {(editing || partial) && (
        <CoordinateFields
          latitude={latitude}
          longitude={longitude}
          disabled={disabled}
          onChange={onManualChange}
        />
      )}
    </section>
  );
}
