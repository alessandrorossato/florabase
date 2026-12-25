import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useAuth } from "../../auth/context";
import { readDashboardShared } from "../../collection/api";
import { loadWorkspaceChunk } from "../../components/workspaceChunk";
import { localDay } from "../../schedule/state";
import { useWhatsNewDeferredExcept } from "../../whats-new/deferral";
import {
  createFirstSignInTourStore,
  type FirstSignInTourStore,
} from "./storage";
import { subscribeStartTour } from "./tourTrigger";
import type { TourNavigate } from "./types";

const FirstSignInTour = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./FirstSignInTour");
    return { default: module.FirstSignInTour };
  }),
);

export interface FirstSignInTourTriggerProps {
  readonly isOnToday: boolean;
  readonly deferred?: boolean;
  readonly onNavigate: TourNavigate;
  readonly store?: FirstSignInTourStore;
}

/**
 * Lightweight trigger for the first sign-in guided tour.
 * Stays tiny on installations that never show the tour; the tour UI and steps
 * are lazy-loaded only when the tour opens.
 */
export function FirstSignInTourTrigger({
  isOnToday,
  deferred = false,
  onNavigate,
  store,
}: FirstSignInTourTriggerProps) {
  const auth = useAuth();
  const resolvedStore = useMemo<FirstSignInTourStore>(
    () => store ?? createFirstSignInTourStore(),
    [store],
  );
  const blockedByLayer = useWhatsNewDeferredExcept("guided-tour");
  const isDeferred = deferred || blockedByLayer;

  const [tourOpen, setTourOpen] = useState(false);
  const [restartToken, setRestartToken] = useState(0);
  const resolvedAutomaticallyRef = useRef(false);

  const isEligibleOwner =
    auth.state.status === "authenticated" &&
    auth.state.session.owner &&
    !auth.state.session.demo_readonly;

  // Settings → Help can start the tour at any time, even when the collection is non-empty.
  useEffect(() => {
    if (
      auth.state.status === "authenticated" &&
      auth.state.session.demo_readonly
    ) {
      return;
    }
    return subscribeStartTour(() => {
      setTourOpen(true);
      setRestartToken((token) => token + 1);
    });
  }, [auth.state]);

  // Automatic first sign-in check: runs only while no stored answer exists on this device.
  useEffect(() => {
    if (
      tourOpen ||
      resolvedAutomaticallyRef.current ||
      !isEligibleOwner ||
      !isOnToday ||
      isDeferred
    ) {
      return;
    }

    const controller = new AbortController();
    const isAborted = () => controller.signal.aborted;

    void (async () => {
      const stored = await resolvedStore.getState();
      if (isAborted() || stored !== null) {
        if (stored !== null) resolvedAutomaticallyRef.current = true;
        return;
      }

      try {
        const dashboard = await readDashboardShared(
          auth.capability,
          localDay(),
          controller.signal,
        );
        if (isAborted()) return;
        resolvedAutomaticallyRef.current = true;
        if (dashboard.counts.botanical_identities === 0) {
          setTourOpen(true);
        } else {
          await resolvedStore.setState("not-empty");
        }
      } catch {
        // Ignore cancelled or failed reads; never interrupt the owner.
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    auth.capability,
    isDeferred,
    isEligibleOwner,
    isOnToday,
    resolvedStore,
    tourOpen,
  ]);

  const handleClose = useCallback(() => {
    setTourOpen(false);
    resolvedAutomaticallyRef.current = true;
    void resolvedStore.setState("skipped");
  }, [resolvedStore]);

  const handleComplete = useCallback(() => {
    setTourOpen(false);
    resolvedAutomaticallyRef.current = true;
    void resolvedStore.setState("completed");
  }, [resolvedStore]);

  if (!tourOpen) return null;

  return (
    <Suspense fallback={null}>
      <FirstSignInTour
        onNavigate={onNavigate}
        onClose={handleClose}
        onComplete={handleComplete}
        restartToken={restartToken}
      />
    </Suspense>
  );
}
