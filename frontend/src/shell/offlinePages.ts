import type { Section } from "./navigation";

/** Pages whose reads this device keeps (OFFLINE-READ-001, cache/readCache.ts). */
const readable: ReadonlySet<Section> = new Set<Section>([
  "dashboard",
  "collection",
  "activity",
  "seeds",
  "sowings",
  "cuttings",
  "plants",
  "harvests",
  "locations",
  "identities",
  "events",
  "history",
  "schedule",
  "suppliers",
  "orders",
  "acquisitions",
]);

/** Creating and editing need the server, so only the reading view of a page opens offline. */
export function isOfflineReadablePage(page: {
  section: Section;
  action?: string;
  tab?: string;
  cuttingRoute?: string;
}): boolean {
  return (
    readable.has(page.section) &&
    !page.action &&
    page.tab !== "edit" &&
    page.cuttingRoute !== "new"
  );
}
