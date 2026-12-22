import type { ProtectedRequestCapability } from "../auth/api";
import type { WorkspaceHomeId } from "../shell/navigation";
import type { GlanceExtras } from "./glance";
import type { SourcingSummary } from "./spending";

export interface WorkspaceExtras extends GlanceExtras {
  /** Sourcing spending by period: a year, or "" for all time. */
  spending?: Record<string, SourcingSummary>;
}

// Last extras per session and workspace, so a revisit shows its indicators without a late pop-in.
let lastExtras = new WeakMap<
  ProtectedRequestCapability,
  Partial<Record<WorkspaceHomeId, WorkspaceExtras>>
>();

export function cachedWorkspaceExtras(
  capability: ProtectedRequestCapability,
  id: WorkspaceHomeId,
): WorkspaceExtras | undefined {
  return lastExtras.get(capability)?.[id];
}

export function rememberWorkspaceExtras(
  capability: ProtectedRequestCapability,
  id: WorkspaceHomeId,
  patch: WorkspaceExtras,
): void {
  const cached = lastExtras.get(capability) ?? {};
  cached[id] = { ...cached[id], ...patch };
  lastExtras.set(capability, cached);
}

export function clearWorkspaceExtrasCache(): void {
  lastExtras = new WeakMap();
}
