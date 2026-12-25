import { useId, type ReactNode } from "react";

import type { components } from "../api/schema";
import { ActionIcon } from "../components/ActionIcon";
import { formatPartialDate } from "../events/eventData";
import { eventIcons } from "../events/eventIcons";
import { historyHash } from "../history/state";
import type { EventTargetKind } from "../events/api";
import type { TargetKind } from "../schedule/state";
import { NextUp, RecordTimeline } from "./RecordTimeline";
import "./record-timeline.css";
import { getT } from "../i18n";
import { timelineCatalog } from "../i18n/catalogs/timeline";
const t = getT(timelineCatalog);

type PartialDate = components["schemas"]["PartialDate"];

export type RecordAlmanacProps =
  | {
      kind: TargetKind;
      id: string;
      current?: boolean;
      journal?: { target: EventTargetKind; href: string; onOpen?: () => void };
      recordedElsewhere?: ReactNode;
      className?: string;
    }
  | {
      kind: "harvest";
      id: string;
      occurredOn: PartialDate | null;
      eventId?: string;
      sourceHref: string;
      sourceLabel?: string;
      sourceScheduleHref?: string;
      className?: string;
    };

/**
 * Shared Almanac block for every Collection record Overview: Planned (Schedule) + Recorded
 * (Journal or record-specific observations) + "Edits and collection operations are kept in History."
 */
export function RecordAlmanac(props: RecordAlmanacProps) {
  const titleId = useId();
  if (props.kind !== "harvest") {
    return (
      <RecordTimeline
        kind={props.kind}
        id={props.id}
        current={props.current}
        journal={props.journal}
        recordedElsewhere={props.recordedElsewhere}
        className={props.className}
      />
    );
  }
  const history = historyHash({
    q: "",
    category: [],
    subject_kind: ["harvest"],
    year: "",
  });
  return (
    <section
      className={`record-timeline ${props.className ?? ""}`.trim()}
      aria-labelledby={titleId}
    >
      <h3 id={titleId}>{t("recordAlmanac.almanac")}</h3>
      <NextUp
        scheduleHref={props.sourceScheduleHref ?? "#/schedule"}
        emptyText={t("recordAlmanac.plansAreKeptOnThe")}
        scheduleLabel={t("recordAlmanac.openInSchedule")}
      />
      <div className="record-timeline__lanes">
        <section
          className="record-timeline__lane record-timeline__lane--planned"
          aria-label={t("recordAlmanac.planned")}
        >
          <p className="record-timeline__lane-title" aria-hidden="true">
            {t("recordAlmanac.planned")}{" "}
            <span>{t("recordAlmanac.inScheduleNotYetDone")}</span>
          </p>
          <p className="record-timeline__note">
            {t("recordAlmanac.harvestsAreCompletedEventsSchedule")}
          </p>
          <p className="record-timeline__links">
            <a href={props.sourceScheduleHref ?? "#/schedule"}>
              {t("recordAlmanac.viewSourceInSchedule")}
            </a>
          </p>
        </section>

        <section
          className="record-timeline__lane record-timeline__lane--recorded"
          aria-label={t("recordAlmanac.recorded")}
        >
          <p className="record-timeline__lane-title" aria-hidden="true">
            {t("recordAlmanac.recorded")}{" "}
            <span>{t("recordAlmanac.inSourceJournal")}</span>
          </p>
          <ol className="record-timeline__list">
            <li className="record-timeline__item">
              <ActionIcon name={eventIcons.harvest} />
              {props.occurredOn ? (
                <time>{formatPartialDate(props.occurredOn)}</time>
              ) : (
                <span className="record-timeline__undated">
                  {t("recordAlmanac.dateNotRecorded")}
                </span>
              )}
              <div>
                <strong>{t("recordAlmanac.harvest")}</strong>
                <p>
                  {props.sourceLabel
                    ? t("recordAlmanac.recordedOn", {
                        sourceLabel: props.sourceLabel,
                      })
                    : t("recordAlmanac.ownedHarvestEvent")}
                </p>
              </div>
            </li>
          </ol>
          <p className="record-timeline__links">
            {props.eventId && (
              <a href={`${props.sourceHref}?tab=events&event=${props.eventId}`}>
                {t("recordAlmanac.viewOwnedHarvestEventIn")}
              </a>
            )}
            <a href="#/events">{t("recordAlmanac.journal")}</a>
          </p>
        </section>
      </div>
      <p className="record-timeline__footnote">
        {t.rich("recordAlmanac.editsAndCollectionOperationsAre", {
          a: (chunks) => <a href={history}>{chunks}</a>,
        })}
      </p>
    </section>
  );
}
