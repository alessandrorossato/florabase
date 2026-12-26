import { useCallback, useEffect, useMemo, useState } from "react";

import {
  useWhatsNewBlocker,
  useWhatsNewDeferredExcept,
  WHATS_NEW_BLOCKER,
} from "./deferral";
import { WHATS_NEW_RELEASES, type WhatsNewRelease } from "./releases";
import { evaluateWhatsNew, resolveWhatsNewVersion } from "./state";
import { createWhatsNewStore, type WhatsNewStore } from "./storage";
import { WhatsNewDialog } from "./WhatsNewDialog";

export interface WhatsNewLayerProps {
  demoReadOnly: boolean;
  deferred?: boolean;
  runningVersion?: string;
  releases?: readonly WhatsNewRelease[];
  store?: WhatsNewStore;
}

interface PendingPopup {
  readonly releases: readonly WhatsNewRelease[];
  readonly extraCount: number;
  readonly targetVersion: string;
}

/**
 * Automatic first-launch post-update highlights layer.
 * Mounts inside the authenticated shell only; never interrupts onboarding,
 * login, demo read-only mode, update banners, or active share/scan sheets.
 */
export function WhatsNewLayer({
  demoReadOnly,
  deferred = false,
  runningVersion,
  releases = WHATS_NEW_RELEASES,
  store,
}: WhatsNewLayerProps) {
  const resolvedStore = useMemo<WhatsNewStore>(
    () => store ?? createWhatsNewStore(),
    [store],
  );
  const resolvedVersion = useMemo(
    () => runningVersion ?? resolveWhatsNewVersion(),
    [runningVersion],
  );
  const blockedByLayer = useWhatsNewDeferredExcept(WHATS_NEW_BLOCKER);
  const isDeferred = deferred || blockedByLayer;

  const [popup, setPopup] = useState<PendingPopup | null>(null);
  const [optedOut, setOptedOut] = useState(false);

  useWhatsNewBlocker(
    WHATS_NEW_BLOCKER,
    popup !== null && !demoReadOnly && !isDeferred,
  );

  useEffect(() => {
    if (demoReadOnly || isDeferred) {
      return;
    }

    let cancelled = false;
    void Promise.all([
      resolvedStore.getLastSeenVersion(),
      resolvedStore.getEnabled(),
      resolvedStore.hasPriorDeviceUse(),
    ]).then(async ([lastSeenVersion, enabled, hasPriorDeviceUse]) => {
      if (cancelled) return;
      const decision = evaluateWhatsNew({
        runningVersion: resolvedVersion,
        lastSeenVersion,
        hasPriorDeviceUse: lastSeenVersion === null ? hasPriorDeviceUse : false,
        enabled,
        demoReadOnly,
        deferred: isDeferred,
        releases,
      });

      if (
        decision.action === "seed" ||
        decision.action === "advance_silently"
      ) {
        await resolvedStore.setLastSeenVersion(decision.version);
        return;
      }

      if (decision.action === "show") {
        setOptedOut(false);
        setPopup({
          releases: decision.releases,
          extraCount: decision.extraCount,
          targetVersion: decision.targetVersion,
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [demoReadOnly, isDeferred, releases, resolvedStore, resolvedVersion]);

  const handleToggleOptOut = useCallback(
    (nextOptedOut: boolean) => {
      setOptedOut(nextOptedOut);
      void resolvedStore.setEnabled(!nextOptedOut);
    },
    [resolvedStore],
  );

  const handleClose = useCallback(() => {
    if (popup !== null) {
      void resolvedStore.setLastSeenVersion(popup.targetVersion);
    }
    setPopup(null);
  }, [popup, resolvedStore]);

  if (popup === null || demoReadOnly || isDeferred) {
    return null;
  }

  return (
    <WhatsNewDialog
      releases={popup.releases}
      extraCount={popup.extraCount}
      showOptOut
      optedOut={optedOut}
      onToggleOptOut={handleToggleOptOut}
      onClose={handleClose}
    />
  );
}
