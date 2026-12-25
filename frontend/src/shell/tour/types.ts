export type TourAction =
  | {
      readonly kind: "external-link";
      readonly label: string;
      readonly href: string;
      readonly variant?: "primary" | "secondary";
    }
  | {
      readonly kind: "navigate";
      readonly label: string;
      readonly href: string;
      readonly variant?: "primary" | "secondary";
      readonly closeTour?: boolean;
    }
  | {
      readonly kind: "close";
      readonly label: string;
      readonly variant?: "primary" | "secondary" | "quiet";
    };

export interface TourStep {
  readonly id: string;
  readonly href: string;
  readonly workspaceLabel: string;
  readonly title: string;
  readonly body: string;
  readonly hint?: string;
  readonly target?: string;
  readonly actions?: readonly TourAction[];
}

/**
 * Guarded in-app navigation callback passed from App (`navigateTo`).
 * When navigation is allowed (or no unsaved form blocks it), `onProceed` runs.
 * If the user chooses to stay on a dirty form, `onProceed` is not called.
 */
export type TourNavigate = (href: string, onProceed?: () => void) => void;
