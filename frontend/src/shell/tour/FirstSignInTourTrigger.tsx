import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";

import { useAuth } from "../../auth/context";
import { readDashboardShared } from "../../collection/api";
import { loadWorkspaceChunk } from "../../components/workspaceChunk";
import { localDay } from "../../schedule/state";
import {
  ONLINE_ENRICHMENT_PROMPT_BLOCKER,
  useWhatsNewDeferredExcept,
  WHATS_NEW_BLOCKER,
} from "../../whats-new/deferral";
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
  /** True while the tour is open or may still open by itself: first-use questions wait for it. */
  readonly onHoldChange?: (hold: boolean) => void;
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
  onHoldChange,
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
  /** Whether this session already knows if the tour starts by itself. */
  const [decided, setDecided] = useState(false);

  const isEligibleOwner =
    auth.state.status === "authenticated" &&
    auth.state.session.owner &&
    !auth.state.session.demo_readonly;

  // The enrichment question steps back for the hold, and What's New for the question, so neither
  // may cancel the hold: they would switch each other on and off without end, which stops the app.
  const otherLayerOpen = useWhatsNewDeferredExcept(
    "guided-tour",
    ONLINE_ENRICHMENT_PROMPT_BLOCKER,
    WHATS_NEW_BLOCKER,
  );
  const hold =
    tourOpen ||
    (!decided && isEligibleOwner && isOnToday && !deferred && !otherLayerOpen);
  useLayoutEffect(() => {
    onHoldChange?.(hold);
  }, [hold, onHoldChange]);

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
    if (tourOpen || decided || !isEligibleOwner || !isOnToday || isDeferred) {
      return;
    }

    const controller = new AbortController();
    const isAborted = () => controller.signal.aborted;

    void (async () => {
      const stored = await resolvedStore.getState();
      if (isAborted() || stored !== null) {
        if (!isAborted()) setDecided(true);
        return;
      }

      try {
        const dashboard = await readDashboardShared(
          auth.capability,
          localDay(),
          controller.signal,
        );
        if (isAborted()) return;
        setDecided(true);
        if (dashboard.counts.botanical_identities === 0) {
          setTourOpen(true);
        } else {
          await resolvedStore.setState("not-empty");
        }
      } catch {
        // A failed read never interrupts the owner, nor keeps other questions waiting.
        if (!isAborted()) setDecided(true);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    auth.capability,
    decided,
    isDeferred,
    isEligibleOwner,
    isOnToday,
    resolvedStore,
    tourOpen,
  ]);

  const handleClose = useCallback(() => {
    setTourOpen(false);
    setDecided(true);
    void resolvedStore.setState("skipped");
  }, [resolvedStore]);

  const handleComplete = useCallback(() => {
    setTourOpen(false);
    setDecided(true);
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
