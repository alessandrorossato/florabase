import { useEffect, useState } from "react";

import { useOptionalAuth } from "../auth/context";
import { savedViewsCache } from "../cache/detailCountCaches";
import { savedViewsPage } from "../saved-views/allViews";
import { listSavedViews, type SavedView } from "../saved-views/api";
import { savedViewsChanged } from "../saved-views/events";
import { savedViewHash, surfaceLabels } from "../saved-views/state";

export interface SavedViewLink {
  id: string;
  name: string;
  /** The ordinary directory URL rebuilt from the validated saved state. */
  href: string;
  surface: string;
}

/**
 * The owner's Saved Views as links for the command palette. Only
 * views the existing serializer accepts are listed; an incompatible view stays
 * in its directory's Manage views dialog, which explains it. No new API or route.
 */
export function useSavedViewLinks(): SavedViewLink[] {
  const auth = useOptionalAuth();
  const capability = auth?.capability;
  const authorized =
    auth?.state.status === "authenticated" &&
    Boolean(capability?.isAuthorized());
  const [views, setViews] = useState<SavedViewLink[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const refresh = () => {
      setVersion((value) => value + 1);
    };
    window.addEventListener(savedViewsChanged, refresh);
    return () => {
      window.removeEventListener(savedViewsChanged, refresh);
    };
  }, []);
  useEffect(() => {
    if (!authorized || !capability) return;
    const controller = new AbortController();
    Promise.resolve(listSavedViews(undefined, capability, controller.signal))
      .then((list: unknown) => {
        if (!Array.isArray(list)) return;
        // A complete list also tells every directory its own views before it is opened.
        if (list.length < savedViewsPage)
          for (const surface of Object.keys(surfaceLabels))
            savedViewsCache.set(
              capability,
              surface,
              (list as SavedView[]).filter((view) => view.surface === surface),
            );
        setViews(
          (list as SavedView[]).flatMap((view) => {
            if (view.compatibility !== "supported") return [];
            const href = savedViewHash(
              view.surface,
              view.state_version,
              view.state,
            );
            if (!href) return [];
            return [
              {
                id: view.id,
                name: view.name,
                href,
                surface: surfaceLabels[view.surface],
              },
            ];
          }),
        );
      })
      .catch(() => {
        // Without the list the palette simply omits saved views; directories keep theirs.
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, version]);
  return views;
}
