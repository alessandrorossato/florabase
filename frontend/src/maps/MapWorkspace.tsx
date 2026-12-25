import { useId, useMemo, useState, type ReactNode } from "react";
import { FullscreenButton } from "../components/FullscreenButton";
import { useFullscreen } from "../components/useFullscreen";
import { getT } from "../i18n";
import { mapsCatalog } from "../i18n/catalogs/maps";
import { MapStyleControl } from "./MapStyleControl";
import { MapWorkspaceContext } from "./mapWorkspaceContext";
import "./maps.css";
const t = getT(mapsCatalog);

type MapPane = "map" | "browser";

/**
 * The frame of a map page: a bar of controls, the map (a `MapFrame`) and a panel beside it.
 * The frame stays mounted while its content loads or changes, so it never moves. Presentation
 * only: callers retain their own data, selection and evidence contracts.
 */
export function MapWorkspace({
  label,
  toolbar,
  options,
  showStyleControl = false,
  browser,
  browserLabel,
  revealMapFor,
  revealPanelFor,
  pane: ownPane,
  onPaneChange,
  children,
}: {
  /** Names the map for assistive technology, for example in "Full screen: …". */
  label: string;
  /** Page-owned controls at the start of the bar. */
  toolbar?: ReactNode;
  /** Display options, always beside the full-screen button. */
  options?: ReactNode;
  /** Shows the Plain / Relief / Satellite switcher in the toolbar (Geography map pages only). */
  showStyleControl?: boolean;
  browser?: ReactNode;
  browserLabel?: string;
  /** On a phone, a new non-empty value here brings the map back in front of the panel. */
  revealMapFor?: string;
  /** On a phone, a changed value here brings the panel in front of the map. */
  revealPanelFor?: number;
  /** For a page that keeps the phone's pane itself, for example in its address. */
  pane?: MapPane;
  onPaneChange?: (pane: MapPane) => void;
  children: ReactNode;
}) {
  const id = useId();
  const [localPane, setPane] = useState<MapPane>("map");
  const pane = ownPane ?? localPane;
  const choosePane = (next: MapPane) => {
    setPane(next);
    onPaneChange?.(next);
  };
  const [revealed, setRevealed] = useState(revealMapFor);
  if (revealed !== revealMapFor) {
    setRevealed(revealMapFor);
    if (revealMapFor) setPane("map");
  }
  const [panelRevealed, setPanelRevealed] = useState(revealPanelFor);
  if (panelRevealed !== revealPanelFor) {
    setPanelRevealed(revealPanelFor);
    setPane("browser");
  }
  const { active, toggle, setFrame, frameClass } =
    useFullscreen<HTMLDivElement>();
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
  const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
  const [selectionSlot, setSelectionSlot] = useState<HTMLElement | null>(null);
  const slots = useMemo(
    () => ({
      toolbar: toolbarSlot,
      panel: panelSlot,
      selection: selectionSlot,
    }),
    [toolbarSlot, panelSlot, selectionSlot],
  );
  return (
    <div
      ref={setFrame}
      className={`maps-workspace${browserLabel ? "" : " maps-workspace--canvas"}${frameClass}`}
      data-pane={pane}
    >
      {browserLabel && (
        <div
          className="maps-pane-switch"
          role="group"
          aria-label={t("mapWorkspace.mapWorkspaceView")}
        >
          <button
            type="button"
            aria-pressed={pane === "map"}
            aria-controls={`${id}-map`}
            className="button--secondary"
            onClick={() => {
              choosePane("map");
            }}
          >
            {t("mapWorkspace.mapEvidence")}
          </button>
          <button
            type="button"
            aria-pressed={pane === "browser"}
            aria-controls={`${id}-browser`}
            className="button--secondary"
            onClick={() => {
              choosePane("browser");
            }}
          >
            {browserLabel}
          </button>
        </div>
      )}
      <div id={`${id}-map`} className="maps-workspace__main map-frame">
        <div className="map-frame__toolbar">
          <div className="map-frame__controls">
            <div ref={setToolbarSlot} className="map-frame__slot" />
            {toolbar}
            {showStyleControl && <MapStyleControl />}
          </div>
          <div className="map-frame__options">
            {options}
            <FullscreenButton active={active} toggle={toggle} label={label} />
          </div>
        </div>
        <MapWorkspaceContext value={slots}>{children}</MapWorkspaceContext>
      </div>
      {browserLabel && (
        <div id={`${id}-browser`} className="maps-workspace__browser">
          {browser}
          <div ref={setPanelSlot} className="map-panel-slot" />
          <div ref={setSelectionSlot} className="map-panel-slot" />
          {!browser && (
            <p className="map-panel-empty">{t("mapWorkspace.nothingToShow")}</p>
          )}
        </div>
      )}
    </div>
  );
}
