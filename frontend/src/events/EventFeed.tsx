import "./event-feed.css";
import { StatusBadge } from "../components/WorkspaceUI";
import { useRecordName } from "../components/recordPresentation";
import { EventTargetPhoto } from "./EventTargetPhoto";
import { RecordVisual } from "../photos/RecordVisual";
import { precisionGroups } from "../timeline/almanac";

import type { JournalRootingObservation } from "./api";
import type { EventResponse } from "../collection/api";
import {
  eventLabels,
  eventSourceLabel,
  formatPartialDate,
  measurementText,
  phenophaseLabels,
  rootingStageLabels,
} from "./eventData";
import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";
import { dateTimeFormat } from "../i18n/format";
const t = getT(eventsCatalog);

type JournalObservation = JournalRootingObservation & {
  occurred_on: EventResponse["occurred_on"];
};

export function EventFeed({
  events,
  compact = false,
  showTargetPhoto = false,
  journal = false,
  identityContextId,
  expandNotes = false,
  periods = false,
  rootingObservations = [],
}: {
  events: EventResponse[];
  rootingObservations?: JournalRootingObservation[];
  compact?: boolean;
  showTargetPhoto?: boolean;
  journal?: boolean;
  identityContextId?: string;
  expandNotes?: boolean;
  /**
   * Field journal (M8 final): entries under headings of the precision they were recorded
   * with, never more precise; order is unchanged.
   */
  periods?: boolean;
}) {
  const recordName = useRecordName();

  const items = (list: (EventResponse | JournalObservation)[]) =>
    list.map((event) => {
      if ("propagation_attempt_id" in event)
        return (
          <li key={`rooting:${event.id}`}>
            <article>
              <time className="journal-date">
                {formatPartialDate(event.occurred_on)}
              </time>
              <div className="journal-content">
                <div className="activity-row-heading">
                  <StatusBadge>{t("eventFeed.rootingObservation")}</StatusBadge>
                  <h3>{rootingStageLabels[event.stage]}</h3>
                </div>
                {event.notes && <p className="preserve-lines">{event.notes}</p>}
                <p>
                  {event.rooted_count == null
                    ? t("eventFeed.rootedCountUnrecorded")
                    : t("eventFeed.rooted", {
                        count: String(event.rooted_count),
                      })}
                </p>
                <a href={`#/cuttings/attempts/${event.propagation_attempt_id}`}>
                  {event.attempt_label ?? t("eventFeed.rootingAttempt")}
                </a>
              </div>
            </article>
          </li>
        );
      const type =
        event.target.type === "plant"
          ? t("eventFeed.plant")
          : t("eventFeed.plantGroup");
      const name = recordName(
        event.target,
        event.target.type === "plant"
          ? t("eventFeed.unlabelledPlant")
          : t("eventFeed.unlabelledPlantGroup"),
      );
      const href = `#/${event.target.type === "plant" ? "plants" : "plant-groups"}/${event.target.id}?tab=events`;
      const related = (
        <>
          {event.target.botanical_identity.id !== identityContextId && (
            <p>
              {journal && t("eventFeed.botanicalIdentity")}
              <a
                className="event-identity"
                href={`#/identities/${event.target.botanical_identity.id}?tab=events`}
              >
                {event.target.botanical_identity.display_label}
              </a>
            </p>
          )}
          {event.destination_location && (
            <p>
              {t("eventFeed.movedTo")}{" "}
              <a href={`#/locations/${event.destination_location.id}`}>
                {event.destination_location.display_path}
              </a>
            </p>
          )}
          {event.measurement && <p>{measurementText(event.measurement)}</p>}
          {event.phenology && (
            <p>
              {t("eventFeed.stage", {
                value: phenophaseLabels[event.phenology.phase],
              })}
              {event.phenology.date_is_approximate
                ? t("eventFeed.approximateDate")
                : ""}
            </p>
          )}
          {event.recipient && (
            <p>{t("eventFeed.recipient", { recipient: event.recipient })}</p>
          )}
          {event.kind === "extraction" && event.resulting_plant && (
            <p>
              {t("eventFeed.n1IndividualExtracted")}{" "}
              <a href={`#/plants/${event.resulting_plant.id}`}>
                {recordName(
                  event.resulting_plant,
                  t("eventFeed.unlabelledPlant"),
                )}
              </a>
            </p>
          )}
          {event.kind === "reintegration" && event.resulting_plant && (
            <p>
              {t("eventFeed.plantReturnedToThisGroup")}{" "}
              <a href={`#/plants/${event.resulting_plant.id}`}>
                {recordName(
                  event.resulting_plant,
                  t("eventFeed.unlabelledPlant"),
                )}
              </a>
            </p>
          )}
          {event.kind === "extraction" &&
            event.operation_status === "reversed" && (
              <p className="record-state">
                {t("eventFeed.reversedByReintegration")}
              </p>
            )}
          {event.harvest_id && (
            <p>
              <a href={`#/harvests/${event.harvest_id}`}>
                {journal
                  ? t("eventFeed.harvest")
                  : t("eventFeed.structuredHarvest")}
                {journal
                  ? (event.harvest_title ?? "")
                  : event.harvest_title
                    ? ` · ${event.harvest_title}`
                    : ""}
              </a>
            </p>
          )}
        </>
      );
      if (journal)
        return (
          <li key={event.id}>
            <article>
              <time className="journal-date">
                {event.occurred_on
                  ? formatPartialDate(event.occurred_on)
                  : t("eventFeed.recordedUtc", {
                      format: dateTimeFormat({
                        dateStyle: "medium",
                        timeZone: "UTC",
                      }).format(new Date(event.created_at)),
                    })}
              </time>
              <div className="journal-content">
                <div className="activity-row-heading">
                  <StatusBadge>{eventSourceLabel(event)}</StatusBadge>
                  <h3>{eventLabels[event.kind]}</h3>
                </div>
                {periods && event.notes && (
                  <p className="journal-excerpt journal-note">
                    {event.notes.length > 240
                      ? `${event.notes.slice(0, 240).trimEnd()}…`
                      : event.notes}
                  </p>
                )}
                <div className="journal-subject">
                  {periods && journalPhoto(event, name)}
                  <span>
                    <a className="event-target" href={href}>
                      {name}
                    </a>
                    <span className="journal-record-type">{type}</span>
                  </span>
                </div>
                {!periods && event.notes && (
                  <p className="journal-excerpt">
                    {event.notes.length > 240
                      ? `${event.notes.slice(0, 240).trimEnd()}…`
                      : event.notes}
                  </p>
                )}
                {expandNotes && event.notes && event.notes.length > 240 && (
                  <details>
                    <summary>{t("eventFeed.readFullEventNotes")}</summary>
                    <p className="preserve-lines">{event.notes}</p>
                  </details>
                )}
                <div className="journal-related">{related}</div>
              </div>
            </article>
          </li>
        );
      return (
        <li key={event.id}>
          <article>
            {showTargetPhoto && (
              <EventTargetPhoto
                photo={
                  event.harvest_id
                    ? event.harvest_primary_photo
                    : event.target.primary_photo
                }
                fallbackPhoto={
                  event.harvest_id ? event.target.primary_photo : null
                }
                identity={event.target.botanical_identity}
                kind={
                  event.harvest_id
                    ? "harvest"
                    : event.target.type === "plant"
                      ? "plant"
                      : "group"
                }
                label={name}
              />
            )}
            <div className="event-feed-heading">
              <span className="event-kind">{eventLabels[event.kind]}</span>
              <time>{formatPartialDate(event.occurred_on)}</time>
            </div>
            <a className="event-target" href={href}>
              {name}
            </a>
            <span className="record-state">{type}</span>
            {related}
            {event.notes && <p className="preserve-lines">{event.notes}</p>}
          </article>
        </li>
      );
    });

  const className = `event-feed${compact ? " event-feed--compact" : ""}${journal ? " journal-feed" : ""}`;
  if (!periods) return <ol className={className}>{items(events)}</ol>;
  const entries = rootingObservations.length
    ? [
        ...events,
        ...rootingObservations.map((observation) => ({
          ...observation,
          occurred_on: observation.observed_on ?? null,
        })),
      ].sort((left, right) => {
        const dateKey = (date: EventResponse["occurred_on"]) =>
          date
            ? date.year * 10000 + (date.month ?? 0) * 100 + (date.day ?? 0)
            : 0;
        return (
          dateKey(right.occurred_on) - dateKey(left.occurred_on) ||
          right.created_at.localeCompare(left.created_at) ||
          right.id.localeCompare(left.id)
        );
      })
    : events;
  return (
    <div className={`${className} journal-feed--periods`}>
      {precisionGroups(entries).map((group, index) => (
        <section
          key={`${group.heading}:${String(index)}`}
          className="journal-period"
          aria-label={group.heading}
        >
          <p className="journal-period__heading" aria-hidden="true">
            {group.heading}
          </p>
          <ol>{items(group.entries)}</ol>
        </section>
      ))}
    </div>
  );
}

/**
 * The record's own primary photo (or the harvest's), labelled as such: it shows the
 * record, not the observation. Nothing is shown when the record has no photo.
 */
function journalPhoto(event: EventResponse, name: string) {
  const photo = event.harvest_id
    ? event.harvest_primary_photo
    : event.target.primary_photo;
  if (!photo) return null;
  const whose = event.harvest_id
    ? t("eventFeed.harvestPlain")
    : event.target.type === "plant"
      ? t("eventFeed.plant")
      : t("eventFeed.plantGroup");
  return (
    <figure className="journal-photo">
      <RecordVisual
        photo={photo}
        kind={
          event.harvest_id
            ? "harvest"
            : event.target.type === "plant"
              ? "plant"
              : "group"
        }
        label={name}
        compact
      />
      <figcaption>{t("eventFeed.primaryPhoto", { whose })}</figcaption>
    </figure>
  );
}
