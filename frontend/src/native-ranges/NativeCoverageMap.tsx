import { HoverPhotoStrip } from "../maps/HoverPhotos";
import { ActionButton } from "../components/Action";
import { useId, useRef, useState, type RefObject, type ReactNode } from "react";
import { MapLegend } from "../maps/MapLegend";
import { TaskDialog } from "../components/TaskDialog";
import { BotanicalName } from "../components/ReferenceUI";
import { TerritoryInspector } from "./TerritoryInspector";
import { FullscreenButton } from "../components/FullscreenButton";
import { useFullscreen } from "../components/useFullscreen";
import type { Filters, RangeIdentity, Territory } from "./api";
import { coverageScale } from "./coverageScale";
import { mapCoverage, type Geometry } from "./geometry";
import { getT } from "../i18n";
import { nativeRangesCatalog } from "../i18n/catalogs/nativeRanges";
import { regionNames as interfaceRegionNames } from "../i18n/format";
const t = getT(nativeRangesCatalog);

export type GeometryState =
  { status: "loading" | "error" } | { status: "ready"; data: Geometry };

export interface TerritorySelection {
  codes: string[];
  onChange: (codes: string[]) => void;
}

export function NativeCoverageMap({
  territories,
  geometry,
  selected = false,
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
}: {
  /** "Photos on hover": identity covers in the hover preview (UI-POLISH-003 B1). */
  hoverPhotos?: boolean;
  /** Photos for a territory whose identities this map does not hold (overview). */
  territoryPhotos?: (code: string) => ReactNode;
  territorySelection?: TerritorySelection;
  scopeLabel?: string;
  territories: (Territory & { identity_ids?: string[] })[];
  geometry: GeometryState;
  selected?: boolean;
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
}) {
  const id = useId();
  const [localCodes, setLocalCodes] = useState<string[]>([]);
  const inspectedCodes = territorySelection?.codes ?? localCodes;
  const setInspectedCodes = territorySelection?.onChange ?? setLocalCodes;
  const [aboutOpen, setAboutOpen] = useState(false);
  const {
    active: fullscreenActive,
    toggle: toggleFullscreen,
    setFrame,
    frameClass,
  } = useFullscreen<HTMLDivElement>();
  const [mobilePane, setMobilePane] = useState<"map" | "inspector">("map");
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
  const paths = useRef(new Map<string, SVGPathElement>());
  if (!("data" in geometry))
    return (
      <section>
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
        <button
          ref={evidenceRef}
          type="button"
          onClick={() => {
            setAboutOpen(true);
          }}
        >
          {t("nativeCoverageMap.aboutThisMapRecordedPlaces")}
        </button>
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
      </section>
    );
  const data = geometry.data;
  // Keep chosen territories visible even when a species/filter change removes their coverage.
  const regionNames = interfaceRegionNames();
  const displayed = [
    ...territories,
    ...inspectedCodes
      .filter((code) => !territories.some((unit) => unit.source_code === code))
      .map((code) => ({
        id: `selected-${code}`,
        source_code: code,
        name: regionNames.of(code) ?? code,
        identity_count: 0,
        identity_ids: [] as string[],
      })),
  ];
  const { available, unavailable } = mapCoverage(displayed, data);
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
    return t("nativeCoverageMap.nameCountIdentitiesCount", {
      count: unit.identity_count,
      name: unit.name,
    });
  }
  return (
    <>
      <div
        className="native-mobile-spatial-switch"
        role="group"
        aria-label={t("nativeCoverageMap.mapAndInspectorPanels")}
      >
        <button
          type="button"
          className="button--secondary"
          aria-pressed={mobilePane === "map"}
          aria-controls={`${id}-map-pane`}
          onClick={() => {
            setMobilePane("map");
          }}
        >
          {t("nativeCoverageMap.showMap")}
        </button>
        <button
          type="button"
          className="button--secondary"
          aria-pressed={mobilePane === "inspector"}
          aria-controls={`${id}-inspector-pane`}
          onClick={() => {
            setMobilePane("inspector");
          }}
        >
          {t("nativeCoverageMap.showTerritoryInspector", {
            length: String(inspected.length),
          })}
        </button>
      </div>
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
      <div
        ref={setFrame}
        className={`native-spatial-workspace${frameClass}`}
        data-mobile-pane={mobilePane}
      >
        <figure id={`${id}-map-pane`} className="native-map">
          {!available.length && (
            <p role="status" className="notice">
              {contributors
                ? t("nativeCoverageMap.noChosenSpeciesHasMapped")
                : t("nativeCoverageMap.noRecordedRangeBoundariesCan")}
            </p>
          )}
          <div className="native-map-canvas">
            <FullscreenButton
              active={fullscreenActive}
              toggle={toggleFullscreen}
              label={t("nativeCoverageMap.nativeRangeMap")}
            />
            <svg
              viewBox={data.viewBox}
              role="img"
              aria-label={t("nativeCoverageMap.nativeRangeMapGraphic", {
                title,
              })}
              aria-describedby={`${id}-desc`}
            >
              <title id={`${id}-title`}>{title}</title>
              <desc id={`${id}-desc`}>
                {t("nativeCoverageMap.coveredTerritoryButtonsShowRecorded")}
              </desc>
              <defs>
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
                        patternTransform="rotate(35)"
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
              <rect width="720" height="360" className="native-map-water" />
              <g aria-hidden="true" className="native-land-layer">
                {Object.entries(data.units).map(([code, path]) => (
                  <path key={code} d={path} fillRule="evenodd" />
                ))}
              </g>
              <g className="native-coverage-layer">
                {available.map((unit) => {
                  const code = unit.source_code;
                  return (
                    <path
                      key={code}
                      d={data.units[code]}
                      fillRule="evenodd"
                      fill={
                        unit.identity_count === 0
                          ? "var(--native-land)"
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
                                ?.color
                      }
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
                      onFocus={() => {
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
                {Object.entries(data.units).map(([code, path]) => (
                  <path
                    key={code}
                    d={path}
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
            {preview && (
              <div
                id={`${id}-preview`}
                role="tooltip"
                className="native-map-preview"
              >
                <strong>{preview.name}</strong>
                <span>
                  {preview.identity_count}{" "}
                  {contributors
                    ? t("nativeCoverageMap.selectedSpecies")
                    : t("nativeCoverageMap.representedIdentities2", {
                        count: preview.identity_count,
                      })}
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
          </div>
          <figcaption>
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
                  ...(selected && available.length
                    ? [
                        {
                          label: t("nativeCoverageMap.recordedCoverage"),
                          color: "var(--native-count-high)",
                        },
                      ]
                    : bins),
                  {
                    label: t("nativeCoverageMap.noMappedCoverage"),
                    color: "var(--native-land)",
                  },
                ]}
              />
            )}
            <p className="field-help native-map-caption">
              <span>
                {t("nativeCoverageMap.unshadedMeansNoMappedCoverage")}
              </span>
              <span>
                {t.rich("nativeCoverageMap.mapBoundariesNaturalEarth5", {
                  a: (chunks) => (
                    <a
                      href="https://www.naturalearthdata.com/about/terms-of-use/"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {chunks}
                    </a>
                  ),
                })}
              </span>
            </p>
          </figcaption>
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
        </figure>
        <div id={`${id}-inspector-pane`} ref={coverageRef} tabIndex={-1}>
          <TerritoryInspector
            territories={displayed}
            unavailableCodes={unavailable.map((unit) => unit.source_code)}
            codes={inspected}
            toggle={(code) => {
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
                  aria-label={t("nativeCoverageMap.comparisonSpeciesAndColors")}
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
                          aria-label={t("nativeCoverageMap.recordedPlacesFor", {
                            display_label: identity.display_label,
                          })}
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
        </div>
      </div>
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
                  length: String(unavailable.length),
                })}
              </h4>
              <ul>
                {unavailable.map((unit) => (
                  <li key={unit.id}>
                    {t("nativeCoverageMap.identities", {
                      name: unit.name,
                      source_code: unit.source_code,
                      identity_count: String(unit.identity_count),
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
