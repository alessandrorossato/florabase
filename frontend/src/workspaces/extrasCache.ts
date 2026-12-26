import type { ProtectedRequestCapability } from "../auth/api";
import type { GlanceExtras, GlancePage } from "./glance";
import type { SourcingSummary } from "./spending";

export interface WorkspaceExtras extends GlanceExtras {
  /** Sourcing spending by period: a year, or "" for all time. */
  spending?: Record<string, SourcingSummary>;
}

// Last extras per session and workspace, so a revisit shows its indicators without a late pop-in.
let lastExtras = new WeakMap<
  ProtectedRequestCapability,
  Partial<Record<GlancePage, WorkspaceExtras>>
>();

export function cachedWorkspaceExtras(
  capability: ProtectedRequestCapability,
  id: GlancePage,
): WorkspaceExtras | undefined {
  return lastExtras.get(capability)?.[id];
}

export function rememberWorkspaceExtras(
  capability: ProtectedRequestCapability,
  id: GlancePage,
  patch: WorkspaceExtras,
): void {
  const cached = lastExtras.get(capability) ?? {};
  cached[id] = { ...cached[id], ...patch };
  lastExtras.set(capability, cached);
}

export function clearWorkspaceExtrasCache(): void {
  lastExtras = new WeakMap();
}
