import { useEffect, useState } from "react";

import {
  ApiError,
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  clearPhotoCountCache,
  photoCountCache,
} from "../cache/detailCountCaches";
import { listPhotos, type PhotoTarget } from "./api";

export { clearPhotoCountCache };

/**
 * How many photos a record has, for the Photos tab's count badge. `revision` re-reads the
 * count (pass the selected tab so leaving Photos after an upload refreshes it). Null while
 * loading an unknown record or when the list could not be read.
 */
export function usePhotoCount(
  target: PhotoTarget,
  id: string | null,
  revision?: string,
): number | null {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const key = `${target}:${id ?? ""}`;
  const [result, setResult] = useState<{
    capability: ProtectedRequestCapability;
    key: string;
    count: number | null;
  } | null>(null);
  useEffect(() => {
    if (!authorized || !id) return;
    const controller = new AbortController();
    void listPhotos(target, id, capability, controller.signal)
      .then((photos) => {
        if (!controller.signal.aborted && Array.isArray(photos)) {
          photoCountCache.set(capability, key, photos.length);
          setResult({ capability, key, count: photos.length });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        photoCountCache.delete(capability, key);
        setResult({ capability, key, count: null });
        if (error instanceof ApiError && error.status === 401) sessionExpired();
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, id, key, revision, sessionExpired, target]);
  if (!id) return null;
  if (result?.capability === capability && result.key === key)
    return result.count;
  return photoCountCache.get(capability, key) ?? null;
}
