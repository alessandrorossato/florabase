import { useId, useState, type ReactNode } from "react";
import "./maps.css";
import { getT } from "../i18n";
import { mapsCatalog } from "../i18n/catalogs/maps";
const t = getT(mapsCatalog);

/** Presentation only: callers retain their own data, selection and evidence contracts. */
export function MapWorkspace({
  children,
  browser,
  browserLabel,
}: {
  children: ReactNode;
  browser?: ReactNode;
  browserLabel?: string;
}) {
  const id = useId();
  const [pane, setPane] = useState<"map" | "browser">("map");
  return (
    <div
      className={`maps-workspace${browser ? "" : " maps-workspace--canvas"}`}
      data-pane={pane}
    >
      {browser && (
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
              setPane("map");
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
              setPane("browser");
            }}
          >
            {browserLabel}
          </button>
        </div>
      )}
      <div id={`${id}-map`} className="maps-workspace__main">
        {children}
      </div>
      {browser && (
        <div id={`${id}-browser`} className="maps-workspace__browser">
          {browser}
        </div>
      )}
    </div>
  );
}
