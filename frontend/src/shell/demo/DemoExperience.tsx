import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useOptionalAuth } from "../../auth/context";
import { getT } from "../../i18n";
import { shellCatalog } from "../../i18n/catalogs/shell";
import { GuidedTour } from "../tour/GuidedTour";
import { subscribeStartTour } from "../tour/tourTrigger";
import type { TourNavigate } from "../tour/types";
import "./demo.css";
import { subscribeDemoReadOnlyBlocked } from "./readonlyNotice";
import {
  buildDemoTourSteps,
  DEMO_INSTALL_URL,
  EMPTY_DEMO_TOUR_TARGETS,
  hasExplicitTourParam,
  readTourDismissed,
  resolveDemoTourTargets,
  writeTourDismissed,
  type DemoTourTargets,
} from "./tourSteps";

const t = getT(shellCatalog);

export interface DemoExperienceProps {
  onNavigate: TourNavigate;
}

export function DemoExperience({ onNavigate }: DemoExperienceProps) {
  const auth = useOptionalAuth();
  const [tourOpen, setTourOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    if (hasExplicitTourParam(window.location.search, window.location.hash)) {
      return true;
    }
    return !readTourDismissed();
  });
  const [restartToken, setRestartToken] = useState(0);
  const [targets, setTargets] = useState<DemoTourTargets>(
    EMPTY_DEMO_TOUR_TARGETS,
  );
  const targetsLoadedRef = useRef(false);
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);

  // Subscribe during commit, not in a passive effect: once the banner is on screen a write can
  // already be answered with a demo 403, and a notice published before a passive effect ran
  // would be lost.
  useLayoutEffect(() => {
    let timeoutId: number | undefined;
    const unsubscribe = subscribeDemoReadOnlyBlocked((message) => {
      setBlockedMessage(message);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => {
        setBlockedMessage(null);
      }, 6500);
    });
    return () => {
      unsubscribe();
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, []);

  // Resolve the showcase fig record IDs at run time once when the tour opens.
  useEffect(() => {
    if (!tourOpen || targetsLoadedRef.current || !auth) return;
    const controller = new AbortController();
    let cancelled = false;
    void resolveDemoTourTargets(auth.capability, controller.signal).then(
      (resolved) => {
        if (cancelled) return;
        targetsLoadedRef.current = true;
        setTargets(resolved);
      },
    );
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [auth, tourOpen]);

  const dismissTour = useCallback(() => {
    setTourOpen(false);
    writeTourDismissed(true);
  }, []);

  const startTour = useCallback(() => {
    writeTourDismissed(false);
    setTourOpen(true);
    setRestartToken((token) => token + 1);
  }, []);

  // Allow Settings → Help to start or restart the demo tour.
  useEffect(() => subscribeStartTour(startTour), [startTour]);

  const steps = useMemo(() => buildDemoTourSteps(targets), [targets]);

  return (
    <>
      <div
        className="demo-banner"
        role="region"
        aria-label={t("demoExperience.publicDemoNotice")}
      >
        <div className="demo-banner__meta">
          <span className="demo-banner__badge">
            {t("demoExperience.readOnlyDemo")}
          </span>
          <p className="demo-banner__text">
            {t("demoExperience.sampleBotanicalCollectionChangesAre")}
          </p>
        </div>
        <div className="demo-banner__actions">
          <button
            type="button"
            className="button--secondary"
            onClick={startTour}
          >
            {tourOpen
              ? t("demoExperience.restartTour")
              : t("demoExperience.startGuidedTour")}
          </button>
          <a
            className="button-link button--primary demo-banner__install"
            href={DEMO_INSTALL_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("demoExperience.installFlorabase")}
          </a>
        </div>
      </div>

      {blockedMessage && (
        <div className="demo-readonly-notice" role="status" aria-live="polite">
          <p>{blockedMessage}</p>
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              setBlockedMessage(null);
            }}
          >
            {t("demoExperience.dismiss")}
          </button>
        </div>
      )}

      {tourOpen && (
        <GuidedTour
          steps={steps}
          onNavigate={onNavigate}
          onClose={dismissTour}
          onComplete={dismissTour}
          restartToken={restartToken}
        />
      )}
    </>
  );
}
