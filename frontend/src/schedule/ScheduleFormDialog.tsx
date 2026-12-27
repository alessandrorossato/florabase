import { useState } from "react";
import { FieldLabel } from "../components/FieldLabel";
import { Icon } from "../components/Icon";
import { FormActions } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { useLookOnly } from "../components/lookOnly";
import { eventLabels } from "../events/eventData";
import { activityIcons } from "../events/eventIcons";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
import { formatDate, formatDateTime } from "../i18n/format";
import { useServerCapability } from "../mobile/capabilities";
import type {
  Activity,
  RoutineRuleWrite,
  RoutineSummary,
  ScheduleEvent,
  ScheduleUpdate,
  ScheduleWrite,
  Target,
} from "./api";
import {
  DEFAULT_GROWING_SEASON_MONTHS,
  addDaysIso,
  formatRoutineRhythm,
  formatShortDay,
  previewNextDates,
  type RoutineCountsFrom,
  type RoutineUnit,
} from "./recurrence";
import { ScheduleTargetLabel } from "./ScheduleTargetLabel";
import { ScheduleTargetPicker } from "./ScheduleTargetPicker";
import { UnifiedTargetPicker } from "./UnifiedTargetPicker";
import {
  activityLabels,
  compatibleEventKinds,
  localDay,
  targetHref,
  targetLabels,
  type ActivityKind,
  type TargetKind,
} from "./state";

const t = getT(scheduleCatalog);

export interface ScheduleDialogState {
  action: "create" | "edit" | "complete" | "cancel" | "inspect";
  item: Activity | null;
  target: Target | null;
  due?: string;
  /** Pre-select "Repeats" when creating from the Routines page. */
  defaultRepeats?: boolean;
  /** One for each opened dialog, so that a completion is recorded once. */
  key?: string;
  /** "Change details" starts from the Journal entry recorded with the first completion. */
  recorded?: ScheduleEvent | null;
}

const ORDERED_ACTIVITY_KINDS: ActivityKind[] = [
  "water",
  "fertilize",
  "repot",
  "prune",
  "treat",
  "move",
  "inspect",
  "check_germination",
  "check_rooting",
  "harvest",
  "follow_up",
];

const BETA19_ACTIVITY_KINDS: ActivityKind[] = ORDERED_ACTIVITY_KINDS.filter(
  (k) => k !== "prune" && k !== "treat",
);

const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

function sameMonthSet(
  a: readonly number[] | null | undefined,
  b: readonly number[] | null | undefined,
): boolean {
  const norm = (list: readonly number[] | null | undefined) => {
    if (!list || list.length === 0 || list.length === 12) return "";
    return [...new Set(list)].sort((x, y) => x - y).join(",");
  };
  return norm(a) === norm(b);
}

export function ActivityDialog({
  dialog,
  busy,
  error,
  owner = true,
  defaultRecordJournal = true,
  growingSeasonMonths = DEFAULT_GROWING_SEASON_MONTHS,
  onClose,
  onSave,
  onTransition,
  onSkip,
  onStopRoutine,
  onUndo,
  onReload,
}: {
  dialog: ScheduleDialogState;
  busy: boolean;
  error: string;
  owner?: boolean;
  defaultRecordJournal?: boolean;
  growingSeasonMonths?: readonly number[];
  onClose: () => void;
  onSave: (payload: ScheduleWrite | ScheduleUpdate) => void;
  onTransition: (event: ScheduleEvent | null, completedOn?: string) => void;
  onSkip?: (item: Activity) => void;
  onStopRoutine?: (routine: RoutineSummary, keepOpen: boolean) => void;
  onUndo?: (item: Activity) => void;
  onReload: () => void;
}) {
  const item = dialog.item;
  const lookOnly = useLookOnly();
  const supportsRoutines = useServerCapability("schedule-routines");
  const today = localDay();

  const initialKind: ActivityKind =
    item?.activity_kind ??
    (dialog.target?.kind === "vegetative_lot" ||
    dialog.target?.kind === "propagation_attempt"
      ? "check_rooting"
      : supportsRoutines
        ? "water"
        : "inspect");

  const [kind, setKind] = useState<ActivityKind>(initialKind);
  const [title, setTitle] = useState(
    item
      ? item.title === activityLabels[item.activity_kind] && supportsRoutines
        ? ""
        : item.title
      : "",
  );
  const [due, setDue] = useState(item?.due_on ?? dialog.due ?? today);
  const [notes, setNotes] = useState(item?.notes ?? "");

  // Target state: unified picker when routines supported, legacy two-step on beta.19
  const [selectedTarget, setSelectedTarget] = useState<Target | null>(
    item?.target ?? dialog.target ?? null,
  );
  const [targetKind, setTargetKind] = useState<TargetKind | "">(
    (item?.target ?? dialog.target)?.kind ?? "",
  );
  const [targetId, setTargetId] = useState(
    (item?.target ?? dialog.target)?.id ?? "",
  );

  // Repeat state
  const existingRoutine = item?.routine ?? null;
  const [repeats, setRepeats] = useState(
    Boolean(existingRoutine) || Boolean(dialog.defaultRepeats),
  );
  // Kept as typed, so that the field can be emptied before another number.
  const [everyText, setEveryText] = useState(
    String(existingRoutine?.every ?? 1),
  );
  const every = Math.trunc(Number(everyText)) || 0;
  const [unit, setUnit] = useState<RoutineUnit>(
    existingRoutine?.unit ?? "week",
  );
  const [countsFrom, setCountsFrom] = useState<RoutineCountsFrom>(
    existingRoutine?.counts_from ?? "done",
  );
  const [months, setMonths] = useState<number[]>(() =>
    existingRoutine?.months ? [...existingRoutine.months] : [...ALL_MONTHS],
  );
  const [hasEndDate, setHasEndDate] = useState(
    Boolean(existingRoutine?.ends_on),
  );
  const [endsOn, setEndsOn] = useState(existingRoutine?.ends_on ?? "");

  // Complete dialog state
  const possible = compatibleEventKinds(item, supportsRoutines, lookOnly);
  // "Change details" opens a completion that already happened, with what was recorded.
  const changing = dialog.action === "complete" && item?.status === "completed";
  const [recordEvent, setRecordEvent] = useState(
    dialog.action === "complete" &&
      possible.length > 0 &&
      (changing
        ? Boolean(item.linked_event_id) || Boolean(item.linked_batch_id)
        : supportsRoutines
          ? defaultRecordJournal
          : true),
  );
  const [eventKind, setEventKind] = useState<ScheduleEvent["kind"]>(
    dialog.recorded?.kind ?? possible.at(0) ?? "observation",
  );
  const [actual, setActual] = useState(
    changing ? (item.completed_on ?? today) : today,
  );
  const [eventNotes, setEventNotes] = useState(dialog.recorded?.notes ?? "");
  const [destination, setDestination] = useState("");

  const activeTarget = supportsRoutines
    ? selectedTarget
    : targetKind && targetId
      ? { kind: targetKind, id: targetId }
      : null;

  const values = JSON.stringify([
    title,
    kind,
    due,
    notes,
    activeTarget?.kind ?? "",
    activeTarget?.id ?? "",
    repeats,
    everyText,
    unit,
    countsFrom,
    months,
    hasEndDate,
    endsOn,
    recordEvent,
    eventKind,
    actual,
    eventNotes,
    destination,
  ]);
  const [initialValues] = useState(values);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  function dismiss() {
    if (busy) return;
    if (values === initialValues) onClose();
    else setConfirmDiscard(true);
  }

  const normalizedMonths =
    months.length === 0 || months.length === 12
      ? null
      : [...months].sort((a, b) => a - b);

  const previewAnchorDay =
    existingRoutine && due === item?.due_on
      ? existingRoutine.anchor_day
      : Number(due.slice(8, 10)) || 1;

  const previewDates =
    supportsRoutines && repeats && /^\d{4}-\d{2}-\d{2}$/.test(due) && every >= 1
      ? previewNextDates(
          {
            every,
            unit,
            counts_from: countsFrom,
            months: normalizedMonths,
            ends_on: hasEndDate && endsOn ? endsOn : null,
            anchor_day: previewAnchorDay,
          },
          due,
          4,
        )
      : [];

  const monthMode: "all" | "season" | "custom" =
    months.length === 12
      ? "all"
      : sameMonthSet(months, growingSeasonMonths)
        ? "season"
        : "custom";

  const heading =
    dialog.action === "create"
      ? supportsRoutines
        ? t("scheduleScreen.planActivity")
        : t("scheduleScreen.scheduleActivity")
      : dialog.action === "edit"
        ? t("scheduleScreen.editRescheduleActivity")
        : dialog.action === "complete"
          ? changing
            ? t("scheduleScreen.changeDetails")
            : t("scheduleScreen.completeActivity")
          : dialog.action === "cancel"
            ? item?.routine && supportsRoutines
              ? t("scheduleScreen.cancelRoutineTitle")
              : t("scheduleScreen.cancelActivity")
            : t("scheduleScreen.scheduledActivity");

  const tomorrow = addDaysIso(today, 1) ?? today;
  const inAWeek = addDaysIso(today, 7) ?? today;
  const availableKinds = supportsRoutines
    ? ORDERED_ACTIVITY_KINDS
    : BETA19_ACTIVITY_KINDS;

  const isRoutineCancel =
    dialog.action === "cancel" && Boolean(item?.routine) && supportsRoutines;

  function buildRoutinePayload(): RoutineRuleWrite | null | undefined {
    if (!supportsRoutines) return undefined;
    if (!repeats) return existingRoutine ? null : undefined;
    const dateChanged = item ? due !== item.due_on : true;
    const rhythmChanged = existingRoutine
      ? every !== existingRoutine.every ||
        unit !== existingRoutine.unit ||
        countsFrom !== existingRoutine.counts_from ||
        !sameMonthSet(normalizedMonths, existingRoutine.months) ||
        (hasEndDate && endsOn ? endsOn : null) !==
          (existingRoutine.ends_on ?? null)
      : true;
    const rule: RoutineRuleWrite = {
      every: Math.max(1, Math.min(999, every)),
      unit,
      counts_from: countsFrom,
      months: normalizedMonths,
      ends_on: hasEndDate && endsOn ? endsOn : null,
    };
    // Send anchor_day only when the person changes the date or the rhythm.
    if (dateChanged || rhythmChanged) {
      rule.anchor_day = dateChanged
        ? Number(due.slice(8, 10)) || 1
        : (existingRoutine?.anchor_day ?? (Number(due.slice(8, 10)) || 1));
    }
    return rule;
  }

  return (
    <>
      <TaskDialog
        title={heading}
        className="schedule-activity-dialog"
        dismissOnBackdrop
        onClose={dismiss}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            if (dialog.action === "create" || dialog.action === "edit") {
              if (!supportsRoutines && targetKind && !targetId) return;
              const routinePayload = buildRoutinePayload();
              const trimmedTitle = title.trim();
              const basePayload: ScheduleWrite = {
                activity_kind: kind,
                title:
                  trimmedTitle ||
                  (supportsRoutines ? null : activityLabels[kind]),
                due_on: due,
                notes: notes.trim() || null,
                target: activeTarget
                  ? { kind: activeTarget.kind, id: activeTarget.id }
                  : null,
                ...(routinePayload !== undefined
                  ? { routine: routinePayload }
                  : {}),
              };
              if (item) {
                onSave({
                  ...basePayload,
                  expected_version: item.version,
                });
              } else {
                onSave(basePayload);
              }
            } else if (!isRoutineCancel) {
              onTransition(
                recordEvent
                  ? {
                      kind: eventKind,
                      occurred_on: actual,
                      notes: eventNotes.trim() || null,
                      destination_location_id:
                        eventKind === "movement" ? destination : null,
                    }
                  : null,
                supportsRoutines ? actual : undefined,
              );
            }
          }}
        >
          <header className="schedule-dialog-header">
            <h3>{heading}</h3>
          </header>
          <div className="schedule-dialog-content">
            {error && (
              <div role="alert" className="schedule-dialog-error">
                <p>{error}</p>
                {item && (
                  <button type="button" disabled={busy} onClick={onReload}>
                    {t("scheduleScreen.reloadCurrentActivity")}
                  </button>
                )}
              </div>
            )}
            {dialog.action === "create" || dialog.action === "edit" ? (
              supportsRoutines ? (
                <fieldset disabled={busy} className="schedule-plan-fields">
                  <div className="schedule-plan-section">
                    <span className="schedule-plan-label">
                      {t("scheduleScreen.what")}
                    </span>
                    <div
                      className="schedule-kind-chips"
                      role="radiogroup"
                      aria-label={t("scheduleScreen.what")}
                    >
                      {availableKinds.map((k) => {
                        const selected = kind === k;
                        return (
                          <button
                            key={k}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            className={`schedule-kind-chip${selected ? " schedule-kind-chip--active" : ""}`}
                            onClick={() => {
                              setKind(k);
                            }}
                          >
                            <Icon name={activityIcons[k]} />
                            <span>{activityLabels[k]}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="schedule-plan-section">
                    <span className="schedule-plan-label">
                      {t("scheduleScreen.for")}
                    </span>
                    <UnifiedTargetPicker
                      value={selectedTarget}
                      onChange={setSelectedTarget}
                      disabled={busy}
                    />
                  </div>

                  <div className="schedule-plan-section">
                    <label
                      className="schedule-plan-label"
                      htmlFor="schedule-when-input"
                    >
                      {t("scheduleScreen.when")}
                      <span className="sr-only">
                        {" "}
                        ({t("scheduleScreen.dueDate")})
                      </span>
                    </label>
                    <div className="schedule-when-row">
                      <input
                        id="schedule-when-input"
                        required
                        type="date"
                        value={due}
                        onChange={(e) => {
                          setDue(e.target.value);
                        }}
                      />
                      <div className="schedule-when-shortcuts">
                        <button
                          type="button"
                          className={`schedule-chip-btn${due === today ? " schedule-chip-btn--active" : ""}`}
                          onClick={() => {
                            setDue(today);
                          }}
                        >
                          {t("scheduleScreen.today")}
                        </button>
                        <button
                          type="button"
                          className={`schedule-chip-btn${due === tomorrow ? " schedule-chip-btn--active" : ""}`}
                          onClick={() => {
                            setDue(tomorrow);
                          }}
                        >
                          {t("scheduleActivityRow.tomorrow")}
                        </button>
                        <button
                          type="button"
                          className={`schedule-chip-btn${due === inAWeek ? " schedule-chip-btn--active" : ""}`}
                          onClick={() => {
                            setDue(inAWeek);
                          }}
                        >
                          {t("scheduleScreen.inAWeek")}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="schedule-repeat-card">
                    <div className="schedule-repeat-header">
                      <span className="schedule-plan-label">
                        {t("scheduleScreen.repeat")}
                      </span>
                      <div
                        className="segmented-control"
                        role="group"
                        aria-label={t("scheduleScreen.repeat")}
                      >
                        <button
                          type="button"
                          aria-pressed={!repeats}
                          onClick={() => {
                            setRepeats(false);
                          }}
                        >
                          {t("scheduleScreen.once")}
                        </button>
                        <button
                          type="button"
                          aria-pressed={repeats}
                          onClick={() => {
                            setRepeats(true);
                          }}
                        >
                          {t("scheduleScreen.repeats")}
                        </button>
                      </div>
                    </div>

                    {repeats && (
                      <div className="schedule-repeat-body">
                        <div className="schedule-repeat-row">
                          <label className="schedule-inline-field">
                            <span>{t("scheduleScreen.every")}</span>
                            <input
                              type="number"
                              min={1}
                              max={999}
                              required
                              value={everyText}
                              aria-label={t("scheduleScreen.every")}
                              onChange={(e) => {
                                setEveryText(e.target.value);
                              }}
                            />
                          </label>
                          <select
                            aria-label={t("scheduleScreen.repeatUnit")}
                            value={unit}
                            onChange={(e) => {
                              setUnit(e.target.value as RoutineUnit);
                            }}
                          >
                            <option value="day">
                              {t("scheduleScreen.unitDay")}
                            </option>
                            <option value="week">
                              {t("scheduleScreen.unitWeek")}
                            </option>
                            <option value="month">
                              {t("scheduleScreen.unitMonth")}
                            </option>
                            <option value="year">
                              {t("scheduleScreen.unitYear")}
                            </option>
                          </select>
                          <label className="schedule-inline-field">
                            <span>{t("scheduleScreen.countingFrom")}</span>
                            <select
                              value={countsFrom}
                              onChange={(e) => {
                                setCountsFrom(
                                  e.target.value as RoutineCountsFrom,
                                );
                              }}
                            >
                              <option value="done">
                                {t("scheduleScreen.countingFromDone")}
                              </option>
                              <option value="planned">
                                {t("scheduleScreen.countingFromPlanned")}
                              </option>
                            </select>
                          </label>
                        </div>

                        <div className="schedule-repeat-months">
                          <div className="schedule-repeat-months__presets">
                            <span>{t("scheduleScreen.months")}</span>
                            <button
                              type="button"
                              className={`schedule-chip-btn${monthMode === "all" ? " schedule-chip-btn--active" : ""}`}
                              onClick={() => {
                                setMonths([...ALL_MONTHS]);
                              }}
                            >
                              {t("scheduleScreen.monthsAllYear")}
                            </button>
                            <button
                              type="button"
                              className={`schedule-chip-btn${monthMode === "season" ? " schedule-chip-btn--active" : ""}`}
                              onClick={() => {
                                setMonths([...growingSeasonMonths]);
                              }}
                            >
                              {t("scheduleScreen.monthsGrowingSeason")}
                            </button>
                          </div>
                          <div
                            className="schedule-month-pills"
                            role="group"
                            aria-label={t("scheduleScreen.monthsCustom")}
                          >
                            {ALL_MONTHS.map((m) => {
                              const active = months.includes(m);
                              const label = formatDate(
                                new Date(2026, m - 1, 1),
                                {
                                  month: "short",
                                },
                              );
                              return (
                                <button
                                  key={m}
                                  type="button"
                                  className={`schedule-month-pill${active ? " schedule-month-pill--active" : ""}`}
                                  aria-pressed={active}
                                  onClick={() => {
                                    setMonths((prev) => {
                                      const next = prev.includes(m)
                                        ? prev.filter((x) => x !== m)
                                        : [...prev, m].sort((a, b) => a - b);
                                      return next.length > 0 ? next : [m];
                                    });
                                  }}
                                >
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="schedule-repeat-row">
                          <label className="schedule-inline-field">
                            <span>{t("scheduleScreen.until")}</span>
                            <select
                              value={hasEndDate ? "date" : "never"}
                              onChange={(e) => {
                                const on = e.target.value === "date";
                                setHasEndDate(on);
                                if (on && !endsOn) {
                                  setEndsOn(addDaysIso(due, 90) ?? due);
                                }
                              }}
                            >
                              <option value="never">
                                {t("scheduleScreen.untilStopped")}
                              </option>
                              <option value="date">
                                {t("scheduleScreen.untilDate")}
                              </option>
                            </select>
                          </label>
                          {hasEndDate && (
                            <input
                              type="date"
                              min={due}
                              value={endsOn}
                              aria-label={t("scheduleScreen.untilDate")}
                              onChange={(e) => {
                                setEndsOn(e.target.value);
                              }}
                            />
                          )}
                        </div>

                        <p className="schedule-repeat-preview" role="status">
                          {previewDates.length > 0
                            ? t("scheduleScreen.repeatPreview", {
                                dates: `${previewDates
                                  .map((d, i) =>
                                    // The year where it changes: 28 Dec, 28 Dec 2027.
                                    formatShortDay(d, {
                                      yearIfDifferentFrom:
                                        previewDates[i - 1] ?? today,
                                    }),
                                  )
                                  .join(", ")}…`,
                              })
                            : t("scheduleScreen.repeatPreviewNone")}
                        </p>
                        {dialog.action === "edit" && existingRoutine && (
                          <p className="schedule-guidance">
                            {t("scheduleScreen.repeatEditAppliesFuture")}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <label className="field">
                    {t("scheduleScreen.notes")}
                    <textarea
                      maxLength={20000}
                      rows={2}
                      value={notes}
                      onChange={(e) => {
                        setNotes(e.target.value);
                      }}
                    />
                  </label>

                  <label className="field">
                    {t("scheduleScreen.optionalTitle")}
                    <input
                      maxLength={255}
                      value={title}
                      placeholder={t(
                        "scheduleScreen.optionalTitlePlaceholder",
                        {
                          kind: activityLabels[kind],
                        },
                      )}
                      onChange={(e) => {
                        setTitle(e.target.value);
                      }}
                    />
                  </label>
                </fieldset>
              ) : (
                /* Legacy beta.19 server form (no routines, no prune/treat, title required) */
                <fieldset disabled={busy} className="schedule-edit-fields">
                  <label className="field schedule-field-full">
                    <FieldLabel as="span" required>
                      {t("scheduleScreen.title")}
                    </FieldLabel>
                    <input
                      required
                      maxLength={255}
                      value={title}
                      onChange={(e) => {
                        setTitle(e.target.value);
                      }}
                    />
                  </label>
                  <label className="field">
                    <FieldLabel as="span" required>
                      {t("scheduleScreen.activityKind")}
                    </FieldLabel>
                    <select
                      aria-required="true"
                      value={kind}
                      onChange={(e) => {
                        setKind(e.target.value as ActivityKind);
                      }}
                    >
                      {availableKinds.map((key) => (
                        <option key={key} value={key}>
                          {activityLabels[key]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <FieldLabel as="span" required>
                      {t("scheduleScreen.dueDate")}
                    </FieldLabel>
                    <input
                      required
                      type="date"
                      value={due}
                      onChange={(e) => {
                        setDue(e.target.value);
                      }}
                    />
                  </label>
                  <p className="schedule-guidance schedule-field-full">
                    {t("scheduleScreen.dateOnlyOverdueWorkStays")}
                  </p>
                  <label className="field schedule-field-full">
                    {t("scheduleScreen.targetType")}
                    <select
                      value={targetKind}
                      onChange={(e) => {
                        setTargetKind(e.target.value as TargetKind | "");
                        setTargetId("");
                      }}
                    >
                      <option value="">
                        {t("scheduleScreen.wholeCollectionNoSpecificRecord")}
                      </option>
                      {Object.entries(targetLabels).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {targetKind && (
                    <ScheduleTargetPicker
                      key={targetKind}
                      kind={targetKind}
                      value={targetId}
                      selected={
                        (item?.target ?? dialog.target)?.kind === targetKind
                          ? (item?.target ?? dialog.target)
                          : null
                      }
                      onChange={setTargetId}
                    />
                  )}
                  <label className="field schedule-field-full">
                    {t("scheduleScreen.planningNotes")}
                    <textarea
                      maxLength={20000}
                      value={notes}
                      onChange={(e) => {
                        setNotes(e.target.value);
                      }}
                    />
                  </label>
                </fieldset>
              )
            ) : (
              <>
                <p>
                  <strong>{item?.title}</strong> {t("scheduleScreen.due")}{" "}
                  {item && supportsRoutines
                    ? formatShortDay(item.due_on, {
                        weekday: true,
                        yearIfDifferentFrom: today,
                      })
                    : item?.due_on}
                </p>
                {item?.routine && supportsRoutines && (
                  <p className="schedule-rhythm-line">
                    <Icon name="repeat" />{" "}
                    <span>{formatRoutineRhythm(item.routine)}</span>
                  </p>
                )}
                {item?.target && (
                  <p>
                    {targetLabels[item.target.kind]}:{" "}
                    <a href={targetHref(item.target)}>
                      <ScheduleTargetLabel target={item.target} />
                    </a>
                    {item.target.lifecycle && item.target.lifecycle !== "active"
                      ? ` (${item.target.lifecycle})`
                      : ""}
                  </p>
                )}
                {dialog.action === "inspect" ? (
                  <>
                    <p>
                      {t("scheduleScreen.status")} {item?.status}
                    </p>
                    {item?.notes && (
                      <p className="schedule-notes">{item.notes}</p>
                    )}
                    {item?.completed_at && (
                      <p>
                        {t("scheduleScreen.completed", {
                          localeString: formatDateTime(
                            new Date(item.completed_at),
                            undefined,
                            "device",
                          ),
                        })}
                      </p>
                    )}
                    {item?.cancelled_at && (
                      <p>
                        {t("scheduleScreen.cancelled", {
                          localeString: formatDateTime(
                            new Date(item.cancelled_at),
                            undefined,
                            "device",
                          ),
                        })}
                      </p>
                    )}
                    {item?.linked_event_id && item.target && (
                      <a href={`${targetHref(item.target)}?tab=events`}>
                        {t("scheduleScreen.viewLinkedJournalEntry")}
                      </a>
                    )}
                    {item?.linked_batch_id && (
                      <p>{t("scheduleActivityRow.linkedLocationEntries")}</p>
                    )}
                    {item?.status === "completed" &&
                      !item.linked_event_id &&
                      !item.linked_batch_id && (
                        <p>
                          {t("scheduleScreen.completedWithoutAJournalEntry")}
                        </p>
                      )}
                  </>
                ) : isRoutineCancel && item?.routine ? (
                  <div className="schedule-routine-cancel-choices">
                    <p>
                      {t("scheduleScreen.cancelRoutinePrompt", {
                        title: item.title,
                      })}
                    </p>
                    <div className="schedule-routine-cancel-buttons">
                      {onSkip && (
                        <button
                          type="button"
                          className="button--secondary"
                          disabled={busy}
                          onClick={() => {
                            onSkip(item);
                          }}
                        >
                          {t("scheduleScreen.skipJustThisTime")}
                        </button>
                      )}
                      {onStopRoutine && (
                        <>
                          <button
                            type="button"
                            className="button--secondary"
                            disabled={busy}
                            onClick={() => {
                              if (item.routine)
                                onStopRoutine(item.routine, true);
                            }}
                          >
                            {t("scheduleScreen.stopKeepOpen")}
                          </button>
                          <button
                            type="button"
                            className="button--danger"
                            disabled={busy}
                            onClick={() => {
                              if (item.routine)
                                onStopRoutine(item.routine, false);
                            }}
                          >
                            {t("scheduleScreen.stopCancelOpen")}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : dialog.action === "cancel" ? (
                  <p>{t("scheduleScreen.cancelThisPlannedActivity")}</p>
                ) : (
                  <fieldset disabled={busy} className="schedule-plan-fields">
                    {supportsRoutines && (
                      <label className="field">
                        <FieldLabel as="span" required>
                          {t("scheduleScreen.actualOccurrenceDate")}
                        </FieldLabel>
                        <input
                          required
                          type="date"
                          value={actual}
                          onChange={(e) => {
                            setActual(e.target.value);
                          }}
                        />
                      </label>
                    )}
                    {possible.length > 0 ? (
                      <>
                        <p>
                          {t("scheduleScreen.completionAddsToJournalByDefault")}
                        </p>
                        <label className="schedule-check">
                          <input
                            type="radio"
                            name="completion"
                            checked={recordEvent}
                            onChange={() => {
                              setRecordEvent(true);
                            }}
                          />{" "}
                          {t("scheduleScreen.markDoneAndAddToJournal")}
                        </label>
                        <label className="schedule-check">
                          <input
                            type="radio"
                            name="completion"
                            checked={!recordEvent}
                            onChange={() => {
                              setRecordEvent(false);
                            }}
                          />{" "}
                          {t("scheduleScreen.markDoneOnly")}
                        </label>
                      </>
                    ) : (
                      <p>{t("scheduleScreen.thisTargetOrActivityUses")}</p>
                    )}
                    {recordEvent && (
                      <>
                        <label className="field">
                          {t("scheduleScreen.journalEntryKind")}
                          <select
                            value={eventKind}
                            onChange={(e) => {
                              setEventKind(
                                e.target.value as ScheduleEvent["kind"],
                              );
                            }}
                          >
                            {possible.map((k) => (
                              <option key={k} value={k}>
                                {eventLabels[k]}
                              </option>
                            ))}
                          </select>
                        </label>
                        {!supportsRoutines && (
                          <label className="field">
                            <FieldLabel as="span" required>
                              {t("scheduleScreen.actualOccurrenceDate")}
                            </FieldLabel>
                            <input
                              required
                              type="date"
                              value={actual}
                              onChange={(e) => {
                                setActual(e.target.value);
                              }}
                            />
                          </label>
                        )}
                        <p className="muted">
                          {t("scheduleScreen.confirmTheActualDayIndependently")}
                        </p>
                        {eventKind === "movement" && (
                          <ScheduleTargetPicker
                            kind="location"
                            value={destination}
                            selected={null}
                            onChange={setDestination}
                          />
                        )}
                        <label className="field">
                          {t("scheduleScreen.journalEntryNotes")}
                          <textarea
                            value={eventNotes}
                            maxLength={20000}
                            onChange={(e) => {
                              setEventNotes(e.target.value);
                            }}
                          />
                        </label>
                        {eventKind === "movement" && (
                          <p>
                            {t(
                              "scheduleScreen.recordingThisMovementAlsoUpdates",
                            )}
                          </p>
                        )}
                      </>
                    )}
                  </fieldset>
                )}
              </>
            )}
          </div>
          <FormActions>
            <button
              type="button"
              className="button--secondary"
              disabled={busy}
              onClick={dismiss}
            >
              {dialog.action === "inspect"
                ? t("scheduleScreen.close")
                : t("scheduleScreen.cancel")}
            </button>
            {dialog.action === "inspect" &&
              owner &&
              !lookOnly &&
              supportsRoutines &&
              item?.status === "completed" &&
              onUndo && (
                <button
                  type="button"
                  className="button--secondary"
                  disabled={busy}
                  onClick={() => {
                    onUndo(item);
                  }}
                >
                  {t("scheduleScreen.undo")}
                </button>
              )}
            {dialog.action !== "inspect" && !isRoutineCancel && (
              <button
                type="submit"
                disabled={
                  busy ||
                  (!supportsRoutines &&
                    (dialog.action === "create" || dialog.action === "edit") &&
                    Boolean(targetKind) &&
                    !targetId) ||
                  (recordEvent && eventKind === "movement" && !destination)
                }
              >
                {busy
                  ? t("scheduleScreen.saving")
                  : dialog.action === "create" || dialog.action === "edit"
                    ? t("scheduleScreen.saveActivity")
                    : dialog.action === "cancel"
                      ? t("scheduleScreen.confirmCancellation")
                      : recordEvent
                        ? t("scheduleScreen.markDoneAndAddToJournal")
                        : t("scheduleScreen.markDoneOnly")}
              </button>
            )}
          </FormActions>
        </form>
      </TaskDialog>
      {confirmDiscard && (
        <TaskDialog
          title={t("scheduleScreen.discardUnsavedActivityChanges")}
          className="schedule-discard-dialog"
          dismissOnBackdrop
          onClose={() => {
            setConfirmDiscard(false);
          }}
        >
          <h3>{t("scheduleScreen.discardUnsavedActivityChanges")}</h3>
          <p>{t("scheduleScreen.yourEntriesWillBeLost")}</p>
          <FormActions>
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setConfirmDiscard(false);
              }}
            >
              {t("scheduleScreen.continueEditing")}
            </button>
            <button type="button" className="button--danger" onClick={onClose}>
              {t("scheduleScreen.discardChanges")}
            </button>
          </FormActions>
        </TaskDialog>
      )}
    </>
  );
}
