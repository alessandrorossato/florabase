import { useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import {
  ApiError,
  activeCsrfToken,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { FieldHelp } from "../components/ContextualHelp";
import { FieldLabel } from "../components/FieldLabel";
import { TaskDialog } from "../components/TaskDialog";
import { extractApiConflictDetail } from "../components/deleteRefusal";
import { useLookOnly } from "../components/lookOnly";
import { newIdempotencyKey } from "../field-capture/api";
import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import { locationsForScope, type LocationResponse } from "../locations/api";
import { isJournalEntryKind } from "../offline-actions/api";
import { useActionSaver } from "../offline-actions/useActions";
import { localDay } from "../schedule/calendar";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import type { PartialDate } from "../seed-lots/api";
import { hasDateDraft, invalidDateControls } from "../seed-lots/dateControls";
import {
  createEvent,
  updateEvent,
  type EventKind,
  type EventResponse,
  type EventTargetKind,
} from "./api";
import { phenophaseKinds, phenophaseLabels, type Phenophase } from "./eventData";
import { eventKindLabels } from "./eventKindLabels";
import { OccurrenceDateChoice, type DateChoice } from "./OccurrenceDateChoice";

const t = getT(eventsCatalog);
const tOffline = getT(offlineActionsCatalog);

type MutationState =
  | { status: "idle" }
  | { status: "pending" }
  | { status: "error"; message: string };

interface EventFormState {
  kind: EventKind;
  occurredOn: PartialDate | null;
  notes: string;
  destinationLocationId: string;
  recipient: string;
  resultingPlantId: string;
  measurementValue: string;
  measurementUnit: "mm" | "cm" | "m";
  measurementApproximate: boolean;
  phenophase: Phenophase | "";
  phenologyApproximate: boolean;
  /** One for each opened form: pressing Save twice, or sending it later, adds one entry. */
  entryKey: string;
}

type StagedKind = keyof typeof phenophaseKinds;
const stagedKind = (kind: EventKind): kind is StagedKind =>
  kind in phenophaseKinds;
const kindOfPhase = (phase: Phenophase) =>
  (Object.keys(phenophaseKinds) as StagedKind[]).find((kind) =>
    phenophaseKinds[kind].includes(phase),
  ) ?? "observation";

const lifecycleKinds = new Set<EventKind>([
  "transfer",
  "death",
  "loss",
  "discarded",
]);

/** UX-12: care & observation kinds offered when creating a new Journal entry. */
const createCareKinds: readonly EventKind[] = [
  "observation",
  "watering",
  "feeding",
  "repotting",
  "pruning",
  "treatment",
  "measurement",
  "other",
];

/** UX-12 (Q4): lifecycle status-change kinds without a separate workflow. */
const createStatusKinds: readonly EventKind[] = ["death", "loss", "discarded"];

/** UX-12: kinds hidden on Create because they have dedicated workflows or merge into phenology. */
const legacyOnlyKinds = new Set<EventKind>([
  "movement",
  "harvest",
  "transfer",
  "flowering",
  "fruiting",
  "extraction",
  "reintegration",
]);

function blankForm(
  dateChoice: DateChoice = "today",
  initialKind: EventKind = "observation",
): EventFormState {
  const [year, month, day] = localDay().split("-").map(Number);
  return {
    kind: initialKind,
    occurredOn:
      dateChoice === "today" ? { precision: "day", year, month, day } : null,
    notes: "",
    destinationLocationId: "",
    recipient: "",
    resultingPlantId: "",
    measurementValue: "",
    measurementUnit: "cm",
    measurementApproximate: false,
    phenophase: "",
    phenologyApproximate: false,
    entryKey: newIdempotencyKey(),
  };
}

function formFrom(event: EventResponse): EventFormState {
  return {
    kind: event.kind,
    occurredOn: event.occurred_on,
    notes: event.notes ?? "",
    destinationLocationId: event.destination_location_id ?? "",
    recipient: event.recipient ?? "",
    resultingPlantId: event.resulting_plant_id ?? "",
    measurementValue: event.measurement?.value ?? "",
    measurementUnit: event.measurement?.unit ?? "cm",
    measurementApproximate: event.measurement?.is_approximate ?? false,
    phenophase: event.phenology?.phase ?? "",
    phenologyApproximate: event.phenology?.date_is_approximate ?? false,
    entryKey: "",
  };
}

export function eventDeleteErrorMessage(error: unknown): string {
  const conflict = extractApiConflictDetail(error);
  if (!conflict) return t("eventJournal.florabaseCouldNotDeleteThis");
  if (conflict.code === "harvest_event_owned")
    return t("eventJournal.thisEntryCannotBeDeletedHarvest");
  if (conflict.code === "operation_event_requires_undo")
    return t("eventJournal.thisEntryCannotBeDeletedOperation");
  if (conflict.code === "event_retained_by_schedule")
    return t("eventJournal.thisEntryCannotBeDeletedSchedule");
  if (conflict.code === "event_has_photos")
    return (
      conflict.message ?? t("eventJournal.thisEntryCannotBeDeletedPhotos")
    );
  return conflict.message ?? t("eventJournal.thisEntryCannotBeDeleted");
}

export function EventDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <TaskDialog
      title={title}
      onClose={onClose}
      dismissOnBackdrop
      className="journal-entry-dialog"
    >
      <h3>{title}</h3>
      {children}
    </TaskDialog>
  );
}

export function EventEntryDialog({
  editor,
  targetKind,
  targetId,
  targetLabel,
  locations,
  newEntryDateChoice = "today",
  initialKind = "observation",
  phenologyEntry = false,
  onMove,
  onTransfer,
  harvestHref,
  onSaved,
  onClose,
}: {
  editor: EventResponse | "create";
  targetKind: EventTargetKind;
  targetId: string;
  targetLabel: string;
  locations: LocationResponse[];
  newEntryDateChoice?: DateChoice;
  initialKind?: EventKind;
  phenologyEntry?: boolean;
  onMove?: () => void;
  onTransfer?: (trigger: HTMLButtonElement | null) => void;
  harvestHref?: string;
  onSaved: (result: { creating: boolean; waiting: boolean }) => Promise<void>;
  onClose: () => void;
}) {
  const auth = useAuth();
  const lookOnly = useLookOnly();
  const saveAction = useActionSaver();
  const { capability, sessionExpired } = auth;
  const entryForm = useRef<HTMLFormElement>(null);

  const [initialForm] = useState<EventFormState>(() =>
    editor === "create"
      ? blankForm(
          newEntryDateChoice,
          initialKind === "measurement" && targetKind !== "plant"
            ? "observation"
            : initialKind,
        )
      : formFrom(editor),
  );
  const [form, setForm] = useState<EventFormState>(initialForm);
  const [mutation, setMutation] = useState<MutationState>({ status: "idle" });
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);
  const pending = mutation.status === "pending";

  function dismissEditor() {
    if (pending) return;
    // A date choice change or a half-typed date is unsaved input even while the value is still null.
    const checkedChoice = entryForm.current?.querySelector<HTMLInputElement>(
      '[data-date-control="choice"]:checked',
    )?.value;
    const initialChoice =
      editor === "create"
        ? newEntryDateChoice
        : editor.occurred_on
          ? "other"
          : "unknown";
    const dateInput =
      hasDateDraft(entryForm.current) ||
      (checkedChoice !== undefined && checkedChoice !== initialChoice);
    if (JSON.stringify(form) === JSON.stringify(initialForm) && !dateInput)
      onClose();
    else setConfirmDiscard(true);
  }

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const save =
      editor === "create" && isJournalEntryKind(form.kind) ? saveAction : null;
    if (pending || (!csrfToken && !save)) return;
    if (form.kind === "movement" && !form.destinationLocationId) {
      setMutation({
        status: "error",
        message: t("eventJournal.chooseTheDestinationLocationFor"),
      });
      return;
    }
    const staged =
      stagedKind(form.kind) && form.phenophase ? form.phenophase : null;
    if (phenologyEntry && !staged) {
      setMutation({
        status: "error",
        message: t("eventJournal.chooseThePhenologicalStageYou"),
      });
      return;
    }
    if (staged && form.phenologyApproximate && !form.occurredOn) {
      setMutation({
        status: "error",
        message: t("eventJournal.enterTheEstimatedDateBefore"),
      });
      return;
    }
    // Null also stands for "no choice yet" and "date still incomplete": neither is unknown.
    const dateControl = invalidDateControls(event.currentTarget).at(0);
    if (dateControl) {
      dateControl.focus();
      setMutation({ status: "error", message: dateControl.validationMessage });
      return;
    }
    const measuring = form.kind === "measurement";
    if (measuring && !form.occurredOn) {
      setMutation({
        status: "error",
        message: t("eventJournal.enterWhenThisHeightWas"),
      });
      return;
    }
    const height = form.measurementValue.trim();
    if (
      measuring &&
      (!/^\d+(\.\d{1,3})?$/.test(height) || Number(height) <= 0)
    ) {
      setMutation({
        status: "error",
        message: t("eventJournal.enterTheHeightAsA"),
      });
      return;
    }
    const payload = {
      kind: form.kind,
      occurred_on: form.occurredOn,
      notes: form.notes.trim() || null,
      destination_location_id:
        form.kind === "movement" ? form.destinationLocationId : null,
      recipient:
        form.kind === "transfer" ? form.recipient.trim() || null : null,
      resulting_plant_id:
        form.kind === "extraction" || form.kind === "reintegration"
          ? form.resultingPlantId
          : null,
      measurement: measuring
        ? {
            quantity: "height" as const,
            value: height,
            unit: form.measurementUnit,
            is_approximate: form.measurementApproximate,
          }
        : null,
      phenology: staged
        ? { phase: staged, date_is_approximate: form.phenologyApproximate }
        : null,
    };
    setMutation({ status: "pending" });
    try {
      const creating = editor === "create";
      if (save) {
        const saved = await save({
          key: form.entryKey,
          label: targetLabel,
          action: {
            type: "journal_entry",
            target_kind: targetKind === "plant" ? "plant" : "plant_group",
            target_id: targetId,
            event: payload,
          },
        });
        if (saved.status === "waiting") {
          setMutation({ status: "idle" });
          await onSaved({ creating, waiting: true });
          return;
        }
      } else if (creating) {
        await createEvent(targetKind, targetId, payload, csrfToken, capability);
      } else {
        await updateEvent(editor.id, payload, csrfToken, capability);
      }
      setMutation({ status: "idle" });
      await onSaved({ creating, waiting: false });
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        setMutation({ status: "idle" });
        sessionExpired();
        return;
      }
      const conflict = extractApiConflictDetail(error);
      setMutation({
        status: "error",
        message:
          error instanceof ApiError && error.status === 422
            ? t("eventJournal.checkTheEntryDetailsAnd")
            : conflict?.message
              ? conflict.message
              : lookOnly
                ? tOffline("queue.saveFailed")
                : t("eventJournal.florabaseCouldNotSaveOr"),
      });
    }
  }

  return (
    <>
      <EventDialog
        title={
          editor === "create"
            ? phenologyEntry
              ? t("eventJournal.recordPhenology")
              : t("eventJournal.addEntry")
            : t("eventJournal.editEntry")
        }
        onClose={dismissEditor}
      >
        <form
          className="event-form"
          ref={entryForm}
          onSubmit={(event) => void submit(event)}
          noValidate
        >
          {!phenologyEntry && (
            <div className="field">
              <FieldLabel htmlFor={`event-kind-${targetId}`} required>
                {t("eventJournal.entryType")}
              </FieldLabel>
              <select
                aria-describedby={`event-kind-help-${targetId}`}
                id={`event-kind-${targetId}`}
                aria-required="true"
                value={
                  editor === "create" && stagedKind(form.kind)
                    ? "observation"
                    : form.kind
                }
                disabled={pending}
                onChange={(event) => {
                  const kind = event.currentTarget.value as EventKind;
                  setForm((current) => ({
                    ...current,
                    kind,
                    destinationLocationId:
                      kind === "movement" ? current.destinationLocationId : "",
                    // A stage from another kind is cleared with its approximate flag.
                    ...(editor === "create" && kind === "observation"
                      ? {}
                      : stagedKind(kind) &&
                          current.phenophase &&
                          phenophaseKinds[kind].includes(current.phenophase)
                        ? {}
                        : { phenophase: "", phenologyApproximate: false }),
                  }));
                  setMutation({ status: "idle" });
                }}
              >
                {createCareKinds
                  .filter(
                    (kind) =>
                      kind !== "measurement" || targetKind === "plant",
                  )
                  .map((kind) => (
                    <option value={kind} key={kind}>
                      {eventKindLabels[kind]}
                    </option>
                  ))}
                {!lookOnly && (
                  <optgroup label={t("eventJournal.statusChange")}>
                    {createStatusKinds.map((kind) => (
                      <option value={kind} key={kind}>
                        {eventKindLabels[kind]}
                      </option>
                    ))}
                  </optgroup>
                )}
                {editor !== "create" && legacyOnlyKinds.has(editor.kind) && (
                  <option value={editor.kind} key={editor.kind}>
                    {eventKindLabels[editor.kind]}
                  </option>
                )}
              </select>
              <FieldHelp id={`event-kind-help-${targetId}`}>
                {t("eventJournal.chooseObservationOrOtherFor")}
              </FieldHelp>
              {editor === "create" &&
                !lookOnly &&
                Boolean(onMove ?? harvestHref ?? onTransfer) && (
                  <p className="field-help event-workflow-links">
                    {t("eventJournal.dedicatedWorkflowsPrompt")}{" "}
                    {onMove && (
                      <button
                        type="button"
                        className="button--quiet"
                        onClick={() => {
                          onClose();
                          onMove();
                        }}
                      >
                        {t("eventJournal.workflowMove")}
                      </button>
                    )}
                    {harvestHref && (
                      <a
                        href={harvestHref}
                        onClick={() => {
                          onClose();
                        }}
                      >
                        {t("eventJournal.workflowRecordHarvest")}
                      </a>
                    )}
                    {onTransfer && (
                      <button
                        type="button"
                        className="button--quiet"
                        onClick={() => {
                          onClose();
                          onTransfer(null);
                        }}
                      >
                        {t("eventJournal.workflowTransfer")}
                      </button>
                    )}
                  </p>
                )}
            </div>
          )}
          {(phenologyEntry || stagedKind(form.kind)) && (
            <div className="field">
              <FieldLabel
                htmlFor={`event-stage-${targetId}`}
                required={phenologyEntry}
              >
                {t("eventJournal.phenologicalStage")}
              </FieldLabel>
              <select
                id={`event-stage-${targetId}`}
                aria-describedby={`event-stage-help-${targetId}`}
                aria-required={phenologyEntry}
                value={form.phenophase}
                disabled={pending}
                onChange={(event) => {
                  const phenophase = event.currentTarget.value as
                    | Phenophase
                    | "";
                  setForm((current) => ({
                    ...current,
                    phenophase,
                    kind: phenophase
                      ? kindOfPhase(phenophase)
                      : editor === "create"
                        ? "observation"
                        : current.kind,
                    phenologyApproximate: phenophase
                      ? current.phenologyApproximate
                      : false,
                  }));
                  setMutation({ status: "idle" });
                }}
              >
                <option value="">
                  {phenologyEntry
                    ? t("eventJournal.chooseAStage")
                    : t("eventJournal.noStageNoteOnly")}
                </option>
                {(Object.keys(phenophaseKinds) as StagedKind[])
                  .filter(
                    (kind) =>
                      phenologyEntry ||
                      editor === "create" ||
                      kind === form.kind,
                  )
                  .map((kind) => (
                    <optgroup
                      key={kind}
                      label={
                        kind === "observation"
                          ? t("eventJournal.leavesGrowthAndDormancy")
                          : eventKindLabels[kind]
                      }
                    >
                      {phenophaseKinds[kind].map((phase) => (
                        <option value={phase} key={phase}>
                          {phenophaseLabels[phase]}
                        </option>
                      ))}
                    </optgroup>
                  ))}
              </select>
              <FieldHelp id={`event-stage-help-${targetId}`}>
                {t("eventJournal.recordWhatYouSawFlorabase")}
              </FieldHelp>
            </div>
          )}
          <OccurrenceDateChoice
            id={`event-date-${targetId}`}
            value={form.occurredOn}
            disabled={pending}
            // A new entry preselects Today (decision D1); a stored entry keeps its own.
            initialChoice={
              editor === "create" ? newEntryDateChoice : "unknown"
            }
            unknownUnavailable={
              form.kind === "measurement"
                ? t("eventJournal.aHeightNeedsADate")
                : undefined
            }
            onChange={(value) => {
              setForm((current) => ({ ...current, occurredOn: value }));
              setMutation({ status: "idle" });
            }}
          />
          {stagedKind(form.kind) && form.phenophase && (
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={form.phenologyApproximate}
                // Only a recorded date can be approximate (ck_events_phenology).
                disabled={pending || !form.occurredOn}
                onChange={(event) => {
                  const phenologyApproximate = event.currentTarget.checked;
                  setForm((current) => ({
                    ...current,
                    phenologyApproximate,
                  }));
                }}
              />
              {t("eventJournal.approximateDateEstimatedOrRecalled")}
            </label>
          )}
          {form.kind === "movement" && (
            <ReferencePicker
              id={`event-destination-${targetId}`}
              label={t("eventJournal.destinationLocation")}
              required
              placeholder={t("eventJournal.chooseALocation")}
              disabled={pending}
              choices={locationsForScope(locations, "plants").map(
                (location) => ({
                  id: location.id,
                  label: location.display_path,
                  retired: Boolean(location.retired_at),
                }),
              )}
              value={form.destinationLocationId}
              onChange={(destinationLocationId) => {
                setForm((current) => ({
                  ...current,
                  destinationLocationId,
                }));
                setMutation({ status: "idle" });
              }}
            />
          )}
          {form.kind === "measurement" && (
            <fieldset className="field">
              <legend>{t("eventJournal.height")}</legend>
              <div className="sowing-fast-fields">
                <div className="field">
                  <FieldLabel required htmlFor={`event-height-${targetId}`}>
                    {t("eventJournal.value")}
                  </FieldLabel>
                  <input
                    id={`event-height-${targetId}`}
                    inputMode="decimal"
                    aria-required="true"
                    value={form.measurementValue}
                    disabled={pending}
                    onChange={(event) => {
                      const measurementValue = event.currentTarget.value;
                      setForm((current) => ({
                        ...current,
                        measurementValue,
                      }));
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`event-height-unit-${targetId}`}>
                    {t("eventJournal.unit")}
                  </label>
                  <select
                    id={`event-height-unit-${targetId}`}
                    value={form.measurementUnit}
                    disabled={pending}
                    onChange={(event) => {
                      const measurementUnit = event.currentTarget
                        .value as EventFormState["measurementUnit"];
                      setForm((current) => ({ ...current, measurementUnit }));
                    }}
                  >
                    <option value="mm">mm</option>
                    <option value="cm">cm</option>
                    <option value="m">m</option>
                  </select>
                </div>
              </div>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={form.measurementApproximate}
                  disabled={pending}
                  onChange={(event) => {
                    const measurementApproximate = event.currentTarget.checked;
                    setForm((current) => ({
                      ...current,
                      measurementApproximate,
                    }));
                  }}
                />
                {t("eventJournal.approximateEstimatedNotMeasured")}
              </label>
              <p className="field-help">
                {t("eventJournal.groundOrPottingMixSurface")}
              </p>
            </fieldset>
          )}
          {form.kind === "transfer" && (
            <div className="field">
              <label htmlFor={`event-recipient-${targetId}`}>
                {t("eventJournal.recipientPlain")}
              </label>
              <input
                id={`event-recipient-${targetId}`}
                value={form.recipient}
                disabled={pending}
                maxLength={255}
                onChange={(event) => {
                  const recipient = event.currentTarget.value;
                  setForm((current) => ({ ...current, recipient }));
                }}
              />
            </div>
          )}
          <div className="field">
            <label htmlFor={`event-notes-${targetId}`}>
              {t("eventJournal.notes")}
            </label>
            <textarea
              id={`event-notes-${targetId}`}
              maxLength={20000}
              value={form.notes}
              disabled={pending}
              onChange={(event) => {
                const notes = event.currentTarget.value;
                setForm((current) => ({ ...current, notes }));
              }}
            />
          </div>
          {editor === "create" && form.kind === "movement" && (
            <p className="notice event-effect">
              {t("eventJournal.creatingThisEntryAlsoChanges")}
            </p>
          )}
          {editor === "create" && lifecycleKinds.has(form.kind) && (
            <p className="notice event-effect">
              {t("eventJournal.creatingThisEntryAlsoChangesThe", {
                localeLowerCase:
                  eventKindLabels[form.kind].toLocaleLowerCase(),
              })}
            </p>
          )}
          {editor !== "create" && (
            <p className="notice event-effect">
              {t("eventJournal.editingChangesHistoryOnlyIt")}
            </p>
          )}
          {mutation.status === "error" && (
            <div className="notice notice--error" role="alert">
              {mutation.message}
            </div>
          )}
          <div className="actions">
            <button
              type="button"
              className="button--secondary"
              disabled={pending}
              onClick={() => {
                dismissEditor();
              }}
            >
              {t("eventJournal.cancel")}
            </button>
            <button type="submit" disabled={pending}>
              {pending
                ? t("eventJournal.saving")
                : editor === "create"
                  ? t("eventJournal.addEntry")
                  : t("eventJournal.saveChanges")}
            </button>
          </div>
        </form>
      </EventDialog>
      {confirmDiscard && (
        <TaskDialog
          title={t("eventJournal.discardUnsavedJournalChanges")}
          dismissOnBackdrop
          onClose={() => {
            setConfirmDiscard(false);
          }}
        >
          <h3>{t("eventJournal.discardUnsavedJournalChanges")}</h3>
          <p>{t("eventJournal.yourUnsavedEntryWillBe")}</p>
          <div className="actions">
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setConfirmDiscard(false);
              }}
            >
              {t("eventJournal.continueEditing")}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmDiscard(false);
                onClose();
              }}
            >
              {t("eventJournal.discardChanges")}
            </button>
          </div>
        </TaskDialog>
      )}
    </>
  );
}
