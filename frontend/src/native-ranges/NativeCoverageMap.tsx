import { HoverPhotoStrip } from "../maps/HoverPhotos";
import { ActionButton } from "../components/Action";
import { useId, useRef, useState, type RefObject, type ReactNode } from "react";
import { MapFrame, MapMessage, MapPanel } from "../maps/MapFrame";
import { MapLegend } from "../maps/MapLegend";
import { TerritoryLayer } from "../maps/TerritoryLayer";
import { TaskDialog } from "../components/TaskDialog";
import { BotanicalName } from "../components/ReferenceUI";
import {
  TerritoryInspector,
  type InspectedTerritory,
} from "./TerritoryInspector";
import type { Filters, RangeIdentity, Territory } from "./api";
import { coverageScale } from "./coverageScale";
import { mapCoverage, type Geometry } from "./geometry";
import { getT } from "../i18n";
import { nativeRangesCatalog } from "../i18n/catalogs/nativeRanges";
import { regionNames as interfaceRegionNames } from "../i18n/format";
const t = getT(nativeRangesCatalog);

export type GeometryState =
  { status: "loading" | "error" } | { status: "ready"; data: Geometry };

/** Smaller than this many pixels, a territory gets an outline of its own color to stay visible. */
const SMALL = 6;

export interface TerritorySelection {
  codes: string[];
  onChange: (codes: string[]) => void;
}

export interface IntroducedTerritory {
  source_code: string;
  name: string;
  areas: string[];
}

export interface NativeCoveragePanelContext {
  territories: InspectedTerritory[];
  unavailableCodes: string[];
  codes: string[];
  toggle: (code: string) => void;
  clear: () => void;
}

function CustomPanel({
  render,
  territories,
  unavailableCodes,
  codes,
  toggle,
  clear,
}: NativeCoveragePanelContext & {
  render: (context: NativeCoveragePanelContext) => ReactNode;
}) {
  return (
    <>
      {render({
        territories,
        unavailableCodes,
        codes,
        toggle,
        clear,
      })}
    </>
  );
}

export function NativeCoverageMap({
  territories,
  introducedTerritories,
  geometry,
  selected = false,
  wheelZoom,
  retry,
  contributors,
  coverageRef,
  filters,
  identities,
  comparisonIds,
  colors,
  remove,
  evidence,
  showEvidence,
  evidenceRef,
  territorySelection,
  scopeLabel,
  hoverPhotos = false,
  territoryPhotos,
  renderPanel,
}: {
  /** "Photos on hover": identity covers in the hover preview (UI-POLISH-003 B1). */
  hoverPhotos?: boolean;
  /** Photos for a territory whose identities this map does not hold (overview). */
  territoryPhotos?: (code: string) => ReactNode;
  territorySelection?: TerritorySelection;
  scopeLabel?: string;
  territories: (Territory & { identity_ids?: string[] })[];
  introducedTerritories?: IntroducedTerritory[];
  geometry: GeometryState;
  selected?: boolean;
  wheelZoom?: boolean;
  retry: () => void;
  contributors?: Partial<Record<string, string[]>>;
  coverageRef?: RefObject<HTMLDivElement | null>;
  evidenceRef?: RefObject<HTMLButtonElement | null>;
  filters?: Filters;
  identities?: RangeIdentity[];
  comparisonIds?: string[];
  colors?: Record<string, string>;
  remove?: (id: string) => void;
  evidence?: ReactNode;
  showEvidence?: (id: string) => void;
  /** Custom side-panel content (used on the single-identity Maps tab). */
  renderPanel?: (context: NativeCoveragePanelContext) => ReactNode;
}) {
  const id = useId();
  const [localCodes, setLocalCodes] = useState<string[]>([]);
  const inspectedCodes = territorySelection?.codes ?? localCodes;
  const setInspectedCodes = territorySelection?.onChange ?? setLocalCodes;
  const [aboutOpen, setAboutOpen] = useState(false);
  function toggle(code: string) {
    setInspectedCodes(
      inspectedCodes.includes(code)
        ? inspectedCodes.filter((value) => value !== code)
        : [...inspectedCodes, code],
    );
  }
  const [focusedCode, setFocusedCode] = useState<string | null>(null);
  const [activeFocus, setActiveFocus] = useState<string | null>(null);
  const [hoveredCode, setHoveredCode] = useState<string | null>(null);
  const [previewDismissed, setPreviewDismissed] = useState(false);
  const [contextError, setContextError] = useState(false);
  // A new array for each choice, so choosing the same territory again shows it again.
  const [reveal, setReveal] = useState<number[]>();
  const paths = useRef(new Map<string, SVGPathElement>());
  const mapLabel = t("nativeCoverageMap.nativeRangeMap");
  const aboutButton = (
    <button
      ref={evidenceRef}
      type="button"
      className="button--quiet"
      aria-haspopup="dialog"
      onClick={() => {
        setAboutOpen(true);
      }}
    >
      {t("nativeCoverageMap.aboutThisMapRecordedPlaces")}
    </button>
  );
  // Keep chosen territories visible even when a species/filter change removes their coverage.
  const regionNames = interfaceRegionNames();
  const introducedByCode = new Map(
    (introducedTerritories ?? []).map((item) => [item.source_code, item]),
  );
  const existingCodes = new Set(territories.map((unit) => unit.source_code));
  const displayed: InspectedTerritory[] = [
    ...territories.map((unit) =>
      selected && introducedByCode.has(unit.source_code)
        ? {
            ...unit,
            coverage_label: t("nativeCoverageMap.nativeAndIntroducedCoverage"),
          }
        : unit,
    ),
    ...(introducedTerritories ?? [])
      .filter((item) => !existingCodes.has(item.source_code))
      .map((item) => ({
        id: `introduced-${item.source_code}`,
        source_code: item.source_code,
        name: item.name,
        identity_count: 0,
        identity_ids: [] as string[],
        coverage_label: t("nativeCoverageMap.introducedCoverage"),
      })),
    ...inspectedCodes
      .filter((code) => !existingCodes.has(code) && !introducedByCode.has(code))
      .map((code) => ({
        id: `selected-${code}`,
        source_code: code,
        name: regionNames.of(code) ?? code,
        identity_count: 0,
        identity_ids: [] as string[],
      })),
  ];
  if (!("data" in geometry))
    return (
      <>
        <MapFrame label={mapLabel} footer={aboutButton}>
          <MapMessage>
            {geometry.status === "loading" ? (
              <p role="status">
                {t("nativeCoverageMap.loadingLocalMapBoundaries")}
              </p>
            ) : (
              <div role="alert" className="notice notice--error">
                <p>{t("nativeCoverageMap.mapBoundariesCouldNotLoad")}</p>
                <button type="button" onClick={retry}>
                  {t("nativeCoverageMap.retryMapBoundaries")}
                </button>
              </div>
            )}
          </MapMessage>
        </MapFrame>
        {/* The recorded places do not depend on the drawn boundaries. */}
        {renderPanel && (
          <MapPanel>
            <CustomPanel
              render={renderPanel}
              territories={displayed}
              unavailableCodes={[]}
              codes={inspectedCodes}
              toggle={toggle}
              clear={() => {
                setInspectedCodes([]);
              }}
            />
          </MapPanel>
        )}
        {aboutOpen && (
          <TaskDialog
            title={t("nativeCoverageMap.dataAndLimitations")}
            className="native-evidence-dialog"
            dismissOnBackdrop
            onClose={() => {
              setAboutOpen(false);
            }}
          >
            <ActionButton
              variant="secondary"
              type="button"
              onClick={() => {
                setAboutOpen(false);
              }}
            >
              {t("nativeCoverageMap.done")}
            </ActionButton>
            {evidence}
          </TaskDialog>
        )}
      </>
    );
  const data = geometry.data;
  const { available, unavailable } = mapCoverage(displayed, data);
  const hasNative = available.some((unit) => unit.identity_count > 0);
  const hasIntroduced =
    selected &&
    available.some((unit) => introducedByCode.has(unit.source_code));
  const hasOverlap =
    selected &&
    available.some(
      (unit) =>
        unit.identity_count > 0 && introducedByCode.has(unit.source_code),
    );
  const maximum = Math.max(0, ...available.map((unit) => unit.identity_count));
  const bins = coverageScale(maximum);
  const units = new Map(available.map((unit) => [unit.source_code, unit]));
  const inspected = inspectedCodes;
  const colorLayers = Boolean(
    colors && identities?.length && identities.length <= 5,
  );
  const preview = previewDismissed
    ? undefined
    : units.get(hoveredCode ?? activeFocus ?? "");
  const tabCode = units.has(focusedCode ?? "")
    ? focusedCode
    : available[0]?.source_code;
  const outlines = [
    ...new Set([...inspected, hoveredCode, activeFocus]),
  ].filter((code): code is string => Boolean(code && units.has(code)));
  const title = selected
    ? t("nativeCoverageMap.recordedNativeRangeMapFor")
    : contributors
      ? t("nativeCoverageMap.selectedSpeciesRecordedNativeRange")
      : t("nativeCoverageMap.collectionRecordedNativeRangeCoverage");
  function unitLabel(unit: Territory) {
    const intro = selected ? introducedByCode.get(unit.source_code) : undefined;
    if (intro && unit.identity_count > 0) {
      return intro.areas.length > 0
        ? t("nativeCoverageMap.nativeAndIntroducedAreasLabel", {
            name: unit.name,
            areas: intro.areas.join(", "),
          })
        : t("nativeCoverageMap.nativeAndIntroducedLabel", { name: unit.name });
    }
    if (intro) {
      return intro.areas.length > 0
        ? t("nativeCoverageMap.introducedOnlyAreasLabel", {
            name: unit.name,
            areas: intro.areas.join(", "),
          })
        : t("nativeCoverageMap.introducedOnlyLabel", { name: unit.name });
    }
    return t("nativeCoverageMap.nameCountIdentitiesCount", {
      count: unit.identity_count,
      name: unit.name,
    });
  }
  return (
    <>
      <span className="sr-only" aria-live="polite">
        {t("nativeCoverageMap.selectedTerritories", {
          value:
            inspected
              .map(
                (code) =>
                  displayed.find((unit) => unit.source_code === code)?.name ??
                  code,
              )
              .join(", ") || "none",
        })}
      </span>
      <MapFrame
        label={mapLabel}
        footer={
          <>
            {contextError && (
              <p role="status" className="notice">
                {t("nativeCoverageMap.mapBackgroundUnavailable")}
              </p>
            )}
            {!available.length && (
              <p role="status" className="notice">
                {contributors
                  ? t("nativeCoverageMap.noChosenSpeciesHasMapped")
                  : t("nativeCoverageMap.noRecordedRangeBoundariesCan")}
              </p>
            )}
            {colorLayers ? (
              <p className="field-help native-overlap-key">
                <span className="native-overlap-swatch" aria-hidden="true" />
                {t("nativeCoverageMap.stripesCombineTheColorsOf")}
              </p>
            ) : (
              <MapLegend
                label={
                  selected
                    ? t("nativeCoverageMap.recordedRange")
                    : contributors
                      ? t(
                          "nativeCoverageMap.distinctSelectedSpeciesPerTerritory",
                        )
                      : t(
                          "nativeCoverageMap.distinctRepresentedIdentitiesPerTerritory",
                        )
                }
                items={[
                  ...(selected && hasNative
                    ? [
                        {
                          label: t("nativeCoverageMap.recordedCoverage"),
                          color: "var(--native-count-high)",
                        },
                      ]
                    : !selected
                      ? bins
                      : []),
                  ...(hasIntroduced
                    ? [
                        {
                          label: t("nativeCoverageMap.introducedCoverage"),
                          color:
                            "repeating-linear-gradient(45deg, var(--introduced-range) 0 4px, var(--introduced-range-stripe) 4px 7px)",
                        },
                      ]
                    : []),
                  ...(hasOverlap
                    ? [
                        {
                          label: t(
                            "nativeCoverageMap.nativeAndIntroducedCoverage",
                          ),
                          color:
                            "repeating-linear-gradient(45deg, var(--native-count-high) 0 4px, var(--introduced-range) 4px 7px)",
                        },
                      ]
                    : []),
                  {
                    label: t("nativeCoverageMap.noMappedCoverage"),
                    color: "var(--native-land)",
                  },
                ]}
              />
            )}
            <p className="map-frame__note">
              {t("nativeCoverageMap.unshadedMeansNoMappedCoverage")}
            </p>
            {aboutButton}
          </>
        }
      >
        <TerritoryLayer
          label={mapLabel}
          wheelZoom={wheelZoom}
          world={data.world}
          frames={available
            .filter(
              (unit) =>
                unit.identity_count > 0 ||
                (selected && introducedByCode.has(unit.source_code)),
            )
            .map((unit) => data.frames[unit.source_code])}
          reveal={reveal}
          onContextError={() => {
            setContextError(true);
          }}
        >
          {(unitsPerPixel) => (
            <svg
              className="native-map"
              viewBox={`0 0 ${String(data.world)} ${String(data.world)}`}
              role="img"
              aria-label={t("nativeCoverageMap.nativeRangeMapGraphic", {
                title,
              })}
              aria-describedby={`${id}-desc`}
            >
              <desc id={`${id}-desc`}>
                {t("nativeCoverageMap.coveredTerritoryButtonsShowRecorded")}
              </desc>
              <defs>
                {hasIntroduced && (
                  <pattern
                    id={`${id}-introduced`}
                    patternUnits="userSpaceOnUse"
                    width="8"
                    height="8"
                    patternTransform={`scale(${String(unitsPerPixel)}) rotate(45)`}
                  >
                    <rect width="8" height="8" fill="var(--introduced-range)" />
                    <rect
                      x="0"
                      y="0"
                      width="3"
                      height="8"
                      fill="var(--introduced-range-stripe)"
                    />
                  </pattern>
                )}
                {hasOverlap && (
                  <pattern
                    id={`${id}-native-introduced`}
                    patternUnits="userSpaceOnUse"
                    width="8"
                    height="8"
                    patternTransform={`scale(${String(unitsPerPixel)}) rotate(45)`}
                  >
                    <rect
                      width="8"
                      height="8"
                      fill="var(--native-count-high)"
                    />
                    <rect
                      x="0"
                      y="0"
                      width="3"
                      height="8"
                      fill="var(--introduced-range)"
                    />
                  </pattern>
                )}
                {colorLayers &&
                  available.map((unit) => {
                    const ids = (
                      unit.identity_ids ??
                      identities
                        ?.filter(
                          (identity) =>
                            identities.length === 1 && identity.matches_filters,
                        )
                        .map((identity) => identity.id) ??
                      []
                    ).filter((key) => colors?.[key]);
                    if (ids.length < 2) return null;
                    return (
                      <pattern
                        key={unit.source_code}
                        id={`${id}-overlap-${unit.source_code}`}
                        patternUnits="userSpaceOnUse"
                        width={ids.length * 5}
                        height={ids.length * 5}
                        patternTransform={`scale(${String(unitsPerPixel)}) rotate(35)`}
                      >
                        {ids.map((key, index) => (
                          <rect
                            key={key}
                            x={index * 5}
                            y="0"
                            width="5"
                            height={ids.length * 5}
                            fill={colors?.[key]}
                          />
                        ))}
                      </pattern>
                    );
                  })}
                {outlines.map((code) => (
                  <clipPath id={`${id}-clip-${code}`} key={code}>
                    <path
                      d={data.units[code]}
                      fillRule="evenodd"
                      clipRule="evenodd"
                    />
                  </clipPath>
                ))}
              </defs>
              <g className="native-coverage-layer">
                {available.map((unit) => {
                  const code = unit.source_code;
                  const [left, top, right, bottom] = data.frames[code];
                  const small =
                    Math.max(right - left, bottom - top) <
                    SMALL * unitsPerPixel;
                  const intro = selected
                    ? introducedByCode.get(code)
                    : undefined;
                  const isEmpty = unit.identity_count === 0 && !intro;
                  const fill = isEmpty
                    ? "var(--native-land)"
                    : selected && intro && unit.identity_count > 0
                      ? `url(#${id}-native-introduced)`
                      : selected && intro
                        ? `url(#${id}-introduced)`
                        : colorLayers
                          ? (() => {
                              const ids = (
                                unit.identity_ids ??
                                identities
                                  ?.filter(
                                    (identity) =>
                                      identities.length === 1 &&
                                      identity.matches_filters,
                                  )
                                  .map((identity) => identity.id) ??
                                []
                              ).filter((key) => colors?.[key]);
                              return ids.length > 1
                                ? t("nativeCoverageMap.urlOverlap", {
                                    id,
                                    code,
                                  })
                                : colors?.[ids[0]];
                            })()
                          : bins.find((bin) => unit.identity_count <= bin.to)
                              ?.color;
                  return (
                    <path
                      key={code}
                      d={data.units[code]}
                      fillRule="evenodd"
                      fill={fill}
                      stroke={small ? fill : undefined}
                      data-small={small || undefined}
                      data-empty={isEmpty || undefined}
                      className="native-territory"
                      ref={(element) => {
                        if (element) paths.current.set(code, element);
                        else paths.current.delete(code);
                      }}
                      role="button"
                      tabIndex={code === tabCode ? 0 : -1}
                      aria-label={unitLabel(unit)}
                      aria-describedby={
                        preview?.source_code === code
                          ? `${id}-preview`
                          : undefined
                      }
                      aria-pressed={inspected.includes(code)}
                      onFocus={(event) => {
                        // Under a pointer the territory is on screen already, and moving the
                        // map between press and release would lose the click.
                        if (event.currentTarget.matches(":focus-visible"))
                          setReveal([...data.frames[code]]);
                        setFocusedCode(code);
                        setActiveFocus(code);
                        setPreviewDismissed(false);
                      }}
                      onBlur={() => {
                        setActiveFocus(null);
                      }}
                      onMouseEnter={() => {
                        setHoveredCode(code);
                        setPreviewDismissed(false);
                      }}
                      onMouseLeave={() => {
                        setHoveredCode(null);
                      }}
                      onClick={() => {
                        toggle(code);
                        setFocusedCode(code);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          // Dismissing the preview uses this Escape; full screen stays.
                          if (preview) event.preventDefault();
                          setPreviewDismissed(true);
                          return;
                        }
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          toggle(code);
                          return;
                        }
                        const index = available.findIndex(
                          (item) => item.source_code === code,
                        );
                        let next: number;
                        if (event.key === "Home") next = 0;
                        else if (event.key === "End")
                          next = available.length - 1;
                        else if (
                          event.key === "ArrowRight" ||
                          event.key === "ArrowDown"
                        )
                          next = (index + 1) % available.length;
                        else if (
                          event.key === "ArrowLeft" ||
                          event.key === "ArrowUp"
                        )
                          next =
                            (index + available.length - 1) % available.length;
                        else return;
                        event.preventDefault();
                        paths.current.get(available[next].source_code)?.focus();
                      }}
                    />
                  );
                })}
              </g>
              {/* Fixed boundaries never compete with interactive fills or thicker selected edges. */}
              <g
                className="native-boundary-layer"
                aria-hidden="true"
                pointerEvents="none"
              >
                {available.map(({ source_code: code }) => (
                  <path
                    key={code}
                    d={data.units[code]}
                    fill="none"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </g>
              {/* Clip emphasis inside its own territory, above every fill; neighboring land is untouched. */}
              <g
                className="native-emphasis-layer"
                aria-hidden="true"
                pointerEvents="none"
              >
                {outlines.map((code) => (
                  <g key={code} clipPath={`url(#${id}-clip-${code})`}>
                    <path
                      className="native-emphasis-casing"
                      d={data.units[code]}
                      fill="none"
                      vectorEffect="non-scaling-stroke"
                    />
                    {inspected.includes(code) && (
                      <path
                        className="native-selected-outline"
                        d={data.units[code]}
                        fill="none"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                    {code === hoveredCode && (
                      <path
                        className="native-hover-outline"
                        d={data.units[code]}
                        fill="none"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                    {code === activeFocus && (
                      <path
                        className="native-focus-outline"
                        d={data.units[code]}
                        fill="none"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                  </g>
                ))}
              </g>
            </svg>
          )}
        </TerritoryLayer>
        {preview && (
          <div
            id={`${id}-preview`}
            role="tooltip"
            className="native-map-preview"
          >
            <strong>{preview.name}</strong>
            <span>
              {preview.coverage_label ?? (
                <>
                  {preview.identity_count}{" "}
                  {contributors
                    ? t("nativeCoverageMap.selectedSpecies")
                    : t("nativeCoverageMap.representedIdentities2", {
                        count: preview.identity_count,
                      })}
                </>
              )}
            </span>
            {contributors?.[preview.id] && (
              <small>
                {(contributors[preview.id] ?? []).slice(0, 3).join(" · ")}
                {(contributors[preview.id] ?? []).length > 3 ? " · …" : ""}
              </small>
            )}
            <small>{t("nativeCoverageMap.drawingCoverage")}</small>
            {hoverPhotos &&
              (preview.identity_ids && identities ? (
                <HoverPhotoStrip
                  identities={identities.filter((identity) =>
                    preview.identity_ids?.includes(identity.id),
                  )}
                />
              ) : identities?.length === 1 ? (
                <HoverPhotoStrip identities={identities} />
              ) : (
                territoryPhotos?.(preview.source_code)
              ))}
          </div>
        )}
      </MapFrame>
      <MapPanel>
        <div ref={coverageRef} tabIndex={-1}>
          {renderPanel ? (
            <CustomPanel
              render={renderPanel}
              territories={displayed}
              unavailableCodes={unavailable.map((unit) => unit.source_code)}
              codes={inspected}
              toggle={(code) => {
                if (units.has(code) && !inspected.includes(code))
                  setReveal([...data.frames[code]]);
                toggle(code);
                setFocusedCode(code);
              }}
              clear={() => {
                setInspectedCodes([]);
                paths.current.get(inspected.at(-1) ?? "")?.focus();
              }}
            />
          ) : (
            <TerritoryInspector
              territories={displayed}
              unavailableCodes={unavailable.map((unit) => unit.source_code)}
              codes={inspected}
              toggle={(code) => {
                if (units.has(code) && !inspected.includes(code))
                  setReveal([...data.frames[code]]);
                toggle(code);
                setFocusedCode(code);
              }}
              clear={() => {
                setInspectedCodes([]);
                paths.current.get(inspected.at(-1) ?? "")?.focus();
              }}
              filters={filters}
              scopeLabel={scopeLabel}
              identities={identities}
              comparisonIds={comparisonIds}
              evidence={showEvidence}
              species={
                identities && (
                  <ul
                    className="native-comparison-legend"
                    aria-label={t(
                      "nativeCoverageMap.comparisonSpeciesAndColors",
                    )}
                  >
                    {identities.map((identity) => (
                      <li key={identity.id}>
                        {colorLayers && (
                          <span
                            className="native-color-key"
                            style={{ background: colors?.[identity.id] }}
                            aria-hidden="true"
                          />
                        )}
                        <span>
                          <BotanicalName
                            label={identity.display_label}
                            scientificName={identity.scientific_name}
                          />
                          {!identity.matches_filters ? (
                            <small>
                              {t("nativeCoverageMap.excludedByActiveFilters")}
                            </small>
                          ) : !identity.native_range_count ? (
                            <small>
                              {t(
                                "nativeCoverageMap.noStructuredNativeRangeRecorded",
                              )}
                            </small>
                          ) : null}
                        </span>
                        {showEvidence && (
                          <button
                            type="button"
                            className="button--quiet"
                            onClick={() => {
                              showEvidence(identity.id);
                            }}
                            aria-label={t(
                              "nativeCoverageMap.recordedPlacesFor",
                              {
                                display_label: identity.display_label,
                              },
                            )}
                          >
                            {t("nativeCoverageMap.places")}
                          </button>
                        )}
                        {remove && (
                          <button
                            type="button"
                            className="button--quiet"
                            onClick={() => {
                              remove(identity.id);
                            }}
                            aria-label={t("nativeCoverageMap.remove", {
                              display_label: identity.display_label,
                            })}
                          >
                            ×
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )
              }
            />
          )}
        </div>
      </MapPanel>
      {aboutOpen && (
        <TaskDialog
          title={t("nativeCoverageMap.dataAndLimitations")}
          onClose={() => {
            setAboutOpen(false);
          }}
          dismissOnBackdrop
          className="native-evidence-dialog"
        >
          <div className="section-heading">
            <h3>{t("nativeCoverageMap.dataAndLimitations")}</h3>
            <ActionButton
              variant="secondary"
              type="button"
              onClick={() => {
                setAboutOpen(false);
              }}
            >
              {t("nativeCoverageMap.done")}
            </ActionButton>
          </div>
          <p>{t("nativeCoverageMap.broadRecordedPlacesUseDescendant")}</p>
          {unavailable.length > 0 && (
            <section>
              <h4>
                {t("nativeCoverageMap.mapBoundaryUnavailableTerritories", {
                  length: unavailable.length,
                })}
              </h4>
              <ul>
                {unavailable.map((unit) => (
                  <li key={unit.id}>
                    {t("nativeCoverageMap.identities", {
                      name: unit.name,
                      source_code: unit.source_code,
                      identity_count: unit.identity_count,
                    })}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {evidence ?? (
            <p>{t("nativeCoverageMap.usePlacesBesideAComparison")}</p>
          )}
        </TaskDialog>
      )}
    </>
  );
}
