import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { getT } from "../../i18n";
import { shellCatalog } from "../../i18n/catalogs/shell";
import { useWhatsNewBlocker } from "../../whats-new/deferral";
import {
  chooseCardPlacement,
  computeHighlightRect,
  findVisibleTourTarget,
  type HighlightRect,
  type TourCardPlacement,
} from "./highlight";
import "./tour.css";
import type { TourAction, TourNavigate, TourStep } from "./types";

const t = getT(shellCatalog);

export interface GuidedTourProps {
  readonly steps: readonly TourStep[];
  readonly onNavigate: TourNavigate;
  readonly onClose: () => void;
  readonly onComplete?: () => void;
  /** Incrementing key resets to step 0 when restarted while already open. */
  readonly restartToken?: number;
}

function prefersReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function GuidedTour({
  steps,
  onNavigate,
  onClose,
  onComplete,
  restartToken = 0,
}: GuidedTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [highlightRect, setHighlightRect] = useState<HighlightRect | null>(
    null,
  );
  const [placement, setPlacement] = useState<TourCardPlacement>(() =>
    typeof window !== "undefined" && window.innerWidth <= 640
      ? "bottom"
      : "bottom-right",
  );
  const titleRef = useRef<HTMLHeadingElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const initialNavigatedRef = useRef(false);
  const scrolledTargetStepRef = useRef<string | null>(null);

  useWhatsNewBlocker("guided-tour", true);

  const safeIndex = Math.max(0, Math.min(steps.length - 1, stepIndex));
  const currentStep = steps.at(safeIndex);

  const goToStep = useCallback(
    (nextIndex: number) => {
      if (steps.length === 0) return;
      const clamped = Math.max(0, Math.min(steps.length - 1, nextIndex));
      onNavigate(steps[clamped].href, () => {
        setStepIndex(clamped);
      });
    },
    [onNavigate, steps],
  );

  // Navigate to step 0 when the tour opens or is explicitly restarted.
  useEffect(() => {
    if (steps.length === 0) return;
    if (!initialNavigatedRef.current) {
      initialNavigatedRef.current = true;
      onNavigate(steps[0].href, () => {
        setStepIndex(0);
      });
    }
  }, [onNavigate, steps]);

  const lastRestartTokenRef = useRef(restartToken);
  useEffect(() => {
    if (lastRestartTokenRef.current === restartToken) return;
    lastRestartTokenRef.current = restartToken;
    if (steps.length === 0) return;
    onNavigate(steps[0].href, () => {
      setStepIndex(0);
    });
  }, [restartToken, onNavigate, steps]);

  // Focus the step title whenever the active step changes.
  useEffect(() => {
    titleRef.current?.focus();
  }, [safeIndex, restartToken]);

  // Escape closes only the tour and claims the event so Android Back relies on it. A dialog open
  // over the tour takes its own Escape first; it may already be closed when the event gets here,
  // so what was open is read on the way down.
  useEffect(() => {
    let dialogOpen = false;
    const onCapture = () => {
      dialogOpen =
        document.querySelector("dialog[open], [aria-modal='true']") !== null;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || dialogOpen)
        return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onCapture, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onCapture, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  // Track the highlighted element across resize, scroll, and late DOM loading.
  const targetName = currentStep?.target;
  const stepId = currentStep?.id ?? "";
  useLayoutEffect(() => {
    scrolledTargetStepRef.current = null;
    if (!targetName) {
      return;
    }

    let rafId: number | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let observedElement: HTMLElement | null = null;

    const measure = () => {
      rafId = null;
      const element = findVisibleTourTarget(targetName);
      if (!element) {
        setHighlightRect(null);
        setPlacement(window.innerWidth <= 640 ? "bottom" : "bottom-right");
        if (resizeObserver && observedElement) {
          resizeObserver.unobserve(observedElement);
          observedElement = null;
        }
        return;
      }

      if (scrolledTargetStepRef.current !== stepId) {
        scrolledTargetStepRef.current = stepId;
        if (typeof element.scrollIntoView === "function") {
          element.scrollIntoView({
            block: "nearest",
            inline: "nearest",
            behavior: prefersReducedMotion() ? "auto" : "smooth",
          });
        }
      }

      if (resizeObserver && observedElement !== element) {
        if (observedElement) resizeObserver.unobserve(observedElement);
        resizeObserver.observe(element);
        observedElement = element;
      }

      const nextRect = computeHighlightRect(
        element.getBoundingClientRect(),
        window.innerWidth,
        window.innerHeight,
      );
      setHighlightRect(nextRect);

      const cardBox = cardRef.current?.getBoundingClientRect();
      setPlacement(
        chooseCardPlacement(
          nextRect,
          {
            width: cardBox?.width ?? 0,
            height: cardBox?.height ?? 0,
          },
          window.innerWidth,
          window.innerHeight,
        ),
      );
    };

    const scheduleMeasure = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(measure);
    };

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(scheduleMeasure);
    }

    scheduleMeasure();

    window.addEventListener("resize", scheduleMeasure, { passive: true });
    window.addEventListener("scroll", scheduleMeasure, {
      capture: true,
      passive: true,
    });

    const mutationObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(scheduleMeasure)
        : null;
    if (mutationObserver) {
      mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-tour-target", "class", "style", "hidden"],
      });
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("scroll", scheduleMeasure, true);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [targetName, stepId]);

  if (!currentStep) return null;

  const activeHighlightRect = targetName ? highlightRect : null;
  const activePlacement: TourCardPlacement = targetName
    ? placement
    : typeof window !== "undefined" && window.innerWidth <= 640
      ? "bottom"
      : "bottom-right";

  const isFirst = safeIndex === 0;
  const isLast = safeIndex === steps.length - 1;
  // On the last step there is nothing left to skip: its closing action takes that place.
  const closeAction = isLast
    ? currentStep.actions?.find((action) => action.kind === "close")
    : undefined;

  const handleFinish = () => {
    if (onComplete) onComplete();
    else onClose();
  };

  const renderAction = (action: TourAction, index: number) => {
    const variantClass =
      action.variant === "secondary"
        ? "button--secondary"
        : action.variant === "quiet"
          ? "button--quiet"
          : "button--primary";

    if (action.kind === "external-link") {
      return (
        <a
          key={`${action.kind}-${String(index)}`}
          className={`button-link ${variantClass}${variantClass === "button--primary" ? " tour-card__action-link" : ""}`}
          href={action.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {action.label}
        </a>
      );
    }

    if (action.kind === "navigate") {
      return (
        <button
          key={`${action.kind}-${String(index)}`}
          type="button"
          className={variantClass}
          onClick={() => {
            onNavigate(action.href, () => {
              if (action.closeTour !== false) {
                handleFinish();
              }
            });
          }}
        >
          {action.label}
        </button>
      );
    }

    return (
      <button
        key={`${action.kind}-${String(index)}`}
        type="button"
        className={variantClass}
        onClick={handleFinish}
      >
        {action.label}
      </button>
    );
  };

  // Outside the page: the page is inert while the next one loads, which would drop the focus and
  // the clicks of a card drawn inside it.
  return createPortal(
    <>
      {activeHighlightRect && (
        <div
          className="tour-highlight"
          aria-hidden="true"
          data-testid="tour-highlight"
          style={{
            top: `${String(activeHighlightRect.top)}px`,
            left: `${String(activeHighlightRect.left)}px`,
            width: `${String(activeHighlightRect.width)}px`,
            height: `${String(activeHighlightRect.height)}px`,
          }}
        />
      )}

      <aside
        ref={cardRef}
        className="tour-card"
        data-placement={activePlacement}
        data-keeps-focus=""
        role="region"
        aria-label={t("guidedTour.regionLabel")}
      >
        <div className="tour-card__header">
          <div>
            <p className="tour-card__eyebrow">
              {t("guidedTour.stepOf", {
                value: String(safeIndex + 1),
                length: String(steps.length),
                workspaceLabel: currentStep.workspaceLabel,
              })}
            </p>
            <h2 className="tour-card__title" ref={titleRef} tabIndex={-1}>
              {currentStep.title}
            </h2>
          </div>
          <button
            type="button"
            className="tour-card__close"
            aria-label={t("guidedTour.close")}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div
          className="tour-card__dots"
          role="group"
          aria-label={t("guidedTour.progress")}
        >
          {steps.map((step, index) => (
            <button
              key={step.id}
              type="button"
              className={`tour-card__dot${
                index === safeIndex
                  ? " tour-card__dot--current"
                  : index < safeIndex
                    ? " tour-card__dot--done"
                    : ""
              }`}
              aria-label={t("guidedTour.goToStep", {
                value: String(index + 1),
                title: step.title,
              })}
              aria-current={index === safeIndex ? "step" : undefined}
              onClick={() => {
                goToStep(index);
              }}
            />
          ))}
        </div>

        <p className="tour-card__body">{currentStep.body}</p>
        {currentStep.hint && (
          <p className="tour-card__hint">{currentStep.hint}</p>
        )}

        <div className="tour-card__footer">
          {isLast ? (
            closeAction && renderAction(closeAction, 0)
          ) : (
            <button type="button" className="button--quiet" onClick={onClose}>
              {t("guidedTour.skip")}
            </button>
          )}
          <div className="tour-card__nav">
            {!isFirst && (
              <button
                type="button"
                className="button--secondary"
                onClick={() => {
                  goToStep(safeIndex - 1);
                }}
              >
                {t("guidedTour.back")}
              </button>
            )}
            {currentStep.actions && currentStep.actions.length > 0 ? (
              currentStep.actions
                .filter((action) => action !== closeAction)
                .map((action, index) => renderAction(action, index))
            ) : !isLast ? (
              <button
                className="button--primary"
                type="button"
                onClick={() => {
                  goToStep(safeIndex + 1);
                }}
              >
                {t("guidedTour.next")}
              </button>
            ) : (
              <button
                className="button--primary"
                type="button"
                onClick={handleFinish}
              >
                {t("guidedTour.closeButton")}
              </button>
            )}
          </div>
        </div>
      </aside>
    </>,
    document.body,
  );
}
