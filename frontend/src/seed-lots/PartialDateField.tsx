import "./partial-date.css";
import { useContext, useEffect, useRef, useState } from "react";
import { FieldLabel } from "../components/FieldLabel";
import { FormResetContext } from "../components/formResetContext";
import type { PartialDate } from "./api";
import { FieldHelp } from "../components/ContextualHelp";
import { describedBy } from "../components/aria";
import { FieldError } from "../components/form/Field";
import { useFieldError } from "../components/form/formContext";
import { getT } from "../i18n";
import { seedLotsCatalog } from "../i18n/catalogs/seedLots";
const t = getT(seedLotsCatalog);

type Precision = PartialDate["precision"];
type Part = "year" | "month" | "day";
/** What the user has typed so far. Never a payload: a missing part stays "". */
interface Draft {
  precision: Precision | "";
  year: string;
  month: string;
  day: string;
}
const neededParts: Record<Precision, Part[]> = {
  year: ["year"],
  month: ["year", "month"],
  day: ["year", "month", "day"],
};

function draftOf(value: PartialDate | null, fallback: Precision | ""): Draft {
  const text = (part: number | null | undefined) =>
    part == null ? "" : String(part);
  const precision = value?.precision ?? fallback;
  return {
    precision,
    year: text(value?.year),
    month: precision === "year" ? "" : text(value?.month),
    day: precision === "day" ? text(value?.day) : "",
  };
}

/** The first part that is missing or not a real calendar value, with its upper bound. */
function problemOf(draft: Draft): { part: Part; max: number } | null {
  if (!draft.precision) return null;
  for (const part of neededParts[draft.precision]) {
    const max =
      part === "year"
        ? 9999
        : part === "month"
          ? 12
          : // The Gregorian calendar repeats every 400 years; 2000 keeps Date away from 2-digit years.
            new Date(
              Date.UTC(
                2000 + (Number(draft.year) % 400),
                Number(draft.month),
                0,
              ),
            ).getUTCDate();
    const number = Number(draft[part]);
    if (!draft[part] || !Number.isInteger(number) || number < 1 || number > max)
      return { part, max };
  }
  return null;
}

/** Only call for a complete draft. */
function valueOf(draft: Draft): PartialDate | null {
  if (!draft.precision) return null;
  return {
    precision: draft.precision,
    year: Number(draft.year),
    ...(draft.precision !== "year" ? { month: Number(draft.month) } : {}),
    ...(draft.precision === "day" ? { day: Number(draft.day) } : {}),
  };
}

const sameDate = (a: PartialDate | null, b: PartialDate | null) =>
  a?.precision === b?.precision &&
  a?.year === b?.year &&
  (a?.month ?? null) === (b?.month ?? null) &&
  (a?.day ?? null) === (b?.day ?? null);

/**
 * Edits a PartialDate without ever inventing a part. `onChange` receives a complete
 * PartialDate, or null both for "unknown" and while the draft is incomplete. An
 * incomplete draft marks its empty input invalid (custom validity), which blocks native
 * submission; forms with `noValidate` ask `invalidDateControls` before saving.
 */
export function PartialDateField({
  id,
  label,
  value,
  onChange,
  disabled,
  showHelp = true,
  helpText,
  hidePrecisionLabel = false,
  unknownOption = true,
  fieldName,
}: {
  id: string;
  label: string;
  value: PartialDate | null;
  onChange: (value: PartialDate | null) => void;
  disabled: boolean;
  showHelp?: boolean;
  helpText?: string;
  hidePrecisionLabel?: boolean;
  /** False where "unknown" is chosen elsewhere: precision then starts at Complete date. */
  unknownOption?: boolean;
  /** Form key for errors in a FormLayout. */
  fieldName?: string;
}) {
  const error = useFieldError(fieldName, label);
  const fallback = unknownOption ? "" : "day";
  const resetKey = useContext(FormResetContext);
  const [draft, setDraft] = useState(() => draftOf(value, fallback));
  // The value this draft stands for; a different `value` or enclosing form reset replaces it.
  const [seen, setSeen] = useState(value);
  const [seenResetKey, setSeenResetKey] = useState(resetKey);
  if (seenResetKey !== resetKey || !sameDate(seen, value)) {
    setSeenResetKey(resetKey);
    setSeen(value);
    setDraft(draftOf(value, fallback));
  }
  const problem = problemOf(draft);
  const invalid = error.describedBy !== undefined;
  const message = problem
    ? t("partialDateField.isIncompleteEnterAValid", {
        label,
        part: problem.part,
        max: String(problem.max),
      })
    : "";
  const parts = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const input = parts.current?.querySelector<HTMLInputElement>(
      `[data-date-control="${problem?.part ?? ""}"]`,
    );
    input?.setCustomValidity(message);
    return () => input?.setCustomValidity("");
  }, [message, problem?.part]);

  function change(next: Draft) {
    const emitted = problemOf(next) ? null : valueOf(next);
    setDraft(next);
    setSeen(emitted);
    if (!sameDate(emitted, value)) onChange(emitted);
  }
  const helpId = `${id}-precision-help`;
  const problemId = `${id}-problem`;
  const bounds = { year: 9999, month: 12, day: 31 };
  const partLabel: Record<Part, string> = {
    year: t("partialDateField.year"),
    month: t("partialDateField.month"),
    day: t("partialDateField.day"),
  };
  return (
    <fieldset
      className="partial-date partial-date--stacked"
      data-field={fieldName}
    >
      <legend>{label}</legend>
      <div className="field">
        <label
          htmlFor={`${id}-precision`}
          className={hidePrecisionLabel ? "sr-only" : undefined}
        >
          {t("partialDateField.labelPrecision", { label })}
        </label>
        <select
          aria-describedby={describedBy(
            showHelp && helpId,
            !problem && error.describedBy,
          )}
          aria-invalid={(!problem && invalid) || undefined}
          id={`${id}-precision`}
          disabled={disabled}
          value={draft.precision}
          onChange={(event) => {
            const precision = event.currentTarget.value as Precision | "";
            // Keep what was typed, drop what the new precision does not need, add nothing.
            const keep = precision ? neededParts[precision] : [];
            change({
              precision,
              year: keep.includes("year") ? draft.year : "",
              month: keep.includes("month") ? draft.month : "",
              day: keep.includes("day") ? draft.day : "",
            });
          }}
        >
          {unknownOption && (
            <option value="">{t("partialDateField.unknown")}</option>
          )}
          <option value="year">{t("partialDateField.year")}</option>
          <option value="month">{t("partialDateField.yearAndMonth")}</option>
          <option value="day">{t("partialDateField.completeDate")}</option>
        </select>
        {showHelp && (
          <FieldHelp id={helpId}>
            {helpText ?? t("partialDateField.chooseOnlyThePrecisionYou")}
          </FieldHelp>
        )}
      </div>
      {draft.precision && (
        <div className="partial-date-parts" ref={parts}>
          {neededParts[draft.precision].map((part) => (
            <div className="field" key={part}>
              <FieldLabel htmlFor={`${id}-${part}`} required>
                {partLabel[part]}
              </FieldLabel>
              <input
                id={`${id}-${part}`}
                data-date-control={part}
                aria-required="true"
                aria-describedby={describedBy(
                  problem?.part === part && !invalid && problemId,
                  (!problem || problem.part === part) && error.describedBy,
                )}
                aria-invalid={
                  (invalid && (!problem || problem.part === part)) || undefined
                }
                type="number"
                min="1"
                max={bounds[part]}
                disabled={disabled}
                value={draft[part]}
                onChange={(event) => {
                  change({ ...draft, [part]: event.currentTarget.value });
                }}
              />
            </div>
          ))}
        </div>
      )}
      {problem && !invalid && (
        <p className="field-help" id={problemId}>
          {t("partialDateField.enterAValid1Or", {
            part: problem.part,
            max: String(problem.max),
          })}
        </p>
      )}
      <FieldError id={error.errorId} messages={error.messages} />
    </fieldset>
  );
}
