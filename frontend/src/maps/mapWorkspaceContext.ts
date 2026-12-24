import { createContext } from "react";

/** Where a map inside a MapWorkspace puts its own controls and its side-panel content. */
export interface MapWorkspaceSlots {
  toolbar: HTMLElement | null;
  panel: HTMLElement | null;
}

export const MapWorkspaceContext = createContext<MapWorkspaceSlots | null>(
  null,
);
