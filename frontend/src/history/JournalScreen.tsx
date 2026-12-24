import { WriteOnly } from "../components/WriteOnly";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { ActionLink } from "../components/Action";
import { DirectoryResults } from "../components/DirectoryResults";
import { LoadingRegion, TimelineSkeleton } from "../components/async/Skeleton";
import type { ActiveDirectoryFilter } from "../components/DirectoryTools";
import { PageFrame } from "../components/PageFrame";
import { ActivityChoices } from "../events/ActivityFilters";
import { ActivityTools } from "../events/ActivityTools";
import {
  activityEyebrow,
  activityPageTitles,
} from "../events/activityPageMeta";
import { entryLabels } from "../events/eventData";
import { selectionLabel } from "../events/filterSelection";
import { OutboxStatusStrip } from "../field-capture/outbox/OutboxStatusStrip";
import { SavedViews } from "../saved-views/SavedViews";
import { getHistory, type HistoryResponse } from "./api";
import { JournalEntry } from "./JournalEntry";
import { dayGroups } from "./journalPresentation";
import {
  clearedFilters,
  isJournalHash,
  journalHash,
  journalParams,
  readJournalState,
  savedJournalState,
  withScope,
  type JournalScope,
  type JournalState,
} from "./journalState";
import { categoryLabels, subjectLabels } from "./state";
import "../events/activity.css";
import "./journal.css";
import { getT } from "../i18n";
import { historyCatalog } from "../i18n/catalogs/history";
const t = getT(historyCatalog);

const scopeLabels: Record<JournalScope, string> = {
  diary: t("journalScreen.diary"),
  all: t("journalScreen.everything"),
};

interface Result {
  state: JournalState;
  offset: number;
  attempt: number;
  data: HistoryResponse | null;
}

/**
 * The Journal: the operator's own entries (Diary) or everything recorded across the
 * collection, as one timeline by day.
 */
export function JournalScreen() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [state, setState] = useState(readJournalState);
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);

  const show = useCallback((next: JournalState) => {
    setState(next);
    setOffset(0);
  }, []);
  useEffect(() => {
    const sync = () => {
      if (isJournalHash(window.location.hash)) show(readJournalState());
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [show]);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getHistory(journalParams(state), offset, capability, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted)
          setResult({ state, offset, attempt, data });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setResult({ state, offset, attempt, data: null });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, state, offset, attempt, sessionExpired]);

  function update(next: JournalState, typing = false) {
    const hash = journalHash(next);
    if (window.location.hash !== hash) {
      if (typing) window.history.replaceState(null, "", hash);
      else window.history.pushState(null, "", hash);
    }
    show(next);
  }

  const loading =
    result?.state !== state ||
    result.offset !== offset ||
    result.attempt !== attempt;
  // While a search or filter is being applied the previous entries stay in place; the other
  // list or another page starts from its own placeholder.
  const comparable =
    result?.state.scope === state.scope && result.offset === offset;
  const data = comparable ? result.data : null;
  const failed = !loading && !data;
  const groups = useMemo(() => dayGroups(data?.items ?? []), [data]);
  const narrowed = Object.keys(savedJournalState(state) ?? {}).length > 0;

  const activeFilters: ActiveDirectoryFilter[] =
    state.scope === "diary"
      ? state.category.length
        ? [
            {
              label: t("journalScreen.entryType"),
              value: selectionLabel(state.category, entryLabels),
              onRemove: () => {
                update({ ...state, category: [] });
              },
            },
          ]
        : []
      : [
          ...(state.category.length
            ? [
                {
                  label: t("journalScreen.factType"),
                  value: selectionLabel(state.category, categoryLabels),
                  onRemove: () => {
                    update({ ...state, category: [] });
                  },
                },
              ]
            : []),
          ...(state.subject_kind.length
            ? [
                {
                  label: t("journalScreen.itemType"),
                  value: selectionLabel(state.subject_kind, subjectLabels),
                  onRemove: () => {
                    update({ ...state, subject_kind: [] });
                  },
                },
              ]
            : []),
          ...(state.year
            ? [
                {
                  label: t("journalScreen.year"),
                  value: state.year,
                  onRemove: () => {
                    update({ ...state, year: "" });
                  },
                },
              ]
            : []),
        ];

  return (
    <PageFrame
      titleId="journal-title"
      className="activity-page journal-page"
      eyebrow={activityEyebrow}
      title={activityPageTitles.Journal}
      description={t("journalScreen.description")}
      tools={
        <ActivityTools
          name="Journal"
          primaryAction={
            <WriteOnly>
              <ActionLink
                variant="primary"
                icon="add"
                href="#/record?flow=journal"
              >
                {t("journalScreen.addEntry")}
              </ActionLink>
            </WriteOnly>
          }
          query={state.q}
          onSearch={(q) => {
            update({ ...state, q }, true);
          }}
          resetFilters={() => {
            update(clearedFilters(state));
          }}
          savedViews={
            <SavedViews
              key={state.scope}
              surface={state.scope === "diary" ? "events" : "history"}
              state={savedJournalState(state)}
            />
          }
          activeFilters={activeFilters}
        >
          {state.scope === "diary" ? (
            <ActivityChoices
              title={t("journalScreen.entryType")}
              labels={entryLabels}
              selected={state.category}
              onChange={(category) => {
                update({ ...state, category });
              }}
            />
          ) : (
            <>
              <ActivityChoices
                title={t("journalScreen.factType")}
                labels={categoryLabels}
                selected={state.category}
                onChange={(category) => {
                  update({ ...state, category });
                }}
              />
              <ActivityChoices
                title={t("journalScreen.itemType")}
                labels={subjectLabels}
                selected={state.subject_kind}
                onChange={(subject_kind) => {
                  update({ ...state, subject_kind });
                }}
              />
              <YearField
                year={state.year}
                onChange={(year) => {
                  update({ ...state, year }, true);
                }}
              />
            </>
          )}
        </ActivityTools>
      }
    >
      <div className="journal-bar">
        <div
          className="segmented-control"
          role="group"
          aria-label={t("journalScreen.show")}
        >
          {(["diary", "all"] as const).map((scope) => (
            <button
              key={scope}
              type="button"
              aria-pressed={state.scope === scope}
              onClick={() => {
                if (scope !== state.scope) update(withScope(state, scope));
              }}
            >
              {scopeLabels[scope]}
            </button>
          ))}
        </div>
        {data && (
          <DirectoryResults count={data.items.length} total={data.total} />
        )}
      </div>
      <OutboxStatusStrip compact />
      {loading && !data && (
        <LoadingRegion label={t("journalScreen.loading")}>
          <TimelineSkeleton />
        </LoadingRegion>
      )}
      {failed && (
        <div className="notice notice--error" role="alert">
          <p>{t("journalScreen.couldNotLoad")}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            {t("journalScreen.retry")}
          </button>
        </div>
      )}
      {data && (
        <div aria-busy={loading || undefined}>
          {groups.length ? (
            <div className="journal-days">
              {groups.map((group) => (
                <section key={group.key} aria-labelledby={`day-${group.key}`}>
                  <h2 id={`day-${group.key}`}>{group.heading}</h2>
                  <ol>
                    {group.entries.map((entry) => (
                      <JournalEntry key={entry.key} entry={entry} />
                    ))}
                  </ol>
                </section>
              ))}
            </div>
          ) : narrowed || data.total ? (
            <p className="empty-state" role="status">
              {data.total
                ? t("journalScreen.noEntriesOnThisPage")
                : t("journalScreen.noMatches")}
            </p>
          ) : (
            <div className="empty-state">
              <p>
                {t.rich("journalScreen.noEntriesYet", {
                  a: (chunks) => <a href="#/plants">{chunks}</a>,
                  a2: (chunks) => <a href="#/plants?type=group">{chunks}</a>,
                })}
              </p>
            </div>
          )}
          {(offset > 0 || offset + data.items.length < data.total) && (
            <nav
              className="actions history-pagination"
              aria-label={t("journalScreen.pages")}
            >
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => {
                  setOffset(Math.max(0, offset - data.limit));
                }}
              >
                {t("journalScreen.newer")}
              </button>
              <span>
                {t("journalScreen.page", {
                  value: String(Math.floor(offset / data.limit) + 1),
                })}
              </span>
              <button
                type="button"
                disabled={offset + data.items.length >= data.total}
                onClick={() => {
                  setOffset(offset + data.limit);
                }}
              >
                {t("journalScreen.older")}
              </button>
            </nav>
          )}
        </div>
      )}
    </PageFrame>
  );
}

function YearField({
  year,
  onChange,
}: {
  year: string;
  onChange: (year: string) => void;
}) {
  const [value, setValue] = useState(year);
  const [known, setKnown] = useState(year);
  if (year !== known) {
    // Changed elsewhere (a cleared filter, Back, a saved view), not by typing here.
    setKnown(year);
    if (Number(value) !== Number(year)) setValue(year);
  }
  const invalid = Boolean(
    value && (!/^\d{1,4}$/.test(value) || Number(value) < 1),
  );
  return (
    <div className="field activity-year-field">
      <label htmlFor="journal-year">{t("journalScreen.year")}</label>
      <input
        id="journal-year"
        inputMode="numeric"
        value={value}
        maxLength={4}
        aria-invalid={invalid}
        aria-describedby="journal-year-help"
        onChange={(event) => {
          const next = event.target.value;
          setValue(next);
          if (!next || (/^\d{1,4}$/.test(next) && Number(next) >= 1))
            onChange(next ? String(Number(next)) : "");
        }}
      />
      <span id="journal-year-help" role={invalid ? "alert" : undefined}>
        {invalid
          ? t("journalScreen.enterAYearFrom1")
          : t("journalScreen.leaveEmptyForEveryYear")}
      </span>
    </div>
  );
}
