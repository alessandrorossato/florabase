import { useCanWrite } from "../auth/useCanWrite";
import {
  useEffect,
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";

import { isExpectedAuthCancellation, requestJson } from "../auth/api";
import { useAuth } from "../auth/context";
import {
  searchKindLabels,
  type SearchKind,
  type SearchResponse,
} from "../collection/searchApi";
import { Icon, type IconName } from "../components/Icon";
import { TaskDialog } from "../components/TaskDialog";
import { useServerCapability } from "../mobile/capabilities";
import {
  getRecordChoices,
  isExactChoiceLabel,
  matchesRecordChoice,
} from "../record/choices";
import { allDestinations } from "./navigation";
import { recordContext } from "./recordContext";
import type { SavedViewLink } from "./useSavedViewLinks";
import { getT } from "../i18n";
import { shellCatalog } from "../i18n/catalogs/shell";
const t = getT(shellCatalog);

type SearchHit = SearchResponse["groups"][number]["items"][number];
type RecordState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; hits: SearchHit[]; total: number }
  | { status: "error" };
type Answer =
  | { query: string; status: "ready"; hits: SearchHit[]; total: number }
  | { query: string; status: "error" };

interface Option {
  key: string;
  label: string;
  detail: string;
  href: string;
  icon: IconName;
  /** Record hits: the kind word and the identity text the search already returns. */
  kindLabel?: string;
  context?: string;
}
interface Group {
  label: string;
  options: Option[];
}

const RECORD_LIMIT = 8;
// M8: each record kind has its own glyph so similar names are told apart at a glance.
const kindIcons: Partial<Record<SearchKind, IconName>> = {
  seed_lot: "seed",
  sowing: "sprout",
  plant: "plant",
  plant_group: "layers",
  harvest: "harvest",
  media_asset: "image",
  event: "journal",
  botanical_identity: "flower",
  botanical_profile: "overview",
  supplier: "store",
  order: "parcel",
  location: "pin",
  geographic_place: "globe",
  provenance_site: "pin",
};
const savedViewIcon: IconName = "saved-views";

function includes(text: string, query: string) {
  return text.toLocaleLowerCase().includes(query.toLocaleLowerCase());
}

/** A section named by the query, singular or plural ("sowing" names Sowings; UX-03). */
function namesSection(label: string, query: string) {
  const name = (text: string) =>
    text.trim().toLocaleLowerCase().replace(/s$/, "");
  return name(label) === name(query);
}

/**
 * Global finder: sections and creation actions are local and always available;
 * records come from the existing authenticated search endpoint. Choosing an
 * option navigates through the shell's unsaved-changes guard.
 */
export function CommandPalette({
  onClose,
  onNavigate,
  returnFocusTo,
  savedViews = [],
  hash = "",
}: {
  onClose: () => void;
  onNavigate: (href: string) => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
  savedViews?: SavedViewLink[];
  /** The open route; a record detail adds its own actions first. */
  hash?: string;
}) {
  const auth = useAuth();
  const { capability } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const demoReadOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;
  const [query, setQuery] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [active, setActive] = useState(0);
  const id = useId();
  const trimmed = query.trim();

  useEffect(() => {
    if (!authorized || trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: trimmed, limit: "5" });
      requestJson<SearchResponse>(`/api/v1/search?${params.toString()}`, {
        capability,
        signal: controller.signal,
      })
        .then((response) => {
          setAnswer({
            query: trimmed,
            status: "ready",
            hits: response.groups.flatMap((group) => group.items),
            total: response.total,
          });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || isExpectedAuthCancellation(error))
            return;
          setAnswer({ query: trimmed, status: "error" });
        });
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [authorized, capability, trimmed]);
  // Record state is derived: a query without its own answer yet is loading.
  const records = useMemo<RecordState>(
    () =>
      trimmed.length < 2
        ? { status: "idle" }
        : answer?.query !== trimmed
          ? { status: "loading" }
          : answer,
    [trimmed, answer],
  );

  const canWrite = useCanWrite();
  const hasFieldCapture = useServerCapability("field-capture");
  const groups = useMemo<Group[]>(() => {
    const matchingDestinations = allDestinations(demoReadOnly).filter(
      (item) =>
        !trimmed ||
        includes(item.label, trimmed) ||
        includes(item.workspace, trimmed),
    );
    const exactDestinations = trimmed
      ? matchingDestinations.filter((item) => namesSection(item.label, trimmed))
      : [];
    const hasExactDestination = exactDestinations.length > 0;
    const destinations = [
      ...exactDestinations,
      ...matchingDestinations.filter(
        (item) => !exactDestinations.includes(item),
      ),
    ].map((item) => ({
      key: `go:${item.href}`,
      label: item.label,
      detail: item.workspace,
      href: item.href,
      icon: item.icon,
    }));
    const matchingChoices = (canWrite ? getRecordChoices() : []).filter(
      (choice) =>
        (hasFieldCapture || !choice.requiresFieldCapture) &&
        matchesRecordChoice(choice, trimmed),
    );
    const exactChoices = trimmed
      ? matchingChoices.filter((choice) => isExactChoiceLabel(choice, trimmed))
      : [];
    const otherChoices = trimmed
      ? matchingChoices.filter((choice) => !isExactChoiceLabel(choice, trimmed))
      : matchingChoices;
    const toActionOption = (
      choice: (typeof matchingChoices)[number],
    ): Option => ({
      key: `record-choice:${choice.id}`,
      label: choice.label,
      detail: choice.description,
      href: choice.href,
      icon: choice.icon,
    });
    const actions = [...exactChoices, ...otherChoices].map(toActionOption);
    const hasExactAction = exactChoices.length > 0;
    const context = recordContext(hash);
    const here = (context?.actions ?? [])
      .filter(
        ({ label, writes }) =>
          (canWrite || !writes) && (!trimmed || includes(label, trimmed)),
      )
      .map(({ label, href, icon }) => ({
        key: `here:${href}`,
        label,
        detail: t("commandPalette.this", { value: context?.noun ?? "item" }),
        href,
        icon,
      }));
    const hereLabel = t("commandPalette.this", {
      value: context?.noun ?? "item",
    });
    const views = savedViews
      .filter(
        (view) =>
          !trimmed ||
          includes(view.name, trimmed) ||
          includes(view.surface, trimmed),
      )
      .map((view) => ({
        key: `view:${view.id}`,
        label: view.name,
        detail: t("commandPalette.savedView", { surface: view.surface }),
        href: view.href,
        icon: savedViewIcon,
      }));
    const found =
      records.status === "ready"
        ? records.hits.slice(0, RECORD_LIMIT).map((hit) => ({
            key: `record:${hit.kind}:${hit.id}`,
            label: hit.title,
            detail:
              hit.context && hit.context !== hit.title
                ? `${searchKindLabels[hit.kind]} · ${hit.context}`
                : searchKindLabels[hit.kind],
            href: hit.href,
            icon: kindIcons[hit.kind] ?? "document",
            kindLabel: searchKindLabels[hit.kind],
            context:
              hit.context && hit.context !== hit.title
                ? hit.context
                : undefined,
          }))
        : [];
    const all: Group[] = trimmed
      ? [
          { label: hereLabel, options: here },
          // A section or action named exactly comes before records and saved views.
          ...(hasExactDestination
            ? [{ label: t("commandPalette.goTo"), options: destinations }]
            : []),
          ...(hasExactAction
            ? [{ label: t("commandPalette.create"), options: actions }]
            : []),
          { label: t("commandPalette.records"), options: found },
          { label: t("commandPalette.savedViews"), options: views },
          ...(!hasExactDestination
            ? [{ label: t("commandPalette.goTo"), options: destinations }]
            : []),
          ...(!hasExactAction
            ? [{ label: t("commandPalette.create"), options: actions }]
            : []),
          {
            label: t("commandPalette.search"),
            options:
              trimmed.length >= 2
                ? [
                    {
                      key: "search:all",
                      label: t("commandPalette.allResultsFor", { trimmed }),
                      detail: t("commandPalette.collectionSearchWithFilters"),
                      href: `#/dashboard?${new URLSearchParams({ q: trimmed }).toString()}`,
                      icon: "search",
                    },
                  ]
                : [],
          },
        ]
      : [
          { label: hereLabel, options: here },
          { label: t("commandPalette.savedViews"), options: views },
          { label: t("commandPalette.create"), options: actions },
          { label: t("commandPalette.goTo"), options: destinations },
        ];
    return all.filter((group) => group.options.length);
  }, [
    trimmed,
    records,
    savedViews,
    hash,
    hasFieldCapture,
    demoReadOnly,
    canWrite,
  ]);

  const options = groups.flatMap((group) => group.options);
  const current = Math.min(active, Math.max(options.length - 1, 0));
  const optionId = (index: number) => `${id}-option-${String(index)}`;
  useEffect(() => {
    document
      .getElementById(optionId(current))
      ?.scrollIntoView({ block: "nearest" });
  });

  function choose(option: Option | undefined) {
    if (!option) return;
    onClose();
    onNavigate(option.href);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!options.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current + step + options.length) % options.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(options[current]);
    }
  }

  const status =
    records.status === "loading"
      ? t("commandPalette.searchingRecords")
      : records.status === "error"
        ? t("commandPalette.recordSearchIsUnavailableRight")
        : records.status === "ready"
          ? records.total
            ? records.total > RECORD_LIMIT
              ? t("commandPalette.matchingRecordsShowing", {
                  count: records.total,
                  shown: String(Math.min(RECORD_LIMIT, records.hits.length)),
                })
              : t("commandPalette.matchingRecords", { count: records.total })
            : t("commandPalette.noRecordsMatch", { trimmed })
          : trimmed
            ? t("commandPalette.typeAtLeastTwoCharacters")
            : t("commandPalette.jumpToAnySectionOr");

  let index = -1;
  return (
    <TaskDialog
      title={t("commandPalette.searchAndCommands")}
      className="wb-palette"
      onClose={onClose}
      dismissOnBackdrop
      dismissOnRouteChange
      returnFocusTo={returnFocusTo}
    >
      <div className="wb-palette__field">
        <Icon name="search" />
        <input
          role="combobox"
          aria-label={t("commandPalette.searchRecordsSectionsAndActions")}
          aria-expanded={options.length > 0}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={options.length ? optionId(current) : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={t("commandPalette.searchRecordsSectionsAndActions")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        <kbd>Esc</kbd>
      </div>
      <p className="wb-palette__status" role="status" aria-live="polite">
        {status}
      </p>
      <div
        className="wb-palette__results"
        id={`${id}-list`}
        role="listbox"
        aria-label={t("commandPalette.results")}
      >
        {groups.map((group, groupIndex) => (
          <div
            key={group.label}
            role="group"
            // An id never contains the label's spaces, which would split the reference.
            aria-labelledby={`${id}-group-${String(groupIndex)}`}
          >
            <div
              className="wb-palette__group"
              id={`${id}-group-${String(groupIndex)}`}
              role="presentation"
            >
              {group.label}
            </div>
            {group.options.map((option) => {
              index += 1;
              const position = index;
              return (
                <div
                  key={option.key}
                  id={optionId(position)}
                  role="option"
                  aria-selected={position === current}
                  tabIndex={-1}
                  className="wb-palette__option"
                  onPointerMove={() => {
                    if (position !== current) setActive(position);
                  }}
                  onClick={() => {
                    choose(option);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") choose(option);
                  }}
                >
                  <Icon name={option.icon} />
                  <span className="wb-palette__label">{option.label}</span>
                  {option.context ? (
                    <span className="wb-palette__detail">
                      {option.kindLabel} ·{" "}
                      <i className="wb-palette__context">{option.context}</i>
                    </span>
                  ) : (
                    <span className="wb-palette__detail">{option.detail}</span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </TaskDialog>
  );
}
