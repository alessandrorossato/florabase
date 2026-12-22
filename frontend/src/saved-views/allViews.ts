import type { ProtectedRequestCapability } from "../auth/api";
import { listSavedViews, type SavedView } from "./api";
import type { Surface } from "./state";

/** The API lists 100 views at a time. */
export const savedViewsPage = 100;

/** Every view of one directory, in the server's order. */
export async function listAllSavedViews(
  surface: Surface,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SavedView[]> {
  const views: SavedView[] = [];
  for (;;) {
    const page = await listSavedViews(
      surface,
      capability,
      signal,
      views.length,
    );
    if (!Array.isArray(page)) return views;
    views.push(...page);
    if (page.length < savedViewsPage) return views;
  }
}
