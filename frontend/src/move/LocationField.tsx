/**
 * MOVE-001 edit-form location: read-only, changed through Move… so the change is dated and
 * kept in history. A collapsed "Correct location without history" keeps the old picker for
 * typo fixes; the form then sends `location_correction: true`.
 */
import { useId, type ReactNode } from "react";
import "./move.css";
import { getT } from "../i18n";
import { moveCatalog } from "../i18n/catalogs/move";
const t = getT(moveCatalog);

export function ReadOnlyLocationField({
  label = t("locationField.location"),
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
        <span>{displayLabel ?? t("locationField.locationNotRecorded")}</span>
        {onMove && !disabled && (
          <button type="button" className="button--secondary" onClick={onMove}>
            {t("locationField.move")}
          </button>
        )}
      </div>
      <p className="field-help">{t("locationField.useMoveToChangeThe")}</p>
      <details
        className="location-correction"
        open={correcting}
        onToggle={(event) => {
          onCorrectingChange(event.currentTarget.open);
        }}
      >
        <summary>{t("locationField.correctLocationWithoutHistory")}</summary>
        <p
          id={warningId}
          className="field-help location-correction__warning"
          role="note"
        >
          {t("locationField.onlyForFixingAMistake")}
        </p>
        {correcting && children}
      </details>
    </div>
  );
}
