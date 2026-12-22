import { useEffect, useRef, useState } from "react";
import {
  decimalToDms,
  dmsToDecimal,
  type CoordinateAxis,
  type DmsCoordinate,
} from "./coordinates";
import { Field, FieldGroup } from "../components/form/Field";
import { getT } from "../i18n";
import { provenanceSitesCatalog } from "../i18n/catalogs/provenanceSites";
const t = getT(provenanceSitesCatalog);

export function CoordinateFields({
  latitude,
  longitude,
  disabled,
  onChange,
}: {
  latitude: string;
  longitude: string;
  disabled: boolean;
  onChange: (latitude: string, longitude: string) => void;
}) {
  const [mode, setMode] = useState<"decimal" | "dms">("decimal");
  const [parts, setParts] = useState({
    latitude: decimalToDms(latitude, "latitude"),
    longitude: decimalToDms(longitude, "longitude"),
  });
  const lat = useRef<HTMLInputElement>(null),
    lon = useRef<HTMLInputElement>(null);
  useEffect(() => {
    lat.current?.setCustomValidity(
      mode === "dms"
        ? (dmsToDecimal(parts.latitude, "latitude").error ?? "")
        : "",
    );
    lon.current?.setCustomValidity(
      mode === "dms"
        ? (dmsToDecimal(parts.longitude, "longitude").error ?? "")
        : "",
    );
  }, [parts, mode]);
  function switchMode(next: "decimal" | "dms") {
    if (next === mode) return;
    if (next === "decimal") {
      const first = dmsToDecimal(parts.latitude, "latitude").error
        ? lat
        : dmsToDecimal(parts.longitude, "longitude").error
          ? lon
          : null;
      if (first) {
        first.current?.reportValidity();
        first.current?.focus();
        return;
      }
    } else
      setParts({
        latitude: decimalToDms(latitude, "latitude"),
        longitude: decimalToDms(longitude, "longitude"),
      });
    setMode(next);
  }
  function update(
    axis: CoordinateAxis,
    key: keyof DmsCoordinate,
    value: string,
  ) {
    const next = { ...parts, [axis]: { ...parts[axis], [key]: value } };
    setParts(next);
    const a = dmsToDecimal(next.latitude, "latitude"),
      b = dmsToDecimal(next.longitude, "longitude");
    if (!a.error && !b.error) onChange(a.value, b.value);
  }
  return (
    <div className="coordinate-editor field--full">
      <fieldset className="coordinate-mode">
        <legend>{t("coordinateFields.coordinateInput")}</legend>
        <label>
          <input
            type="radio"
            name="coordinate-mode"
            checked={mode === "decimal"}
            disabled={disabled}
            onChange={() => {
              switchMode("decimal");
            }}
          />
          {t("coordinateFields.decimalDegrees")}
        </label>
        <label>
          <input
            type="radio"
            name="coordinate-mode"
            checked={mode === "dms"}
            disabled={disabled}
            onChange={() => {
              switchMode("dms");
            }}
          />
          {t("coordinateFields.degreesMinutesSeconds")}
        </label>
      </fieldset>
      <div className="coordinate-fields">
        {(["latitude", "longitude"] as const).map((axis) => {
          const title =
            axis === "latitude"
              ? t("coordinateFields.latitude")
              : t("coordinateFields.longitude");
          return mode === "decimal" ? (
            <Field
              key={axis}
              name={axis}
              id={`site-${axis}`}
              label={t("coordinateFields.wgs84Decimal", { title })}
            >
              {(control) => (
                <input
                  {...control}
                  type="number"
                  step="any"
                  min={axis === "latitude" ? -90 : -180}
                  max={axis === "latitude" ? 90 : 180}
                  disabled={disabled}
                  value={axis === "latitude" ? latitude : longitude}
                  onChange={(event) => {
                    onChange(
                      axis === "latitude"
                        ? event.currentTarget.value
                        : latitude,
                      axis === "longitude"
                        ? event.currentTarget.value
                        : longitude,
                    );
                  }}
                />
              )}
            </Field>
          ) : (
            <FieldGroup
              key={axis}
              name={axis}
              label={title}
              help={t("coordinateFields.minutes059Seconds0")}
              className="dms-coordinate"
            >
              <div className="dms-parts">
                {(["degrees", "minutes", "seconds"] as const).map((key) => (
                  <Field
                    key={key}
                    name={`${axis}.${key}`}
                    id={`site-${axis}-${key}`}
                    label={key[0].toUpperCase() + key.slice(1)}
                  >
                    {(control) => (
                      <input
                        {...control}
                        ref={
                          key === "degrees"
                            ? axis === "latitude"
                              ? lat
                              : lon
                            : undefined
                        }
                        type="number"
                        min={0}
                        max={
                          key === "degrees"
                            ? axis === "latitude"
                              ? 90
                              : 180
                            : key === "minutes"
                              ? 59
                              : undefined
                        }
                        step={key === "seconds" ? "any" : "1"}
                        disabled={disabled}
                        value={parts[axis][key]}
                        onChange={(event) => {
                          update(axis, key, event.currentTarget.value);
                        }}
                      />
                    )}
                  </Field>
                ))}
                <Field
                  name={`${axis}.direction`}
                  id={`site-${axis}-direction`}
                  label={t("coordinateFields.hemisphere")}
                >
                  {(control) => (
                    <select
                      {...control}
                      disabled={disabled}
                      value={parts[axis].direction}
                      onChange={(event) => {
                        update(axis, "direction", event.currentTarget.value);
                      }}
                    >
                      {(axis === "latitude" ? ["N", "S"] : ["E", "W"]).map(
                        (value) => (
                          <option key={value} value={value}>
                            {value}
                          </option>
                        ),
                      )}
                    </select>
                  )}
                </Field>
              </div>
            </FieldGroup>
          );
        })}
      </div>
    </div>
  );
}
