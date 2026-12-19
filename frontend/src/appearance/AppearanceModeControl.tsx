import { useRef, type KeyboardEvent } from "react";

import { appearanceLabels, useAppearance, type Appearance } from "./theme";

const appearances: Appearance[] = ["system", "light", "dark"];

/**
 * One System / Light / Dark control for Settings and the workbench rail: a radio group
 * drawn as a segmented control (arrow keys, Home and End move and select, one tab stop).
 *
 * `compact` keeps the rail variant narrow. Name the group with `label`, or with
 * `labelledBy` pointing at a visible heading or legend (a surrounding fieldset legend
 * does not name a nested radiogroup).
 */
export function AppearanceModeControl({
  compact = false,
  label,
  labelledBy,
}: {
  compact?: boolean;
  label?: string;
  labelledBy?: string;
}) {
  const { appearance, setAppearance } = useAppearance();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = appearances.length - 1;
    const next =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? index === last
          ? 0
          : index + 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? index === 0
            ? last
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    setAppearance(appearances[next]);
    buttons.current[next]?.focus();
  }

  return (
    <div
      className={`segmented-control appearance-mode-control${compact ? " appearance-mode-control--compact" : ""}`}
      role="radiogroup"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
    >
      {appearances.map((value, index) => (
        <button
          key={value}
          ref={(element) => {
            buttons.current[index] = element;
          }}
          type="button"
          role="radio"
          aria-checked={appearance === value}
          tabIndex={appearance === value ? 0 : -1}
          onClick={() => {
            setAppearance(value);
          }}
          onKeyDown={(event) => {
            move(event, index);
          }}
        >
          {appearanceLabels[value]}
        </button>
      ))}
    </div>
  );
}
