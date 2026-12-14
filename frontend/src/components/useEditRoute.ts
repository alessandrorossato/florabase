import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { setRecordRoute } from "./recordNavigation";

/**
 * Finish a departure the user approved after the guard held the edit route. A Back was undone
 * with forward(), so going back again reaches its target; a new entry (typed or linked URL) has
 * no forward entry to restore, so the edit route was never re-entered and the target is replaced.
 */
function completeDeparture(editHash: string, destination: string) {
  if (window.location.hash === editHash) window.history.back();
  else setRecordRoute(destination, true);
}

/**
 * Coordinates an edit dialog route (both contextual open from a detail page and direct/reloaded
 * edit URLs) with browser Back/hashchange and an asynchronous ConfirmDialog unsaved-changes guard.
 */
export function useEditRoute({
  canClose,
  isDirty,
  requestDiscard,
  onDismiss,
  routeIsEdit,
  detailHash,
}: {
  /** Return false when closing is temporarily blocked (e.g. saving or nested dialog open). */
  canClose?: () => boolean;
  /** Return true when unsaved changes exist and discarding requires confirmation. */
  isDirty: () => boolean;
  /** Open the unsaved-changes ConfirmDialog: onProceed on discard, onCancel on Continue editing. */
  requestDiscard: (onProceed: () => void, onCancel?: () => void) => void;
  /** Clear local editor state once dismissal is approved. */
  onDismiss: () => void;
  /** Whether the edit dialog is currently active (contextual or direct URL). */
  routeIsEdit: boolean;
  /** Canonical detail URL to return to when closing a direct/reloaded edit URL. */
  detailHash?: string;
}) {
  const activeEditHash = useRef("");
  const pushedByOpen = useRef(false);
  const approved = useRef(false);
  const restoring = useRef(false);
  const leaving = useRef(false);
  const previousRoute = useRef(routeIsEdit);

  /**
   * The user kept the draft. forward() only restores a Back; a typed or linked URL has no forward
   * entry, so the browser still shows the destination: put the edit route back in its place.
   */
  const keepEditing = useCallback((editHash: string) => {
    restoring.current = false;
    if (editHash && window.location.hash !== editHash)
      setRecordRoute(editHash, true);
  }, []);

  const callbacksRef = useRef({
    canClose,
    isDirty,
    requestDiscard,
    onDismiss,
    detailHash,
  });
  useLayoutEffect(() => {
    callbacksRef.current = {
      canClose,
      isDirty,
      requestDiscard,
      onDismiss,
      detailHash,
    };
  });

  useLayoutEffect(() => {
    if (routeIsEdit && !activeEditHash.current) {
      activeEditHash.current = window.location.hash;
      approved.current = false;
      restoring.current = false;
      leaving.current = false;
    }
    const departed = previousRoute.current && !routeIsEdit;
    previousRoute.current = routeIsEdit;
    if (!departed || leaving.current) return;
    const {
      canClose: checkCanClose,
      isDirty: checkDirty,
      requestDiscard: askDiscard,
      onDismiss: dismiss,
    } = callbacksRef.current;
    if (checkCanClose && !checkCanClose()) {
      restoring.current = true;
      window.history.forward();
      return;
    }
    if (!approved.current && checkDirty()) {
      const destination = window.location.hash;
      const editHash = activeEditHash.current;
      restoring.current = true;
      window.history.forward();
      askDiscard(
        () => {
          approved.current = true;
          leaving.current = true;
          pushedByOpen.current = false;
          activeEditHash.current = "";
          restoring.current = false;
          dismiss();
          completeDeparture(editHash, destination);
        },
        () => {
          keepEditing(editHash);
        },
      );
      return;
    }
    leaving.current = true;
    pushedByOpen.current = false;
    activeEditHash.current = "";
    dismiss();
  }, [keepEditing, routeIsEdit]);

  useEffect(() => {
    if (!routeIsEdit) return;
    if (!activeEditHash.current) {
      activeEditHash.current = window.location.hash;
    }
    const handleNavigation = (event: Event) => {
      if (window.location.hash === activeEditHash.current) {
        restoring.current = false;
        return;
      }
      if (restoring.current) {
        event.stopImmediatePropagation();
        return;
      }
      if (leaving.current) return;
      const {
        canClose: checkCanClose,
        isDirty: checkDirty,
        requestDiscard: askDiscard,
        onDismiss: dismiss,
      } = callbacksRef.current;
      if (checkCanClose && !checkCanClose()) {
        event.stopImmediatePropagation();
        restoring.current = true;
        window.history.forward();
        return;
      }
      if (!approved.current && checkDirty()) {
        // Refuse the departure before App reads it. Restore the existing forward entry,
        // retaining this draft while ConfirmDialog asks the user whether to discard it.
        event.stopImmediatePropagation();
        const destination = window.location.hash;
        const editHash = activeEditHash.current;
        restoring.current = true;
        window.history.forward();
        askDiscard(
          () => {
            approved.current = true;
            leaving.current = true;
            pushedByOpen.current = false;
            activeEditHash.current = "";
            restoring.current = false;
            dismiss();
            completeDeparture(editHash, destination);
          },
          () => {
            keepEditing(editHash);
          },
        );
        return;
      }
      approved.current = false;
      leaving.current = true;
      pushedByOpen.current = false;
      activeEditHash.current = "";
      dismiss();
    };
    window.addEventListener("popstate", handleNavigation, true);
    window.addEventListener("hashchange", handleNavigation, true);
    return () => {
      window.removeEventListener("popstate", handleNavigation, true);
      window.removeEventListener("hashchange", handleNavigation, true);
    };
  }, [keepEditing, routeIsEdit]);

  const finishClose = useCallback(() => {
    const { onDismiss: dismiss, detailHash: fallbackDetail } =
      callbacksRef.current;
    approved.current = true;
    leaving.current = true;
    const wasPushed = pushedByOpen.current;
    pushedByOpen.current = false;
    activeEditHash.current = "";
    dismiss();
    if (wasPushed) {
      window.history.back();
    } else if (fallbackDetail && window.location.hash !== fallbackDetail) {
      // A direct edit URL is replaced by its detail, so Back does not reopen a closed editor.
      setRecordRoute(fallbackDetail, true);
    }
  }, []);

  const open = useCallback((hash: string) => {
    activeEditHash.current = hash;
    pushedByOpen.current = true;
    approved.current = false;
    restoring.current = false;
    leaving.current = false;
    if (window.location.hash !== hash) setRecordRoute(hash);
  }, []);

  const close = useCallback(
    (force = false) => {
      const {
        canClose: checkCanClose,
        isDirty: checkDirty,
        requestDiscard: askDiscard,
      } = callbacksRef.current;
      if (!force) {
        if (checkCanClose && !checkCanClose()) return;
        if (checkDirty()) {
          askDiscard(finishClose);
          return;
        }
      }
      finishClose();
    },
    [finishClose],
  );

  const requestDeparture = useCallback((onProceed: () => void) => {
    const {
      canClose: checkCanClose,
      isDirty: checkDirty,
      requestDiscard: askDiscard,
    } = callbacksRef.current;
    if (checkCanClose && !checkCanClose()) return;
    if (checkDirty()) {
      askDiscard(() => {
        approved.current = true;
        leaving.current = true;
        pushedByOpen.current = false;
        activeEditHash.current = "";
        onProceed();
      });
      return;
    }
    approved.current = true;
    leaving.current = true;
    pushedByOpen.current = false;
    activeEditHash.current = "";
    onProceed();
  }, []);

  return {
    open,
    close,
    requestDeparture,
  };
}
