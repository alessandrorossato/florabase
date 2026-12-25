import { useId, useRef, type KeyboardEvent } from "react";
import { getT } from "../i18n";
import { mapsCatalog } from "../i18n/catalogs/maps";
import {
  MAP_STYLES,
  useMapStyle,
  useSatelliteEnabled,
  type MapStyle,
} from "./mapStyle";
const t = getT(mapsCatalog);

const styleLabels: Record<MapStyle, string> = {
  plain: t("mapStyle.plain"),
  relief: t("mapStyle.relief"),
  satellite: t("mapStyle.satellite"),
};

/**
 * Shared Plain / Relief / Satellite segmented radio group for the four map pages.
 * Without Satellite when the operator disables it (`mapSatelliteEnabled: false`); Plain and
 * Relief stay, because both are offline and a remembered Plain must remain changeable.
 */
export function MapStyleControl() {
  const satelliteEnabled = useSatelliteEnabled();
  const [style, setStyle] = useMapStyle();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const labelId = useId();
  const hintId = useId();

  const styles = satelliteEnabled
    ? MAP_STYLES
    : MAP_STYLES.filter((value) => value !== "satellite");

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = styles.length - 1;
    const next =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? index === last
          ? 0
          : index + 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? index === 0
            ? last
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    setStyle(styles[next]);
    buttons.current[next]?.focus();
  }

  return (
    <div className="map-style-control">
      <div className="map-style-control__row">
        <span id={labelId} className="map-style-control__label">
          {t("mapStyle.mapStyle")}
        </span>
        <div
          className="segmented-control map-style-control__group"
          role="radiogroup"
          aria-labelledby={labelId}
          aria-describedby={satelliteEnabled ? hintId : undefined}
        >
          {styles.map((value, index) => (
            <button
              key={value}
              ref={(element) => {
                buttons.current[index] = element;
              }}
              type="button"
              role="radio"
              aria-checked={style === value}
              tabIndex={style === value ? 0 : -1}
              onClick={() => {
                setStyle(value);
              }}
              onKeyDown={(event) => {
                move(event, index);
              }}
            >
              {styleLabels[value]}
            </button>
          ))}
        </div>
      </div>
      {satelliteEnabled && (
        <span id={hintId} className="map-style-control__hint">
          {t("mapStyle.satelliteHint")}
        </span>
      )}
    </div>
  );
}
