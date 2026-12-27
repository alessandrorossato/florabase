import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { OverflowMenu } from "../components/ReferenceUI";
import { StatusBadge } from "../components/WorkspaceUI";
import { eventIcons } from "../events/eventIcons";
import { historyHref, type HistoryEntry } from "./api";
import { useProtectedImage } from "../photos/useProtectedImage";
import {
  canDeleteHistoryEntry,
  canEditHistoryEntry,
  careGroupHeading,
  entryIcon,
  entryText,
  scheduleFollowUpHref,
  type CareGroupRow,
} from "./journalPresentation";
import { subjectLabels, type SubjectKind } from "./state";
import { getT } from "../i18n";
import { historyCatalog } from "../i18n/catalogs/history";
const t = getT(historyCatalog);

const excerptLength = 280;
const maxCollapsedNames = 6;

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

function openRecordLabel(entry: HistoryEntry): string {
  const kind = entry.primary.kind;
  if (Object.hasOwn(subjectLabels, kind)) {
    return t("entry.openRecord", {
      kind: subjectLabels[kind as SubjectKind].toLocaleLowerCase(),
    });
  }
  return t("entry.openFallback");
}

export interface JournalEntryActions {
  canWrite: boolean;
  onEdit: (entry: HistoryEntry, trigger: HTMLButtonElement | null) => void;
  onDelete: (entry: HistoryEntry, trigger: HTMLButtonElement | null) => void;
  registerTrigger?: (key: string, button: HTMLButtonElement | null) => void;
}

export function JournalEntry({
  entry,
  actions,
}: {
  entry: HistoryEntry;
  actions?: JournalEntryActions;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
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

  const canWrite = actions?.canWrite ?? false;
  const canEdit = canWrite && canEditHistoryEntry(entry);
  const canDelete = canWrite && canDeleteHistoryEntry(entry);
  const followUpHref = canWrite ? scheduleFollowUpHref(entry) : null;
  const openHref = historyHref(primary, entry.source_kind);
  const menuLabel = t("entry.moreActions", { label: primary.label });

  const registerTrigger = actions?.registerTrigger;
  useEffect(() => {
    if (!registerTrigger) return;
    registerTrigger(entry.key, triggerRef.current);
    return () => {
      registerTrigger(entry.key, null);
    };
  }, [registerTrigger, entry.key]);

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
              <a href={openHref}>{isSchedule ? kind : primary.label}</a>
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
        {actions && (
          <div className="journal-entry__menu">
            <OverflowMenu
              label={menuLabel}
              ariaLabel={menuLabel}
              triggerRef={triggerRef}
              triggerContent={<Icon name="more" />}
            >
              <div className="record-actions__menu-list" role="menu">
                {canEdit && (
                  <button
                    type="button"
                    role="menuitem"
                    className="record-actions__item"
                    onClick={() => {
                      actions.onEdit(entry, triggerRef.current);
                    }}
                  >
                    {t("entry.edit")}
                  </button>
                )}
                {followUpHref && (
                  <a
                    role="menuitem"
                    className="record-actions__item"
                    href={followUpHref}
                  >
                    {t("entry.planFollowUp")}
                  </a>
                )}
                <a
                  role="menuitem"
                  className="record-actions__item"
                  href={openHref}
                >
                  {openRecordLabel(entry)}
                </a>
                {canDelete && (
                  <>
                    <hr className="record-actions__divider" />
                    <button
                      type="button"
                      role="menuitem"
                      className="record-actions__item record-actions__item--danger"
                      onClick={() => {
                        actions.onDelete(entry, triggerRef.current);
                      }}
                    >
                      {t("entry.delete")}
                    </button>
                  </>
                )}
              </div>
            </OverflowMenu>
          </div>
        )}
      </article>
    </li>
  );
}

export function JournalCareGroup({
  group,
  actions,
  onUndoBatch,
}: {
  group: CareGroupRow;
  actions: JournalEntryActions;
  onUndoBatch: (
    batchId: string,
    group: CareGroupRow,
    trigger: HTMLButtonElement | null,
  ) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const heading = careGroupHeading(group.kind, group.entries);
  const hasOverflow = group.entries.length > maxCollapsedNames;
  const visibleEntries = hasOverflow
    ? group.entries.slice(0, maxCollapsedNames)
    : group.entries;
  const batchId = group.batchId;
  const canUndo = actions.canWrite && Boolean(batchId);
  const menuLabel = t("entry.moreActions", { label: heading });

  return (
    <li className="journal-group-item">
      <article className="journal-entry journal-group" data-source="care-group">
        <span className="journal-entry__icon">
          <Icon name={eventIcons[group.kind]} />
        </span>
        <div className="journal-entry__body">
          {group.notes ? (
            <>
              <Note text={group.notes} />
              <p className="journal-group__summary">{heading}</p>
            </>
          ) : (
            <p className="journal-entry__fact">{heading}</p>
          )}
          {!expanded && (
            <ul className="journal-group__names">
              {visibleEntries.map((item) => (
                <li key={item.key}>
                  <a href={historyHref(item.primary, item.source_kind)}>
                    {item.primary.label}
                  </a>
                </li>
              ))}
              {hasOverflow && (
                <li>
                  <button
                    type="button"
                    className="button--quiet journal-group__toggle"
                    aria-expanded={expanded}
                    onClick={() => {
                      setExpanded(true);
                    }}
                  >
                    {t("group.showAll")}
                  </button>
                </li>
              )}
            </ul>
          )}
          <ul className="journal-entry__meta">
            {group.dateBasis === "recorded" && (
              <li>{t("entry.shownByRecordingDay")}</li>
            )}
            <li>
              <button
                type="button"
                className="button--quiet journal-group__toggle"
                aria-expanded={expanded}
                onClick={() => {
                  setExpanded((value) => !value);
                }}
              >
                {expanded ? t("group.hideEntries") : t("group.showEntries")}
              </button>
            </li>
          </ul>
        </div>
        <div className="journal-entry__menu">
          <OverflowMenu
            label={menuLabel}
            ariaLabel={menuLabel}
            triggerRef={triggerRef}
            triggerContent={<Icon name="more" />}
          >
            <div className="record-actions__menu-list" role="menu">
              <button
                type="button"
                role="menuitem"
                className="record-actions__item"
                onClick={() => {
                  setExpanded((value) => !value);
                }}
              >
                {expanded ? t("group.hideEntries") : t("group.showEntries")}
              </button>
              {canUndo && batchId && (
                <>
                  <hr className="record-actions__divider" />
                  <button
                    type="button"
                    role="menuitem"
                    className="record-actions__item record-actions__item--danger"
                    onClick={() => {
                      onUndoBatch(batchId, group, triggerRef.current);
                    }}
                  >
                    {t("group.undoBulkCare")}
                  </button>
                </>
              )}
            </div>
          </OverflowMenu>
        </div>
      </article>
      {expanded && (
        <ol className="journal-group__entries">
          {group.entries.map((item) => (
            <JournalEntry key={item.key} entry={item} actions={actions} />
          ))}
        </ol>
      )}
    </li>
  );
}
