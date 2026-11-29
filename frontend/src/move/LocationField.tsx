/**
 * MOVE-001 edit-form location: read-only, changed through Move… so the change is dated and
 * kept in history. A collapsed "Correct location without history" keeps the old picker for
 * typo fixes; the form then sends `location_correction: true`.
 */
import { useId, type ReactNode } from "react";
import "./move.css";

export function ReadOnlyLocationField({
  label = "Location",
  displayLabel,
  onMove,
  correcting,
  onCorrectingChange,
  disabled = false,
  children,
}: {
  label?: string;
  displayLabel: string | null;
  onMove?: () => void;
  correcting: boolean;
  onCorrectingChange: (correcting: boolean) => void;
  disabled?: boolean;
  /** The ordinary location picker, shown only while correcting. */
  children: ReactNode;
}) {
  const warningId = useId();
  return (
    <div className="field location-readonly">
      <span className="field-label">{label}</span>
      <div className="location-readonly__value">
        <span>{displayLabel ?? "Location not recorded"}</span>
        {onMove && !disabled && (
          <button type="button" className="button--secondary" onClick={onMove}>
            Move…
          </button>
        )}
      </div>
      <p className="field-help">
        Use Move… to change the location with a date, so the move stays in
        history.
      </p>
      <details
        className="location-correction"
        open={correcting}
        onToggle={(event) => {
          onCorrectingChange(event.currentTarget.open);
        }}
      >
        <summary>Correct location without history</summary>
        <p
          id={warningId}
          className="field-help location-correction__warning"
          role="note"
        >
          Only for fixing a mistake: the location is overwritten and no move is
          recorded.
        </p>
        {correcting && children}
      </details>
    </div>
  );
}
