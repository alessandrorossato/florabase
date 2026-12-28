import type { ReactNode } from "react";

import { FieldHelp } from "../components/ContextualHelp";
import { FieldLabel } from "../components/FieldLabel";
import { getT } from "../i18n";
import { sowingsCatalog } from "../i18n/catalogs/sowings";

const t = getT(sowingsCatalog);

/** The day and the number of one germination count. */
export function GerminationFields({
  date,
  count,
  disabled,
  dateNote,
  onDate,
  onCount,
}: {
  date: string;
  count: string;
  disabled: boolean;
  /** What is already known about the chosen day. */
  dateNote?: ReactNode;
  onDate: (value: string) => void;
  onCount: (value: string) => void;
}) {
  return (
    <>
      <div className="field">
        <FieldLabel required htmlFor="germination-observed-on">
          {t("germinationSection.date")}
        </FieldLabel>
        <input
          id="germination-observed-on"
          type="date"
          required
          value={date}
          disabled={disabled}
          onChange={(event) => {
            onDate(event.currentTarget.value);
          }}
        />
        {dateNote}
      </div>
      <div className="field">
        <FieldLabel required htmlFor="germination-new-count">
          {t("germinationSection.newlyGerminated")}
        </FieldLabel>
        <input
          id="germination-new-count"
          aria-describedby="germination-new-count-help"
          type="number"
          min="0"
          step="1"
          required
          value={count}
          disabled={disabled}
          onChange={(event) => {
            onCount(event.currentTarget.value);
          }}
        />
        <FieldHelp id="germination-new-count-help">
          {t("germinationSection.countNewGerminationsSinceThe")}
        </FieldHelp>
      </div>
    </>
  );
}
