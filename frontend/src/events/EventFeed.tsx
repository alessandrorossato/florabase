import "./event-feed.css";
import { StatusBadge } from "../components/WorkspaceUI";
import { useRecordName } from "../components/recordPresentation";
import { EventTargetPhoto } from "./EventTargetPhoto";

import type { EventResponse } from "../collection/api";
import {
  eventLabels,
  eventSourceLabel,
  formatPartialDate,
  measurementText,
  phenophaseLabels,
} from "./eventData";
import { ActionIcon } from "../components/ActionIcon";
import { eventIcons } from "./eventIcons";
import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";
import { dateTimeFormat } from "../i18n/format";
const t = getT(eventsCatalog);

export function EventFeed({
  events,
  compact = false,
  showTargetPhoto = false,
  journal = false,
  grouped = false,
  identityContextId,
  expandNotes = false,
}: {
  events: EventResponse[];
  compact?: boolean;
  showTargetPhoto?: boolean;
  journal?: boolean;
  grouped?: boolean;
  identityContextId?: string;
  expandNotes?: boolean;
}) {
  const recordName = useRecordName();
  const Heading = grouped ? "h4" : "h3";

  const items = events.map((event) => {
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
                <ActionIcon name={eventIcons[event.kind]} />
                {eventSourceLabel(event) && (
                  <StatusBadge>{eventSourceLabel(event)}</StatusBadge>
                )}
                <Heading>{eventLabels[event.kind]}</Heading>
              </div>
              <div className="journal-subject">
                <span>
                  <a className="event-target" href={href}>
                    {name}
                  </a>
                  <span className="journal-record-type">{type}</span>
                </span>
              </div>
              {event.notes && (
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

  return (
    <ol
      className={`event-feed${compact ? " event-feed--compact" : ""}${journal ? " journal-feed" : ""}`}
    >
      {items}
    </ol>
  );
}
