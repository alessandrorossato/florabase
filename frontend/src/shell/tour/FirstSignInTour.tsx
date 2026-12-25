import { useMemo } from "react";

import { buildFirstSignInTourSteps } from "./firstSignInSteps";
import { GuidedTour } from "./GuidedTour";
import type { TourNavigate } from "./types";

export interface FirstSignInTourProps {
  readonly onNavigate: TourNavigate;
  readonly onClose: () => void;
  readonly onComplete: () => void;
  readonly restartToken: number;
}

export function FirstSignInTour({
  onNavigate,
  onClose,
  onComplete,
  restartToken,
}: FirstSignInTourProps) {
  const steps = useMemo(() => buildFirstSignInTourSteps(), []);
  return (
    <GuidedTour
      steps={steps}
      onNavigate={onNavigate}
      onClose={onClose}
      onComplete={onComplete}
      restartToken={restartToken}
    />
  );
}
