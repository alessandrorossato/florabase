import { useCanWrite } from "../auth/useCanWrite";
import { ActionButton } from "../components/Action";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import { FieldLabel } from "../components/FieldLabel";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from "react";

import {
  ApiError,
  activeCsrfToken,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { extractApiConflictDetail } from "../components/deleteRefusal";
import { useLookOnly } from "../components/lookOnly";
import { TaskDialog } from "../components/TaskDialog";
import { StatusBadge } from "../components/WorkspaceUI";
import {
  eventSourceLabel,
  formatPartialDate,
  measurementText,
  phenophaseKinds,
  phenophaseLabels,
  type Phenophase,
} from "./eventData";
import "./activity.css";
import { FieldHelp } from "../components/ContextualHelp";
import { locationsForScope, type LocationResponse } from "../locations/api";
import { hasDateDraft, invalidDateControls } from "../seed-lots/dateControls";
import { localDay } from "../schedule/calendar";
import { OccurrenceDateChoice, type DateChoice } from "./OccurrenceDateChoice";
import { PhotosSection } from "../photos/PhotosSection";
import { EventTargetPhoto } from "./EventTargetPhoto";
import { ActionIcon } from "../components/ActionIcon";
import { eventIcons } from "./eventIcons";
import { eventKindLabels } from "./eventKindLabels";
import { newIdempotencyKey } from "../field-capture/api";
import { isJournalEntryKind } from "../offline-actions/api";
import { useActionSaver } from "../offline-actions/useActions";
import { WaitingJournalEntries } from "../offline-actions/WaitingJournalEntries";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import { HeightHistory } from "./HeightHistory";
import { PhenologyHistory } from "./PhenologyHistory";
import type { PartialDate } from "../seed-lots/api";
import {
  createEvent,
  deleteEvent,
  updateEvent,
  type EventKind,
  type EventResponse,
  type EventTargetKind,
} from "./api";
import { clearEntryRequest, hasEntryRequest } from "./entryRequest";
import { useJournalReader } from "./journalReader";
import { precisionGroups } from "../timeline/almanac";
import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";
const t = getT(eventsCatalog);
const tOffline = getT(offlineActionsCatalog);

type TimelineState =
  | { status: "loading" }
  | { status: "ready"; events: EventResponse[] }
  | { status: "error" };
type EventFilter = "all" | "care" | "observations" | "cultivation" | "status";
type MutationState =
  | { status: "idle" }
  | { status: "pending" }
  | { status: "error"; message: string };
interface JournalNotice {
  tone: "success" | "error";
  message: string;
}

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

const filterKinds: Record<Exclude<EventFilter, "all">, EventKind[]> = {
  care: ["watering", "feeding"],
  observations: ["observation", "flowering", "fruiting", "measurement"],
  cultivation: [
    "movement",
    "repotting",
    "pruning",
    "treatment",
    "harvest",
    "extraction",
    "reintegration",
  ],
  status: ["transfer", "death", "loss", "discarded"],
};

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

function blankForm(dateChoice: DateChoice = "today"): EventFormState {
  const [year, month, day] = localDay().split("-").map(Number);
  return {
    kind: "observation",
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

function partialDateLabel(value: PartialDate | null): string {
  if (!value) return t("eventJournal.dateUnknown");
  const year = String(value.year).padStart(4, "0");
  if (value.precision === "year") return year;
  const month = String(value.month).padStart(2, "0");
  if (value.precision === "month") return `${year}-${month}`;
  return `${year}-${month}-${String(value.day).padStart(2, "0")}`;
}

function EventDialog({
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

export function EventJournal({
  targetKind,
  targetId,
  targetLabel,
  locations,
  onTargetRefresh,
  newEntryDateChoice = "today",
  openCreateRequest = 0,
  onCreateRequestHandled,
  onMove,
  onTransfer,
  harvestHref,
}: {
  targetKind: EventTargetKind;
  targetId: string;
  targetLabel: string;
  locations: LocationResponse[];
  onTargetRefresh: () => Promise<void>;
  /** Date choice a new entry opens with; defaults to "today" (decision D1). */
  newEntryDateChoice?: DateChoice;
  /** UX-10: one-shot request that opens the Add entry dialog in one click. */
  openCreateRequest?: number;
  /** Called once openCreateRequest has been consumed so remounts stay closed. */
  onCreateRequestHandled?: () => void;
  /** UX-12: dedicated workflow handlers shown inside the Create dialog. */
  onMove?: () => void;
  onTransfer?: (trigger: HTMLButtonElement | null) => void;
  harvestHref?: string;
}) {
  const auth = useAuth();
  const lookOnly = useLookOnly();
  const canWrite = useCanWrite() && !lookOnly;
  const saveAction = useActionSaver();
  // Without a connection new entries are still taken; everything else waits for the server.
  const canAdd = canWrite || (lookOnly && saveAction !== null);
  const { capability, sessionExpired } = auth;
  const journal = useJournalReader();
  const entryForm = useRef<HTMLFormElement>(null);
  const [timeline, setTimeline] = useState<TimelineState>({
    status: "loading",
  });
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<EventFilter>("all");
  // "?entry=new" (Record sheet, palette) or UX-10 one-click CTA opens this form once.
  const [editor, setEditor] = useState<EventResponse | "create" | null>(() =>
    canAdd && (hasEntryRequest() || openCreateRequest > 0) ? "create" : null,
  );
  const lastCreateRequest = useRef(openCreateRequest);
  useEffect(() => {
    clearEntryRequest();
  }, []);
  // "Record phenology" opens the same entry form, stage first, with the kind derived.
  const [phenologyEntry, setPhenologyEntry] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [deleting, setDeleting] = useState<EventResponse | null>(null);
  const [photoEvent, setPhotoEvent] = useState<EventResponse | null>(null);
  const [form, setForm] = useState<EventFormState>(() =>
    blankForm(newEntryDateChoice),
  );
  const [initialForm, setInitialForm] = useState<EventFormState>(form);
  const [mutation, setMutation] = useState<MutationState>({ status: "idle" });
  const [notice, setNotice] = useState<JournalNotice | null>(null);
  useEffect(() => {
    if (openCreateRequest <= 0) {
      lastCreateRequest.current = 0;
      return;
    }
    if (openCreateRequest > lastCreateRequest.current) {
      lastCreateRequest.current = openCreateRequest;
      setPhenologyEntry(false);
      const next = blankForm(newEntryDateChoice);
      setForm(next);
      setInitialForm(next);
      setMutation({ status: "idle" });
      setNotice(null);
      setEditor("create");
    }
    onCreateRequestHandled?.();
  }, [openCreateRequest, newEntryDateChoice, onCreateRequestHandled]);

  useEffect(() => {
    const controller = new AbortController();
    // Inside a record view the Overview Almanac may already hold this response.
    void journal
      .read(targetKind, targetId)
      .then((events) => {
        if (!controller.signal.aborted)
          setTimeline({ status: "ready", events });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setTimeline({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [attempt, sessionExpired, targetId, targetKind, journal]);

  const visible = useMemo(() => {
    if (timeline.status !== "ready") return [];
    if (filter === "all") return timeline.events;
    return timeline.events.filter((event) =>
      filterKinds[filter].includes(event.kind),
    );
  }, [filter, timeline]);

  // Consecutive entries sharing a recorded period start a group (see timeline/almanac.ts).
  const periodStarts = new Map(
    precisionGroups(visible).map((group) => [
      group.entries[0].id,
      group.heading,
    ]),
  );

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);
  const pending = mutation.status === "pending";

  function dismissEditor() {
    if (pending || !editor) return;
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
      setEditor(null);
    else setConfirmDiscard(true);
  }

  async function refreshTimeline() {
    // A mutation changed the Journal: never reuse the earlier response.
    journal.invalidate(targetKind, targetId);
    const events = await journal.read(targetKind, targetId);
    setTimeline({ status: "ready", events });
  }

  function openCreate(phenology = false) {
    setPhenologyEntry(phenology);
    const next = blankForm(newEntryDateChoice);
    setForm(next);
    setInitialForm(next);
    setMutation({ status: "idle" });
    setNotice(null);
    setEditor("create");
  }

  function openEdit(event: EventResponse) {
    setPhenologyEntry(false);
    const next = formFrom(event);
    setForm(next);
    setInitialForm(next);
    setMutation({ status: "idle" });
    setNotice(null);
    setEditor(event);
  }

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const save =
      editor === "create" && isJournalEntryKind(form.kind) ? saveAction : null;
    if (!editor || pending || (!csrfToken && !save)) return;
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
          setEditor(null);
          setMutation({ status: "idle" });
          setNotice({ tone: "success", message: tOffline("queue.waiting") });
          return;
        }
      } else if (creating)
        await createEvent(targetKind, targetId, payload, csrfToken, capability);
      else await updateEvent(editor.id, payload, csrfToken, capability);
      setEditor(null);
      setMutation({ status: "idle" });
      let historyRefreshFailed = false;
      try {
        await refreshTimeline();
      } catch {
        historyRefreshFailed = true;
        setTimeline({ status: "error" });
      }
      let targetRefreshFailed = false;
      try {
        await onTargetRefresh();
      } catch {
        targetRefreshFailed = true;
      }
      setNotice(
        historyRefreshFailed || targetRefreshFailed
          ? {
              tone: "error",
              message: historyRefreshFailed
                ? creating
                  ? t("eventJournal.theEntryWasAddedBut")
                  : t("eventJournal.theEntryChangesWereSaved")
                : t("eventJournal.theEntryWasAddedAnd"),
            }
          : {
              tone: "success",
              message: creating
                ? t("eventJournal.journalEntryWasRecorded")
                : t("eventJournal.journalEntryChangesWereSaved"),
            },
      );
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        setMutation({ status: "idle" });
        sessionExpired();
        return;
      }
      setMutation({
        status: "error",
        message:
          error instanceof ApiError && error.status === 422
            ? t("eventJournal.checkTheEntryDetailsAnd")
            : lookOnly
              ? tOffline("queue.saveFailed")
              : t("eventJournal.florabaseCouldNotSaveOr"),
      });
    }
  }

  async function confirmDelete() {
    if (!deleting || pending || !csrfToken) return;
    setMutation({ status: "pending" });
    try {
      await deleteEvent(deleting.id, csrfToken, capability);
      setDeleting(null);
      setMutation({ status: "idle" });
      let historyRefreshFailed = false;
      try {
        await refreshTimeline();
      } catch {
        historyRefreshFailed = true;
        setTimeline({ status: "error" });
      }
      let targetRefreshFailed = false;
      try {
        await onTargetRefresh();
      } catch {
        targetRefreshFailed = true;
      }
      setNotice(
        historyRefreshFailed || targetRefreshFailed
          ? {
              tone: "error",
              message: historyRefreshFailed
                ? t("eventJournal.theEntryWasDeletedBut")
                : t("eventJournal.theEntryWasDeletedAnd"),
            }
          : {
              tone: "success",
              message: t("eventJournal.journalEntryWasDeleted"),
            },
      );
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error) || isDemoReadOnlyError(error)) {
        setMutation({ status: "idle" });
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        setMutation({ status: "idle" });
        sessionExpired();
        return;
      }
      const conflict = extractApiConflictDetail(error);
      let message = t("eventJournal.florabaseCouldNotDeleteThis");
      if (conflict) {
        if (conflict.code === "harvest_event_owned")
          message = t("eventJournal.thisEntryCannotBeDeletedHarvest");
        else if (conflict.code === "operation_event_requires_undo")
          message = t("eventJournal.thisEntryCannotBeDeletedOperation");
        else if (conflict.code === "event_retained_by_schedule")
          message = t("eventJournal.thisEntryCannotBeDeletedSchedule");
        else if (conflict.code === "event_has_photos")
          message =
            conflict.message ??
            t("eventJournal.thisEntryCannotBeDeletedPhotos");
        else
          message =
            conflict.message ?? t("eventJournal.thisEntryCannotBeDeleted");
      }
      setMutation({
        status: "error",
        message,
      });
    }
  }

  return (
    <section className="event-journal" aria-labelledby={`events-${targetId}`}>
      <div className="event-heading">
        <div>
          <p className="eyebrow">{t("eventJournal.journal")}</p>
          <h4 id={`events-${targetId}`}>{t("eventJournal.journalEntries")}</h4>
        </div>
        {canAdd && (
          <button
            className="button--primary"
            type="button"
            onClick={() => {
              openCreate();
            }}
          >
            {t("eventJournal.addEntry")}
          </button>
        )}
      </div>
      <p className="field-help">
        {t.rich("eventJournal.recordObservationsNotesAndActions", {
          targetLabel,
          a: (chunks) => <a href="#/history">{chunks}</a>,
          a2: (chunks) => <a href="#/schedule">{chunks}</a>,
        })}
      </p>
      {notice && (
        <div
          className={`notice notice--${notice.tone}`}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.message}
        </div>
      )}
      <WaitingJournalEntries
        kind={targetKind === "plant" ? "plant" : "plant_group"}
        id={targetId}
        shownIds={
          new Set(
            timeline.status === "ready"
              ? timeline.events.map((event) => event.id)
              : [],
          )
        }
      />
      {timeline.status === "loading" ? (
        <p role="status">{t("eventJournal.loadingJournalEntries")}</p>
      ) : timeline.status === "error" ? (
        <div className="notice notice--error" role="alert">
          <p>{t("eventJournal.florabaseCouldNotLoadThese")}</p>
          <button
            type="button"
            onClick={() => {
              setTimeline({ status: "loading" });
              journal.invalidate(targetKind, targetId);
              setAttempt((value) => value + 1);
            }}
          >
            {t("eventJournal.retryJournal")}
          </button>
        </div>
      ) : timeline.events.length === 0 ? (
        <div className="event-empty">
          <h5>{t("eventJournal.noJournalEntriesYet")}</h5>
          <p>{t("eventJournal.entriesRecordObservationsCultivationWork")}</p>
          {canAdd && (
            <button
              className="button--primary"
              type="button"
              onClick={() => {
                openCreate();
              }}
            >
              {t("eventJournal.addTheFirstEntry")}
            </button>
          )}
          {canAdd && (
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                openCreate(true);
              }}
            >
              {t("eventJournal.recordPhenology")}
            </button>
          )}
        </div>
      ) : (
        <>
          <fieldset className="lifecycle-filter event-filters">
            <legend>{t("eventJournal.filterJournalEntries")}</legend>
            {(
              ["all", "care", "observations", "cultivation", "status"] as const
            ).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={filter === item}
                onClick={() => {
                  setFilter(item);
                }}
              >
                {item === "all"
                  ? t("eventJournal.all")
                  : item === "care"
                    ? t("eventJournal.care")
                    : item === "observations"
                      ? t("eventJournal.observations")
                      : item === "cultivation"
                        ? t("eventJournal.cultivation")
                        : t("eventJournal.status")}
              </button>
            ))}
          </fieldset>
          <HeightHistory events={visible} />
          {(filter === "all" || filter === "observations") && (
            <PhenologyHistory
              targetId={targetId}
              events={timeline.events}
              onRecord={() => {
                openCreate(true);
              }}
              onShow={(entry) => {
                const card = document.getElementById(
                  `journal-entry-${entry.id}`,
                );
                card?.scrollIntoView({ block: "center" });
                card?.focus();
              }}
            />
          )}
          {visible.length === 0 ? (
            <p>{t("eventJournal.noJournalEntriesMatchThis")}</p>
          ) : (
            <ol
              className="event-timeline"
              aria-label={t("eventJournal.journalEntries")}
            >
              {visible.map((item) => (
                <li
                  className={`event-item${periodStarts.has(item.id) ? " event-item--period" : ""}`}
                  key={item.id}
                >
                  {periodStarts.has(item.id) && (
                    // The recorded period opens here; it says which part of the date was
                    // not recorded (Ledger Folio). Read with the entry, not a separate item.
                    <p className="event-period">{periodStarts.get(item.id)}</p>
                  )}
                  <article
                    className="event-card"
                    id={`journal-entry-${item.id}`}
                    tabIndex={-1}
                  >
                    <div className="event-marker">
                      <ActionIcon name={eventIcons[item.kind]} />
                    </div>
                    <EventTargetPhoto
                      photo={
                        item.harvest_id
                          ? item.harvest_primary_photo
                          : item.target.primary_photo
                      }
                      fallbackPhoto={
                        item.harvest_id ? item.target.primary_photo : null
                      }
                      identity={item.target.botanical_identity}
                      kind={
                        item.harvest_id
                          ? "harvest"
                          : item.target.type === "plant"
                            ? "plant"
                            : "group"
                      }
                      label={targetLabel}
                    />
                    <div className="event-card-heading">
                      <div>
                        <h5>{eventKindLabels[item.kind]}</h5>
                        <time>{partialDateLabel(item.occurred_on)}</time>
                        {eventSourceLabel(item) && (
                          <StatusBadge>{eventSourceLabel(item)}</StatusBadge>
                        )}
                      </div>
                      <div
                        className="event-actions"
                        aria-label={t("eventJournal.actions", {
                          value: eventKindLabels[item.kind],
                        })}
                      >
                        <button
                          type="button"
                          className="button--secondary"
                          onClick={() => {
                            setPhotoEvent(item);
                          }}
                        >
                          {t("eventJournal.photos")}
                        </button>
                        {canWrite &&
                          !item.harvest_id &&
                          !["extraction", "reintegration"].includes(
                            item.kind,
                          ) && (
                            <ActionButton
                              icon="edit"
                              type="button"
                              className="button--secondary"
                              onClick={() => {
                                openEdit(item);
                              }}
                            >
                              {t("eventJournal.edit")}
                            </ActionButton>
                          )}
                        {item.harvest_id ? (
                          <a
                            className="button-link button--secondary"
                            href={`#/harvests/${item.harvest_id}`}
                          >
                            {t("eventJournal.openStructuredHarvest")}
                          </a>
                        ) : item.operation_kind ? (
                          canWrite &&
                          item.kind === "extraction" &&
                          item.operation_status === "applied" &&
                          item.resulting_plant ? (
                            <a
                              className="button--secondary"
                              href={`#/plants/${item.resulting_plant.id}`}
                            >
                              {t("eventJournal.reintegratePlant")}
                            </a>
                          ) : (
                            <span className="record-state">
                              {item.kind === "extraction" &&
                              item.operation_status === "reversed"
                                ? t("eventJournal.reversedByReintegration")
                                : t("eventJournal.authoritativeOperation")}
                            </span>
                          )
                        ) : !canWrite ? null : (
                          <button
                            type="button"
                            className="button--secondary"
                            onClick={() => {
                              setMutation({ status: "idle" });
                              setNotice(null);
                              setDeleting(item);
                            }}
                          >
                            {t("eventJournal.delete")}
                          </button>
                        )}
                      </div>
                    </div>
                    {item.harvest_id && <p>{item.harvest_title}</p>}
                    {item.destination_location && (
                      <p className="event-destination">
                        <strong>{t("eventJournal.destination")}</strong>{" "}
                        {item.destination_location.display_path}
                      </p>
                    )}
                    {item.measurement && (
                      <p className="event-destination">
                        <strong>{measurementText(item.measurement)}</strong>
                      </p>
                    )}
                    {item.phenology && (
                      <p className="event-destination">
                        <strong>
                          {t("eventJournal.stage", {
                            value: phenophaseLabels[item.phenology.phase],
                          })}
                        </strong>
                        {item.phenology.date_is_approximate &&
                          t("eventJournal.approximateDate")}
                      </p>
                    )}
                    {item.measurement_corrections.length > 0 && (
                      // Earlier values stay traceable; chart and table use only the current one.
                      <details className="event-corrections">
                        <summary>
                          {t("eventJournal.corrected", {
                            length: item.measurement_corrections.length,
                          })}
                        </summary>
                        <ol>
                          {item.measurement_corrections.map(
                            (correction, index) => (
                              <li
                                key={`${correction.replaced_at}-${String(index)}`}
                              >
                                {index === 0
                                  ? t("eventJournal.originally")
                                  : t("eventJournal.then")}{" "}
                                {t.rich("eventJournal.onReplaced", {
                                  measurementText: measurementText(
                                    correction.measurement,
                                  ),
                                  partialDate: formatPartialDate(
                                    correction.occurred_on,
                                  ),
                                  slice: correction.replaced_at.slice(0, 10),
                                  time: (chunks) => (
                                    <time dateTime={correction.replaced_at}>
                                      {chunks}
                                    </time>
                                  ),
                                })}
                              </li>
                            ),
                          )}
                        </ol>
                      </details>
                    )}
                    {item.recipient && (
                      <p className="event-destination">
                        <strong>{t("eventJournal.recipient")}</strong>{" "}
                        {item.recipient}
                      </p>
                    )}
                    {item.kind === "extraction" && item.resulting_plant && (
                      <p className="event-destination">
                        <strong>
                          {t("eventJournal.n1IndividualExtracted")}
                        </strong>
                        {" → "}
                        <a href={`#/plants/${item.resulting_plant.id}`}>
                          {item.resulting_plant.label ??
                            item.resulting_plant.botanical_identity
                              .display_label}
                        </a>
                      </p>
                    )}
                    {item.kind === "reintegration" && item.resulting_plant && (
                      <p className="event-destination">
                        <strong>
                          {t("eventJournal.plantReturnedToThisGroup")}
                        </strong>
                        {" → "}
                        <a href={`#/plants/${item.resulting_plant.id}`}>
                          {item.resulting_plant.label ??
                            item.resulting_plant.botanical_identity
                              .display_label}
                        </a>
                      </p>
                    )}
                    {item.notes && <p className="event-notes">{item.notes}</p>}
                  </article>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      {photoEvent && (
        <EventDialog
          title={t("eventJournal.valuePhotos", {
            value: eventKindLabels[photoEvent.kind],
          })}
          onClose={() => {
            setPhotoEvent(null);
          }}
        >
          <PhotosSection
            target="event"
            targetId={photoEvent.id}
            targetLabel={t("eventJournal.for", {
              value: eventKindLabels[photoEvent.kind],
              targetLabel,
            })}
          />
          <div className="actions">
            <ActionButton
              icon="close"
              className="button--secondary"
              type="button"
              onClick={() => {
                setPhotoEvent(null);
              }}
            >
              {t("eventJournal.close")}
            </ActionButton>
          </div>
        </EventDialog>
      )}
      {editor && (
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
                        kind === "movement"
                          ? current.destinationLocationId
                          : "",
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
                            setEditor(null);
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
                            setEditor(null);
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
                            setEditor(null);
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
                      Phenophase | "";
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
                      const measurementApproximate =
                        event.currentTarget.checked;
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
      )}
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
                setEditor(null);
              }}
            >
              {t("eventJournal.discardChanges")}
            </button>
          </div>
        </TaskDialog>
      )}
      {deleting && (
        <ConfirmDialog
          title={t("eventJournal.deleteEntry", {
            value: eventKindLabels[deleting.kind],
          })}
          description={t("eventJournal.deletingThisEntryRemovesIt")}
          confirmLabel={t("eventJournal.deleteEntryPlain")}
          pendingLabel={t("eventJournal.deleting")}
          cancelLabel={t("eventJournal.cancel")}
          pending={pending}
          error={mutation.status === "error" ? mutation.message : null}
          onConfirm={() => {
            void confirmDelete();
          }}
          onClose={() => {
            setDeleting(null);
          }}
        />
      )}
    </section>
  );
}
