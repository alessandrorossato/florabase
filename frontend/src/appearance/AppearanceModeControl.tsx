import { appearanceLabels, useAppearance, type Appearance } from "./theme";

const appearances: Appearance[] = ["system", "light", "dark"];

/**
 * One System / Light / Dark control for Settings and the workbench rail.
 *
 * `compact` keeps the rail variant narrow; the surrounding fieldset legend or
 * group label supplies the accessible name when `label` is omitted.
 */
export function AppearanceModeControl({
  compact = false,
  label,
}: {
  compact?: boolean;
  label?: string;
}) {
  const { appearance, setAppearance } = useAppearance();
  return (
    <div
      className={`segmented-control appearance-mode-control${compact ? " appearance-mode-control--compact" : ""}`}
      role={label ? "group" : undefined}
      aria-label={label}
    >
      {appearances.map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={appearance === value}
          onClick={() => {
            setAppearance(value);
          }}
        >
          {appearanceLabels[value]}
        </button>
      ))}
    </div>
  );
}
