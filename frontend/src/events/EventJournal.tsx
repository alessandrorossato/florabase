import { useCanWrite } from "../auth/useCanWrite";
import { ActionButton } from "../components/Action";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  ApiError,
  activeCsrfToken,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useLookOnly } from "../components/lookOnly";
import { StatusBadge } from "../components/WorkspaceUI";
import {
  eventSourceLabel,
  formatPartialDate,
  measurementText,
  phenophaseLabels,
} from "./eventData";
import "./activity.css";
import type { LocationResponse } from "../locations/api";
import type { DateChoice } from "./OccurrenceDateChoice";
import { PhotosSection } from "../photos/PhotosSection";
import { EventTargetPhoto } from "./EventTargetPhoto";
import { ActionIcon } from "../components/ActionIcon";
import { eventIcons } from "./eventIcons";
import { eventKindLabels } from "./eventKindLabels";
import { useActionSaver } from "../offline-actions/useActions";
import { WaitingJournalEntries } from "../offline-actions/WaitingJournalEntries";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import { HeightHistory } from "./HeightHistory";
import { PhenologyHistory } from "./PhenologyHistory";
import type { PartialDate } from "../seed-lots/api";
import {
  deleteEvent,
  type EventKind,
  type EventResponse,
  type EventTargetKind,
} from "./api";
import {
  clearEntryRequest,
  entryRequestKind,
  hasEntryRequest,
} from "./entryRequest";
import { EventDialog, EventEntryDialog } from "./EventEntryDialog";
import { eventDeleteErrorMessage } from "./eventErrors";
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

function partialDateLabel(value: PartialDate | null): string {
  if (!value) return t("eventJournal.dateUnknown");
  const year = String(value.year).padStart(4, "0");
  if (value.precision === "year") return year;
  const month = String(value.month).padStart(2, "0");
  if (value.precision === "month") return `${year}-${month}`;
  return `${year}-${month}-${String(value.day).padStart(2, "0")}`;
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
  const [timeline, setTimeline] = useState<TimelineState>({
    status: "loading",
  });
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<EventFilter>("all");
  // "?entry=new" (Record sheet, palette) or UX-10 one-click CTA opens this form once.
  const [editor, setEditor] = useState<EventResponse | "create" | null>(() =>
    canAdd && (hasEntryRequest() || openCreateRequest > 0) ? "create" : null,
  );
  const [createInitialKind, setCreateInitialKind] = useState<EventKind>(
    () => (hasEntryRequest() ? entryRequestKind() : null) ?? "observation",
  );
  const [editorSession, setEditorSession] = useState(0);
  const lastCreateRequest = useRef(openCreateRequest);
  useEffect(() => {
    clearEntryRequest();
  }, []);
  // "Record phenology" opens the same entry form, stage first, with the kind derived.
  const [phenologyEntry, setPhenologyEntry] = useState(false);
  const [deleting, setDeleting] = useState<EventResponse | null>(null);
  const [photoEvent, setPhotoEvent] = useState<EventResponse | null>(null);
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
      setCreateInitialKind("observation");
      setMutation({ status: "idle" });
      setNotice(null);
      setEditor("create");
      setEditorSession((value) => value + 1);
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

  async function refreshTimeline() {
    // A mutation changed the Journal: never reuse the earlier response.
    journal.invalidate(targetKind, targetId);
    const events = await journal.read(targetKind, targetId);
    setTimeline({ status: "ready", events });
  }

  function openCreate(phenology = false) {
    setPhenologyEntry(phenology);
    setCreateInitialKind("observation");
    setMutation({ status: "idle" });
    setNotice(null);
    setEditor("create");
    setEditorSession((value) => value + 1);
  }

  function openEdit(event: EventResponse) {
    setPhenologyEntry(false);
    setMutation({ status: "idle" });
    setNotice(null);
    setEditor(event);
    setEditorSession((value) => value + 1);
  }

  async function handleSaved({
    creating,
    waiting,
  }: {
    creating: boolean;
    waiting: boolean;
  }) {
    setEditor(null);
    if (waiting) {
      setNotice({ tone: "success", message: tOffline("queue.waiting") });
      return;
    }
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
      setMutation({
        status: "error",
        message: eventDeleteErrorMessage(error),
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
        <EventEntryDialog
          key={`${editor === "create" ? "create" : editor.id}:${String(editorSession)}`}
          editor={editor}
          targetKind={targetKind}
          targetId={targetId}
          targetLabel={targetLabel}
          locations={locations}
          newEntryDateChoice={newEntryDateChoice}
          initialKind={createInitialKind}
          phenologyEntry={phenologyEntry}
          onMove={onMove}
          onTransfer={onTransfer}
          harvestHref={harvestHref}
          onSaved={handleSaved}
          onClose={() => {
            setEditor(null);
          }}
        />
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
