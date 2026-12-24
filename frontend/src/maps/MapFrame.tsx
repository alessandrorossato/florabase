import { use, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FullscreenButton } from "../components/FullscreenButton";
import { useFullscreen } from "../components/useFullscreen";
import { MapWorkspaceContext } from "./mapWorkspaceContext";
import "./maps.css";

/**
 * One map with its controls above and its legend and notes below. Inside a `MapWorkspace` the
 * controls join the workspace's bar; anywhere else the map brings its own bar and full screen.
 */
export function MapFrame({
  label,
  toolbar,
  footer,
  children,
}: {
  label: string;
  toolbar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const workspace = use(MapWorkspaceContext);
  const { active, toggle, setFrame, frameClass } =
    useFullscreen<HTMLDivElement>();
  const content = (
    <>
      <div className="map-frame__canvas">{children}</div>
      {footer && <div className="map-frame__footer">{footer}</div>}
    </>
  );
  if (workspace)
    return (
      <>
        {toolbar &&
          workspace.toolbar &&
          createPortal(toolbar, workspace.toolbar)}
        {content}
      </>
    );
  return (
    <div ref={setFrame} className={`map-frame${frameClass}`}>
      <div className="map-frame__toolbar">
        <div className="map-frame__controls">{toolbar}</div>
        <div className="map-frame__options">
          <FullscreenButton active={active} toggle={toggle} label={label} />
        </div>
      </div>
      {content}
    </div>
  );
}

/** Text shown where the map will be: loading, nothing chosen, or a failed read. */
export function MapMessage({ children }: { children: ReactNode }) {
  return <div className="map-frame__message">{children}</div>;
}

/**
 * Side-panel content that a map owns, placed after the page's own panel content.
 * Details of the chosen species (`selection`) always follow the rest.
 */
export function MapPanel({
  selection = false,
  children,
}: {
  selection?: boolean;
  children: ReactNode;
}) {
  const workspace = use(MapWorkspaceContext);
  const panel = selection ? workspace?.selection : workspace?.panel;
  return panel ? createPortal(children, panel) : null;
}
