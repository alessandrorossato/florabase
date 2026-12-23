import { useState } from "react";
import { Icon } from "../components/Icon";
import { StatusBadge } from "../components/WorkspaceUI";
import { historyHref, type HistoryEntry } from "./api";
import { useProtectedImage } from "../photos/useProtectedImage";
import { entryIcon, entryText } from "./journalPresentation";
import { getT } from "../i18n";
import { historyCatalog } from "../i18n/catalogs/history";
const t = getT(historyCatalog);

const excerptLength = 280;

function EntryPhoto({ entry, url }: { entry: HistoryEntry; url: string }) {
  const [broken, setBroken] = useState(false);
  const [target, image] = useProtectedImage({
    rawUrl: url,
    onError: () => {
      setBroken(true);
    },
  });
  if (broken) return null;
  const label = entry.primary.label;
  return (
    <span
      ref={target}
      className={
        entry.photo_of === "entry"
          ? "journal-entry__photo"
          : "journal-entry__photo journal-entry__photo--record"
      }
    >
      {image.src && (
        <img
          src={image.src}
          alt={
            entry.photo_of === "entry"
              ? t("entry.ownPhoto", { label })
              : t("entry.recordPhoto", { label })
          }
          loading="lazy"
          decoding="async"
          referrerPolicy={image.referrerPolicy}
          onError={() => {
            setBroken(true);
          }}
        />
      )}
    </span>
  );
}

function Note({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > excerptLength;
  return (
    <>
      <p className="journal-entry__note">
        {long && !open ? `${text.slice(0, excerptLength).trimEnd()}…` : text}
      </p>
      {long && (
        <button
          type="button"
          className="button--quiet journal-entry__more"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? t("entry.showLess") : t("entry.showMore")}
        </button>
      )}
    </>
  );
}

export function JournalEntry({ entry }: { entry: HistoryEntry }) {
  const { main, isNote, kind, detail } = entryText(entry);
  const { primary, identity, photo } = entry;
  // A completed task is named in the main text, so its link says where it leads.
  const isSchedule = entry.source_kind === "scheduled_activity";
  // The record is often named after its plant: say the botanical name only when it adds one.
  const species =
    identity && identity.label !== primary.label && identity.id !== primary.id
      ? identity
      : null;
  // A move without a note already names its destination in the main text.
  const related = entry.related.filter(
    (ref) =>
      ref.id !== identity?.id &&
      !(ref.kind === "location" && entry.subtype === "movement" && !isNote),
  );
  return (
    <li>
      <article className="journal-entry" data-source={entry.source_kind}>
        <span className="journal-entry__icon">
          <Icon name={entryIcon(entry)} />
        </span>
        <div className="journal-entry__body">
          {isNote ? (
            <Note text={main} />
          ) : (
            <p className="journal-entry__fact">{main}</p>
          )}
          <ul className="journal-entry__meta">
            {kind && !isSchedule && <li>{kind}</li>}
            {detail && <li>{detail}</li>}
            <li>
              <a href={historyHref(primary, entry.source_kind)}>
                {isSchedule ? kind : primary.label}
              </a>
            </li>
            {species && (
              <li>
                <a
                  className="journal-entry__species"
                  href={historyHref(species)}
                >
                  {species.label}
                </a>
              </li>
            )}
            {related.map((ref) => (
              <li key={`${ref.kind}:${ref.id}`}>
                {!isSchedule && (
                  <>
                    {ref.kind === "location"
                      ? t("entry.destination")
                      : t("entry.related")}{" "}
                  </>
                )}
                <a href={historyHref(ref)}>{ref.label}</a>
              </li>
            ))}
            {entry.date_basis === "recorded" && (
              <li>{t("entry.shownByRecordingDay")}</li>
            )}
            {entry.status === "reversed" && (
              <li>
                <StatusBadge>{t("entry.reversed")}</StatusBadge>
              </li>
            )}
          </ul>
        </div>
        {photo?.thumbnail_url && (
          <EntryPhoto entry={entry} url={photo.thumbnail_url} />
        )}
      </article>
    </li>
  );
}
