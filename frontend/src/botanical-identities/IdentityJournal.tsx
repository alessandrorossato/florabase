import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { EventResponse } from "../collection/api";
import { isPlainLinkClick } from "../components/recordNavigation";
import { isLeavingPage } from "../shell/shownPage";
import {
  currentHashParams,
  forgetJournalReturn,
  isJournalRoute,
  journalReturnTop,
} from "./journalNavigation";
import { useRecordName } from "../components/recordPresentation";
import { EventFeed } from "../events/EventFeed";
import {
  eventLabels,
  measurementText,
  phenophaseLabels,
} from "../events/eventData";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import { dateTimeFormat } from "../i18n/format";
import "./identity-journal.css";

const t = getT(botanicalIdentitiesCatalog);

const IDENTITY_JOURNAL_PAGE_SIZE = 25;

export type SubjectTypeFilter = "all" | "plant" | "plant_group";
export type JournalSortOrder = "newest" | "oldest";

export interface IdentityJournalFilters {
  q: string;
  from: string;
  to: string;
  kind: string;
  subjectType: SubjectTypeFilter;
  subject: string;
  order: JournalSortOrder;
  page: number;
}

const DEFAULT_FILTERS: IdentityJournalFilters = {
  q: "",
  from: "",
  to: "",
  kind: "",
  subjectType: "all",
  subject: "",
  order: "newest",
  page: 1,
};

function readFiltersFromHash(events: EventResponse[]): IdentityJournalFilters {
  const { params } = currentHashParams();
  const subjectTypeRaw = params.get("journal_subject_type");
  const subjectType: SubjectTypeFilter =
    subjectTypeRaw === "plant" || subjectTypeRaw === "plant_group"
      ? subjectTypeRaw
      : "all";
  const order: JournalSortOrder =
    params.get("journal_order") === "oldest" ? "oldest" : "newest";
  const rawPage = Number(params.get("journal_page") ?? "1");
  const kind = params.get("journal_kind") ?? "";
  const subject = params.get("journal_subject") ?? "";
  const from = params.get("journal_from") ?? "";
  const to = params.get("journal_to") ?? "";
  const validDate = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  return {
    q: params.get("journal_q") ?? "",
    from: validDate(from) ? from : "",
    to: validDate(to) ? to : "",
    kind: events.some((event) => event.kind === kind) ? kind : "",
    subjectType,
    subject: events.some(
      ({ target }) =>
        (subjectType === "all" || subjectType === target.type) &&
        subject === `${target.type}:${target.id}`,
    )
      ? subject
      : "",
    order,
    page,
  };
}

function writeFiltersToHash(filters: IdentityJournalFilters): void {
  const { base, params } = currentHashParams();
  const setOrDelete = (key: string, value: string) => {
    if (value) params.set(key, value);
    else params.delete(key);
  };
  setOrDelete("journal_q", filters.q.trim());
  setOrDelete("journal_from", filters.from);
  setOrDelete("journal_to", filters.to);
  setOrDelete("journal_kind", filters.kind);
  setOrDelete(
    "journal_subject_type",
    filters.subjectType === "all" ? "" : filters.subjectType,
  );
  setOrDelete("journal_subject", filters.subject);
  setOrDelete("journal_order", filters.order === "newest" ? "" : filters.order);
  setOrDelete("journal_page", filters.page > 1 ? String(filters.page) : "");
  const query = params.toString();
  const next = `${base}${query ? `?${query}` : ""}`;
  if (next !== window.location.hash) {
    window.history.replaceState(window.history.state, "", next);
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function pad4(value: number): string {
  return String(value).padStart(4, "0");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function partialDateBounds(
  date: EventResponse["occurred_on"],
): { start: string; end: string } | null {
  if (!date) return null;
  if (date.precision === "day" && date.month && date.day) {
    const iso = `${pad4(date.year)}-${pad2(date.month)}-${pad2(date.day)}`;
    return { start: iso, end: iso };
  }
  if (date.precision === "month" && date.month) {
    const lastDay = daysInMonth(date.year, date.month);
    return {
      start: `${pad4(date.year)}-${pad2(date.month)}-01`,
      end: `${pad4(date.year)}-${pad2(date.month)}-${pad2(lastDay)}`,
    };
  }
  return {
    start: `${pad4(date.year)}-01-01`,
    end: `${pad4(date.year)}-12-31`,
  };
}

function matchesDateRange(
  date: EventResponse["occurred_on"],
  from: string,
  to: string,
): boolean {
  if (from && to && from > to) return false;
  if (!from && !to) return true;
  const bounds = partialDateBounds(date);
  if (!bounds) return false;
  if (from && bounds.end < from) return false;
  if (to && bounds.start > to) return false;
  return true;
}

function precisionRank(date: EventResponse["occurred_on"]): number {
  if (!date) return 0;
  if (date.precision === "day") return 3;
  if (date.precision === "month") return 2;
  return 1;
}

/**
 * Deterministic chronological comparator preserving partial date precision.
 * Returns positive if `a` is newer than `b`.
 */
function compareIdentityJournalEvents(
  a: EventResponse,
  b: EventResponse,
): number {
  const ad = a.occurred_on;
  const bd = b.occurred_on;
  if (ad && !bd) return 1;
  if (!ad && bd) return -1;
  if (ad && bd) {
    if (ad.year !== bd.year) return ad.year - bd.year;
    const am = ad.month ?? 0;
    const bm = bd.month ?? 0;
    if (am !== bm) return am - bm;
    const aday = ad.day ?? 0;
    const bday = bd.day ?? 0;
    if (aday !== bday) return aday - bday;
    const ap = precisionRank(ad);
    const bp = precisionRank(bd);
    if (ap !== bp) return ap - bp;
  }
  if (a.created_at !== b.created_at) {
    return a.created_at < b.created_at ? -1 : 1;
  }
  if (a.id !== b.id) {
    return a.id < b.id ? -1 : 1;
  }
  return 0;
}

export interface JournalMonthGroup {
  key: string;
  heading: string;
  events: EventResponse[];
}

function groupEventsByPeriod(events: EventResponse[]): JournalMonthGroup[] {
  const groups: JournalMonthGroup[] = [];
  const byKey = new Map<string, JournalMonthGroup>();
  const monthFmt = dateTimeFormat({
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  for (const event of events) {
    const date = event.occurred_on;
    let key: string;
    let heading: string;
    if (!date) {
      key = "undated";
      heading = t("identityJournal.dateNotRecorded");
    } else if (
      (date.precision === "day" || date.precision === "month") &&
      date.month
    ) {
      key = `${pad4(date.year)}-${pad2(date.month)}`;
      const utc = new Date(Date.UTC(2000, date.month - 1, 1));
      utc.setUTCFullYear(date.year);
      heading = monthFmt.format(utc);
    } else {
      key = pad4(date.year);
      heading = String(date.year);
    }
    let group = byKey.get(key);
    if (!group) {
      group = { key, heading, events: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.events.push(event);
  }
  return groups;
}

function eventSearchText(event: EventResponse, targetName: string): string {
  const parts: string[] = [
    eventLabels[event.kind],
    targetName,
    event.notes ?? "",
    event.destination_location?.display_path ?? "",
    event.recipient ?? "",
    event.harvest_title ?? "",
    event.measurement ? measurementText(event.measurement) : "",
    event.phenology ? phenophaseLabels[event.phenology.phase] : "",
  ];
  return parts.join(" ").toLowerCase();
}

export function IdentityJournal({
  identityId,
  events,
  pageSize = IDENTITY_JOURNAL_PAGE_SIZE,
}: {
  identityId: string;
  events: EventResponse[];
  pageSize?: number;
}) {
  const recordName = useRecordName();
  const [filters, setFilters] = useState<IdentityJournalFilters>(() =>
    readFiltersFromHash(events),
  );

  useEffect(() => {
    const onHashChange = () => {
      if (!isLeavingPage() && isJournalRoute(identityId))
        setFilters(readFiltersFromHash(events));
    };
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("popstate", onHashChange);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("popstate", onHashChange);
    };
  }, [identityId, events]);

  const updateFilters = (patch: Partial<IdentityJournalFilters>) => {
    setFilters((current) => ({ ...current, ...patch, page: patch.page ?? 1 }));
  };

  // Filter buttons disappear when used: keyboard focus then moves to the text that reports the
  // result. A page change shows the start of the new page and moves focus to the same text.
  const countRef = useRef<HTMLParagraphElement>(null);
  const pageChanged = useRef(false);

  const resetFilters = () => {
    setFilters(DEFAULT_FILTERS);
    countRef.current?.focus({ preventScroll: true });
  };

  const availableKinds = useMemo(() => {
    const unique = new Set(events.map((event) => event.kind));
    return [...unique].sort((a, b) =>
      eventLabels[a].localeCompare(eventLabels[b]),
    );
  }, [events]);

  const availableSubjects = useMemo(() => {
    const seen = new Map<
      string,
      { key: string; type: "plant" | "plant_group"; label: string }
    >();
    for (const event of events) {
      if (
        filters.subjectType !== "all" &&
        event.target.type !== filters.subjectType
      )
        continue;
      const key = `${event.target.type}:${event.target.id}`;
      if (!seen.has(key)) {
        const label = recordName(
          event.target,
          event.target.type === "plant"
            ? t("identityJournal.plant")
            : t("identityJournal.plantGroup"),
        );
        seen.set(key, { key, type: event.target.type, label });
      }
    }
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [events, filters.subjectType, recordName]);

  const filtered = useMemo(() => {
    const query = filters.q.trim().toLowerCase();
    const matched = events.filter((event) => {
      if (filters.kind && event.kind !== filters.kind) return false;
      if (
        filters.subjectType !== "all" &&
        event.target.type !== filters.subjectType
      )
        return false;
      if (
        filters.subject &&
        `${event.target.type}:${event.target.id}` !== filters.subject
      )
        return false;
      if (!matchesDateRange(event.occurred_on, filters.from, filters.to))
        return false;
      if (query) {
        const targetName = recordName(
          event.target,
          event.target.type === "plant"
            ? t("identityJournal.plant")
            : t("identityJournal.plantGroup"),
        );
        if (!eventSearchText(event, targetName).includes(query)) return false;
      }
      return true;
    });
    const sorted = [...matched].sort((a, b) => {
      const cmp = compareIdentityJournalEvents(a, b);
      return filters.order === "newest" ? -cmp : cmp;
    });
    return sorted;
  }, [events, filters, recordName]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(filters.page, totalPages);
  const goToPage = (page: number) => {
    pageChanged.current = true;
    updateFilters({ page });
  };
  useLayoutEffect(() => {
    if (!pageChanged.current) return;
    pageChanged.current = false;
    countRef.current?.scrollIntoView({ block: "start" });
    countRef.current?.focus({ preventScroll: true });
  }, [safePage]);
  useEffect(() => {
    if (!isLeavingPage() && isJournalRoute(identityId)) {
      writeFiltersToHash({ ...filters, page: safePage });
    }
  }, [filters, safePage, identityId]);

  useLayoutEffect(() => {
    const top = journalReturnTop(identityId);
    if (top !== null) window.scrollTo(0, top);
  }, [identityId]);

  // The saved position belongs to the journey through one entry. Once the reader moves away from
  // it, the page is left and returned to like any other.
  useEffect(() => {
    const onScroll = () => {
      if (isLeavingPage()) return;
      const top = journalReturnTop(identityId);
      if (top !== null && Math.abs(window.scrollY - top) > 1)
        forgetJournalReturn();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
    };
  }, [identityId]);

  const pageEvents = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);

  const groups = useMemo(() => groupEventsByPeriod(pageEvents), [pageEvents]);

  const hasActiveFilters = Boolean(
    filters.q.trim() ||
    filters.from ||
    filters.to ||
    filters.kind ||
    filters.subjectType !== "all" ||
    filters.subject ||
    filters.order !== "newest",
  );

  if (events.length === 0) {
    return (
      <div className="detail-empty-message">
        <p>{t("botanicalIdentityScreen.noEventsBelongToPlants")}</p>
      </div>
    );
  }

  const activeChips: { key: string; label: string; clear: () => void }[] = [];
  if (filters.q.trim()) {
    activeChips.push({
      key: "q",
      label: `“${filters.q.trim()}”`,
      clear: () => {
        updateFilters({ q: "" });
      },
    });
  }
  if (filters.from) {
    activeChips.push({
      key: "from",
      label: `${t("identityJournal.fromDate")}: ${filters.from}`,
      clear: () => {
        updateFilters({ from: "" });
      },
    });
  }
  if (filters.to) {
    activeChips.push({
      key: "to",
      label: `${t("identityJournal.toDate")}: ${filters.to}`,
      clear: () => {
        updateFilters({ to: "" });
      },
    });
  }
  if (filters.kind) {
    activeChips.push({
      key: "kind",
      label:
        (eventLabels as Partial<Record<string, string>>)[filters.kind] ??
        filters.kind,
      clear: () => {
        updateFilters({ kind: "" });
      },
    });
  }
  if (filters.subjectType !== "all") {
    activeChips.push({
      key: "subjectType",
      label:
        filters.subjectType === "plant"
          ? t("identityJournal.plant")
          : t("identityJournal.plantGroup"),
      clear: () => {
        updateFilters({ subjectType: "all", subject: "" });
      },
    });
  }
  if (filters.subject) {
    const match = availableSubjects.find(
      (item) => item.key === filters.subject,
    );
    activeChips.push({
      key: "subject",
      label: match?.label ?? t("identityJournal.subject"),
      clear: () => {
        updateFilters({ subject: "" });
      },
    });
  }
  if (filters.order !== "newest") {
    activeChips.push({
      key: "order",
      label: t("identityJournal.oldestFirst"),
      clear: () => {
        updateFilters({ order: "newest" });
      },
    });
  }

  return (
    <div
      className="identity-journal"
      onClick={(event) => {
        if (
          !isPlainLinkClick(event) ||
          !(event.target instanceof Element) ||
          !event.target.closest("a[href]") ||
          isLeavingPage() ||
          !isJournalRoute(identityId)
        )
          return;
        if (journalReturnTop(identityId) === window.scrollY) return;
        const hash = window.location.hash;
        const state = window.history.state as Record<string, unknown> | null;
        window.history.replaceState(
          {
            ...state,
            identityJournalReturn: { hash, top: window.scrollY },
          },
          "",
          hash,
        );
      }}
    >
      <div
        className="identity-journal__controls"
        role="search"
        aria-label={t("identityJournal.filterLabel")}
      >
        <div className="identity-journal__field">
          <label htmlFor={`identity-journal-q-${identityId}`}>
            {t("identityJournal.search")}
          </label>
          <input
            id={`identity-journal-q-${identityId}`}
            type="search"
            value={filters.q}
            placeholder={t("identityJournal.searchPlaceholder")}
            onChange={(event) => {
              updateFilters({ q: event.target.value });
            }}
          />
        </div>
        <div className="identity-journal__field">
          <label htmlFor={`identity-journal-from-${identityId}`}>
            {t("identityJournal.fromDate")}
          </label>
          <input
            id={`identity-journal-from-${identityId}`}
            type="date"
            value={filters.from}
            onChange={(event) => {
              updateFilters({ from: event.target.value });
            }}
          />
        </div>
        <div className="identity-journal__field">
          <label htmlFor={`identity-journal-to-${identityId}`}>
            {t("identityJournal.toDate")}
          </label>
          <input
            id={`identity-journal-to-${identityId}`}
            type="date"
            value={filters.to}
            aria-invalid={Boolean(
              filters.from && filters.to && filters.from > filters.to,
            )}
            onChange={(event) => {
              updateFilters({ to: event.target.value });
            }}
          />
        </div>
        <div className="identity-journal__field">
          <label htmlFor={`identity-journal-kind-${identityId}`}>
            {t("identityJournal.activityType")}
          </label>
          <select
            id={`identity-journal-kind-${identityId}`}
            value={filters.kind}
            onChange={(event) => {
              updateFilters({ kind: event.target.value });
            }}
          >
            <option value="">{t("identityJournal.allActivities")}</option>
            {availableKinds.map((kind) => (
              <option key={kind} value={kind}>
                {eventLabels[kind]}
              </option>
            ))}
          </select>
        </div>
        <div className="identity-journal__field">
          <label htmlFor={`identity-journal-subject-type-${identityId}`}>
            {t("identityJournal.subjectType")}
          </label>
          <select
            id={`identity-journal-subject-type-${identityId}`}
            value={filters.subjectType}
            onChange={(event) => {
              const nextType = event.target.value as SubjectTypeFilter;
              updateFilters({ subjectType: nextType, subject: "" });
            }}
          >
            <option value="all">{t("identityJournal.allSubjectTypes")}</option>
            <option value="plant">{t("identityJournal.plant")}</option>
            <option value="plant_group">
              {t("identityJournal.plantGroup")}
            </option>
          </select>
        </div>
        <div className="identity-journal__field">
          <label htmlFor={`identity-journal-subject-${identityId}`}>
            {t("identityJournal.subject")}
          </label>
          <select
            id={`identity-journal-subject-${identityId}`}
            value={filters.subject}
            onChange={(event) => {
              updateFilters({ subject: event.target.value });
            }}
          >
            <option value="">{t("identityJournal.allSubjects")}</option>
            {availableSubjects.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="identity-journal__field">
          <label htmlFor={`identity-journal-order-${identityId}`}>
            {t("identityJournal.order")}
          </label>
          <select
            id={`identity-journal-order-${identityId}`}
            value={filters.order}
            onChange={(event) => {
              updateFilters({
                order: event.target.value as JournalSortOrder,
              });
            }}
          >
            <option value="newest">{t("identityJournal.newestFirst")}</option>
            <option value="oldest">{t("identityJournal.oldestFirst")}</option>
          </select>
        </div>
      </div>

      <div className="identity-journal__summary">
        <p
          ref={countRef}
          className="identity-journal__count"
          role="status"
          tabIndex={-1}
          aria-describedby={
            totalPages > 1 ? `identity-journal-page-${identityId}` : undefined
          }
        >
          {hasActiveFilters
            ? t("identityJournal.showingCount", {
                filtered: filtered.length,
                total: events.length,
              })
            : t("identityJournal.entriesCount", { total: events.length })}
        </p>
        {hasActiveFilters && (
          <div className="identity-journal__active-filters">
            {activeChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                className="identity-journal__chip"
                aria-label={t("identityJournal.clearFilter", {
                  label: chip.label,
                })}
                onClick={() => {
                  chip.clear();
                  countRef.current?.focus({ preventScroll: true });
                }}
              >
                <span>{chip.label}</span>
                <span aria-hidden="true">×</span>
              </button>
            ))}
            <button
              type="button"
              className="button--secondary"
              onClick={resetFilters}
            >
              {t("identityJournal.resetFilters")}
            </button>
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="detail-empty-message" role="status">
          <p>
            {t(
              filters.from && filters.to && filters.from > filters.to
                ? "identityJournal.invalidDateRange"
                : "identityJournal.noMatches",
            )}
          </p>
        </div>
      ) : (
        <div className="identity-journal__groups">
          {groups.map((group) => (
            <section
              key={group.key}
              aria-labelledby={`identity-journal-group-${identityId}-${group.key}`}
            >
              <h3
                id={`identity-journal-group-${identityId}-${group.key}`}
                className="identity-journal__group-heading"
              >
                {group.heading}
              </h3>
              <EventFeed
                journal
                grouped
                identityContextId={identityId}
                expandNotes
                events={group.events}
              />
            </section>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <nav
          className="identity-journal__pagination"
          aria-label={t("identityJournal.paginationLabel")}
        >
          <button
            type="button"
            className="button--secondary"
            disabled={safePage <= 1}
            onClick={() => {
              goToPage(safePage - 1);
            }}
          >
            {t("identityJournal.previousPage")}
          </button>
          <span
            id={`identity-journal-page-${identityId}`}
            className="identity-journal__count"
          >
            {t("identityJournal.pageStatus", {
              page: safePage,
              pages: totalPages,
            })}
          </span>
          <button
            type="button"
            className="button--secondary"
            disabled={safePage >= totalPages}
            onClick={() => {
              goToPage(safePage + 1);
            }}
          >
            {t("identityJournal.nextPage")}
          </button>
        </nav>
      )}
    </div>
  );
}
