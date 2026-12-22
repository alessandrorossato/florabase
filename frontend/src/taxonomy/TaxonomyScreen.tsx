import { DirectorySkeleton, LoadingRegion } from "../components/async/Skeleton";
import { PageFrame } from "../components/PageFrame";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import {
  getBotanicalIdentity,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { ActionButton, ActionLink } from "../components/Action";
import { Breadcrumbs } from "../components/CollectionUI";
import { DirectoryTools } from "../components/DirectoryTools";
import { Icon } from "../components/Icon";
import { BotanicalName, DirectorySearch } from "../components/ReferenceUI";
import { getTree, type Tree, type Node, type Identity } from "./api";
import { IdentityTaxonomyPanel } from "./IdentityTaxonomyPanel";
import { TreeExplorer } from "./TreeExplorer";

import { TaxonomyKpis } from "./TaxonomyKpis";
import { TaxonomyFilters } from "./TaxonomyFilters";
import { TaxonomyRecheckDialog } from "./TaxonomyRecheckDialog";
import { facetTree } from "./facets";
import { TaskDialog } from "../components/TaskDialog";
import { OverflowMenu } from "../components/ReferenceUI";
import "./refinement.css";
import {
  scopes,
  recordLabels as labels,
  representation,
  readState,
  taxonomyHash,
  taxonomyIdentityHash,
  type TaxonomyState,
} from "./state";
import "./taxonomy.css";
import "./explorer.css";
import { getT } from "../i18n";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
const t = getT(taxonomyCatalog);

const major = new Set([
  "kingdom",
  "phylum",
  "class",
  "order",
  "family",
  "genus",
  "species",
  "subspecies",
  "variety",
  "form",
]);

function Branch({
  node,
  children,
  expanded,
  selected,
  toggle,
  select,
  depth,
}: {
  node: Node;
  children: Map<string | null, Node[]>;
  expanded: Set<string>;
  selected: string;
  toggle: (id: string) => void;
  select: (id: string) => void;
  depth: number;
}) {
  const id = node.taxon.source_taxon_id,
    descendants = children.get(id) ?? [],
    open = expanded.has(id);
  return (
    <li>
      <div
        className={`taxonomy-row${selected === id ? " taxonomy-row--selected" : ""}`}
      >
        {descendants.length ? (
          <button
            type="button"
            className="taxonomy-disclosure"
            aria-expanded={open}
            aria-label={`${open ? t("taxonomyScreen.collapse") : t("taxonomyScreen.expand")} ${node.taxon.scientific_name}`}
            onClick={() => {
              toggle(id);
            }}
          >
            <Icon name={open ? "chevron-down" : "chevron-right"} />
          </button>
        ) : (
          <span className="taxonomy-disclosure-space" />
        )}
        <button
          type="button"
          className="taxonomy-node"
          aria-label={t("taxonomyScreen.nodeLabel", {
            name: node.taxon.scientific_name,
            rank: node.taxon.rank,
            count: node.counts.represented,
            selected: selected === id ? "yes" : "no",
          })}
          aria-pressed={selected === id}
          onClick={() => {
            select(id);
          }}
        >
          <span
            className={
              ["genus", "species", "subspecies", "variety", "form"].includes(
                node.taxon.rank,
              )
                ? "taxonomy-scientific"
                : undefined
            }
          >
            {node.taxon.scientific_name}
          </span>
          <span className="taxonomy-rank">{node.taxon.rank}</span>
          <span className="taxonomy-count">
            {node.counts.represented}
            <span className="sr-only">
              {" "}
              {t("taxonomyScreen.identities", {
                count: node.counts.represented,
              })}
            </span>
          </span>
          {selected === id && (
            <span className="sr-only">{t("taxonomyScreen.selected")}</span>
          )}
        </button>
      </div>
      {open && descendants.length > 0 && (
        <ul
          className={`taxonomy-branches${depth > 2 ? " taxonomy-branches--deep" : ""}`}
        >
          {descendants.map((child) => (
            <Branch
              key={child.taxon.source_taxon_id}
              node={child}
              children={children}
              expanded={expanded}
              selected={selected}
              toggle={toggle}
              select={select}
              depth={depth + 1}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function IdentityReview({
  identity,
  state,
  refresh,
}: {
  identity: Identity;
  state: TaxonomyState;
  refresh: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    data?: BotanicalIdentityResponse;
    failed?: boolean;
  } | null>(null);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getBotanicalIdentity(identity.id, capability, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setResult({ failed: true });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, identity.id, attempt, sessionExpired]);
  const commonName = result?.data
    ? result.data.common_name
    : identity.common_name;
  return (
    <div className="taxonomy-review">
      <header className="taxonomy-inspector-heading">
        <p className="eyebrow">{t("taxonomyScreen.botanicalIdentity")}</p>
        <h3>
          <BotanicalName
            label={result?.data?.display_label ?? identity.display_label}
            scientificName={
              result?.data?.scientific_name ?? identity.scientific_name
            }
          />
        </h3>
        <p className="taxonomy-meta">
          {t("taxonomyScreen.retained", {
            value: commonName ? `${commonName} · ` : "",
            value2: representation[identity.representation],
            retained_records: identity.retained_records,
          })}
        </p>
      </header>
      <a
        className="taxonomy-identity-link"
        href={taxonomyIdentityHash(identity.id, state, true)}
      >
        {t("taxonomyScreen.openBotanicalIdentity")}
      </a>
      {!result && (
        <p role="status">{t("taxonomyScreen.loadingBotanicalIdentity")}</p>
      )}
      {result?.failed && (
        <div role="alert">
          <p>{t("taxonomyScreen.couldNotLoadThisBotanical")}</p>
          <ActionButton
            variant="secondary"
            onClick={() => {
              setResult(null);
              setAttempt(attempt + 1);
            }}
          >
            {t("taxonomyScreen.retryIdentity")}
          </ActionButton>
        </div>
      )}
      {result?.data && (
        <IdentityTaxonomyPanel
          // A rename starts the review again: the old search and selection no longer apply.
          key={`${result.data.scientific_name}|${result.data.cultivar_name ?? ""}`}
          identityId={identity.id}
          scientificName={result.data.scientific_name}
          updatedAt={result.data.updated_at}
          onLinkChanged={refresh}
          onIdentityRefreshed={(fresh) => {
            setResult({ data: fresh });
          }}
        />
      )}
    </div>
  );
}

function CollectionTree({
  data,
  state,
  update,
  refresh,
  fullscreen,
  toggleFullscreen,
  onOpenRecheck,
}: {
  data: Tree;
  state: TaxonomyState;
  update: (next: TaxonomyState, typing?: boolean) => void;
  refresh: () => void;
  fullscreen: boolean;
  toggleFullscreen: () => void;
  onOpenRecheck?: () => void;
}) {
  const allRanks = state.ranks === "all";
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [closed, setClosed] = useState<Set<string>>(new Set()),
    [opened, setOpened] = useState<Set<string>>(new Set());
  const inspector = useRef<HTMLElement>(null),
    browser = useRef<HTMLElement>(null);
  const byId = useMemo(
    () => new Map(data.nodes.map((node) => [node.taxon.source_taxon_id, node])),
    [data],
  );
  const visible = useMemo(() => {
    const branching = new Map<string, number>();
    for (const node of data.nodes)
      if (node.parent_id)
        branching.set(node.parent_id, (branching.get(node.parent_id) ?? 0) + 1);
    const focusIds = new Set<string>();
    if (state.branch && byId.has(state.branch)) {
      for (const node of data.nodes) {
        let current: Node | undefined = node;
        while (current) {
          if (current.taxon.source_taxon_id === state.branch) {
            focusIds.add(node.taxon.source_taxon_id);
            break;
          }
          current = current.parent_id ? byId.get(current.parent_id) : undefined;
        }
      }
      let parent: Node | undefined = byId.get(state.branch);
      while (parent) {
        focusIds.add(parent.taxon.source_taxon_id);
        parent = parent.parent_id ? byId.get(parent.parent_id) : undefined;
      }
    }
    return new Set(
      data.nodes
        .filter(
          (node) =>
            (!focusIds.size || focusIds.has(node.taxon.source_taxon_id)) &&
            (allRanks ||
              major.has(node.taxon.rank) ||
              (branching.get(node.taxon.source_taxon_id) ?? 0) > 1 ||
              node.taxon.source_taxon_id === state.taxon),
        )
        .map((node) => node.taxon.source_taxon_id),
    );
  }, [data, byId, allRanks, state]);
  const children = useMemo(() => {
    const result = new Map<string | null, Node[]>();
    for (const node of data.nodes) {
      if (!visible.has(node.taxon.source_taxon_id)) continue;
      let parent = node.parent_id;
      while (parent && !visible.has(parent))
        parent = byId.get(parent)?.parent_id ?? null;
      result.set(parent, [...(result.get(parent) ?? []), node]);
    }
    return result;
  }, [data, byId, visible]);
  const expanded = new Set(
    data.nodes
      .filter(
        (node) =>
          ![
            "order",
            "genus",
            "species",
            "subspecies",
            "variety",
            "form",
          ].includes(node.taxon.rank),
      )
      .map((node) => node.taxon.source_taxon_id),
  );
  for (const id of opened) expanded.add(id);
  for (const id of closed) expanded.delete(id);
  let ancestor = byId.get(state.taxon)?.parent_id;
  while (ancestor) {
    if (!closed.has(ancestor)) expanded.add(ancestor);
    ancestor = byId.get(ancestor)?.parent_id;
  }
  const selected = byId.get(state.taxon),
    path: Node[] = [];
  let current = selected;
  while (current) {
    path.unshift(current);
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }
  const unresolved = data.identities.filter(
    (identity) => !identity.classification_ids?.length,
  );
  const reviewing = state.panel === "unresolved" || !data.source_available;
  const selectedIdentity = state.identity
    ? data.identities.find((identity) => identity.id === state.identity)
    : unresolved[0];
  const select = (taxon: string) => {
    setDetailsOpen(true);
    update({ ...state, taxon, panel: undefined, identity: undefined });
  };
  const genera = selected
    ? data.nodes.filter(
        (node) =>
          node.taxon.rank === "genus" &&
          node.identity_ids.some((id) => selected.identity_ids.includes(id)),
      )
    : [];
  const jump = (target: HTMLElement | null) => {
    target?.focus();
    target?.scrollIntoView({ block: "start" });
  };
  return (
    <div
      className={`taxonomy-workspace${state.view === "tree" && !reviewing ? " taxonomy-workspace--graph" : ""}${!detailsOpen ? " taxonomy-workspace--wide" : ""}`}
    >
      <section
        aria-label={t("taxonomyScreen.taxonomicTree")}
        className="taxonomy-browser"
        ref={browser}
        tabIndex={-1}
      >
        <div
          className="taxonomy-browser-tabs"
          role="group"
          aria-label={t("taxonomyScreen.taxonomyPresentation")}
        >
          <button
            type="button"
            aria-pressed={!reviewing}
            disabled={!data.source_available}
            onClick={() => {
              update({ ...state, panel: undefined, identity: undefined });
            }}
          >
            {state.view === "tree"
              ? t("taxonomyScreen.represented")
              : t("taxonomyScreen.classification")}{" "}
            <span>
              {data.source_available
                ? data.counts.represented - data.unresolved
                : "—"}
            </span>
          </button>
          <button
            type="button"
            aria-pressed={reviewing}
            onClick={() => {
              update({ ...state, panel: "unresolved" });
            }}
          >
            {data.source_available
              ? t("taxonomyScreen.needsReview")
              : t("taxonomyScreen.localIdentities")}{" "}
            <span>{unresolved.length}</span>
          </button>
          {onOpenRecheck && (
            <button
              type="button"
              className="taxonomy-recheck-trigger"
              onClick={onOpenRecheck}
            >
              {t("taxonomyScreen.recheckAll")}
            </button>
          )}
        </div>
        {!reviewing && state.view === "tree" ? (
          <TreeExplorer
            data={data}
            state={state}
            update={update}
            select={select}
            fullscreen={fullscreen}
            toggleFullscreen={toggleFullscreen}
            detailsOpen={detailsOpen}
            toggleDetails={() => {
              setDetailsOpen((value) => !value);
            }}
          />
        ) : !reviewing ? (
          <>
            <div className="taxonomy-list-meta">
              <span>
                {t("taxonomyScreen.representedPlacedFamilies", {
                  represented: String(data.counts.represented),
                  length: data.nodes.filter(
                    (node) => node.taxon.rank === "family",
                  ).length,
                })}
              </span>
            </div>
            <div className="taxonomy-tree-tools">
              <span>{t("taxonomyScreen.countsAreDistinctIdentities")}</span>
              <button
                type="button"
                onClick={() => {
                  setOpened(
                    new Set(
                      data.nodes.map((node) => node.taxon.source_taxon_id),
                    ),
                  );
                  setClosed(new Set());
                }}
              >
                {t("taxonomyScreen.expandAll")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpened(new Set());
                  setClosed(
                    new Set(
                      data.nodes.map((node) => node.taxon.source_taxon_id),
                    ),
                  );
                }}
              >
                {t("taxonomyScreen.collapseAll")}
              </button>
            </div>
            <div className="taxonomy-tree-scroll">
              <ul
                className="taxonomy-branches taxonomy-branches--root"
                aria-label={t("taxonomyScreen.taxonomicClassification")}
              >
                {(children.get(null) ?? []).map((node) => (
                  <Branch
                    key={node.taxon.source_taxon_id}
                    node={node}
                    children={children}
                    expanded={expanded}
                    selected={state.taxon}
                    depth={0}
                    select={select}
                    toggle={(id) => {
                      if (expanded.has(id)) {
                        setClosed(new Set(closed).add(id));
                        const next = new Set(opened);
                        next.delete(id);
                        setOpened(next);
                      } else {
                        setOpened(new Set(opened).add(id));
                        const next = new Set(closed);
                        next.delete(id);
                        setClosed(next);
                      }
                    }}
                  />
                ))}
              </ul>
              {!data.nodes.length && (
                <p className="taxonomy-empty">
                  {data.counts.represented
                    ? t("taxonomyScreen.noIdentitiesUnderTheseFilters")
                    : t("taxonomyScreen.noRepresentedIdentitiesMatchThese")}
                </p>
              )}
            </div>
            <div className="taxonomy-browser-footer">
              <span>
                {t("taxonomyScreen.unresolved", {
                  unresolved: String(data.unresolved),
                })}
              </span>
              <button
                className="button--primary"
                type="button"
                onClick={() => {
                  update({ ...state, panel: "unresolved" });
                }}
              >
                {t("taxonomyScreen.reviewLinks")}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="taxonomy-list-meta">
              <span>
                {unresolved.length}{" "}
                {data.source_available
                  ? t("taxonomyScreen.unresolvedIdentities")
                  : t("taxonomyScreen.localIdentitiesLowercase")}
              </span>
            </div>
            {data.source_available && (
              <p className="taxonomy-list-help">
                {t("taxonomyScreen.unlinkedStaleOrUnavailablePlacement")}
              </p>
            )}
            <ul
              className="taxonomy-review-list"
              aria-label={t("taxonomyScreen.unresolvedTaxonomy")}
            >
              {unresolved.map((identity) => (
                <li key={identity.id}>
                  <button
                    type="button"
                    aria-pressed={selectedIdentity?.id === identity.id}
                    onClick={() => {
                      update({
                        ...state,
                        panel: "unresolved",
                        identity: identity.id,
                      });
                    }}
                  >
                    <span>
                      <BotanicalName
                        label={identity.display_label}
                        scientificName={identity.scientific_name}
                      />
                      <span className="taxonomy-meta">
                        {identity.common_name
                          ? `${identity.common_name} · `
                          : ""}
                        {representation[identity.representation]}
                      </span>
                      <span className="taxonomy-meta">
                        {identity.unresolved_reason}
                      </span>
                    </span>
                    <span className="taxonomy-count">
                      {identity.retained_records}
                      <span className="sr-only">
                        {" "}
                        {t("taxonomyScreen.retainedRecords")}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {!unresolved.length && (
              <p className="taxonomy-empty">
                {t("taxonomyScreen.noUnresolvedIdentitiesMatchThese")}
              </p>
            )}
          </>
        )}
        <ActionButton
          variant="quiet"
          className="taxonomy-mobile-jump"
          onClick={() => {
            jump(inspector.current);
          }}
        >
          {t("taxonomyScreen.inspectSelection")}
        </ActionButton>
      </section>
      <section
        aria-label={t("taxonomyScreen.selectedTaxonDetail")}
        className="taxonomy-inspector"
        hidden={state.view === "tree" && !reviewing && !detailsOpen}
        ref={inspector}
        tabIndex={-1}
      >
        <ActionButton
          variant="quiet"
          className="taxonomy-mobile-jump"
          onClick={() => {
            jump(browser.current);
          }}
        >
          {t("taxonomyScreen.backToHierarchy")}
        </ActionButton>
        {reviewing ? (
          selectedIdentity ? (
            <IdentityReview
              key={`${selectedIdentity.id}:${String(data.source_available)}:${data.source?.version ?? ""}:${data.source?.checksum ?? ""}`}
              identity={selectedIdentity}
              state={state}
              refresh={() => {
                update({
                  ...state,
                  panel: "unresolved",
                  identity: selectedIdentity.id,
                });
                refresh();
              }}
            />
          ) : (
            <p className="taxonomy-empty">
              {state.identity
                ? t("taxonomyScreen.selectedIdentityIsNoLonger")
                : t("taxonomyScreen.selectAnIdentityToReview")}
            </p>
          )
        ) : !selected ? (
          <div className="taxonomy-empty">
            <h3>
              {state.taxon
                ? t("taxonomyScreen.selectedTaxonIsMissingOr")
                : t("taxonomyScreen.selectATaxon")}
            </h3>
            <p>{t("taxonomyScreen.inspectItsSourceClassificationAnd")}</p>
          </div>
        ) : (
          <>
            <header className="taxonomy-inspector-heading">
              <p className="eyebrow">{selected.taxon.rank}</p>
              <h3 className="taxonomy-scientific">
                {selected.taxon.scientific_name}
              </h3>
              <p className="taxonomy-meta">
                {selected.taxon.authorship ||
                  t("taxonomyScreen.authorshipNotSupplied")}
              </p>
              <span className="taxonomy-source-status">
                {t("taxonomyScreen.acceptedSourceConcept")}
              </span>
            </header>
            <dl className="taxonomy-source-facts">
              <div>
                <dt>{t("taxonomyScreen.rank")}</dt>
                <dd>{selected.taxon.rank}</dd>
              </div>
              <div>
                <dt>{t("taxonomyScreen.wfoIdentifier")}</dt>
                <dd>
                  <code>{selected.taxon.source_taxon_id}</code>
                </dd>
              </div>
              <div>
                <dt>{t("taxonomyScreen.sourceVersion")}</dt>
                <dd>{data.source?.version}</dd>
              </div>
            </dl>
            <TaxonomyKpis
              key={
                state.taxon +
                JSON.stringify([
                  state.scope,
                  state.record,
                  state.status,
                  state.media,
                  state.q,
                ])
              }
              identities={data.identities.filter((identity) =>
                selected.identity_ids.includes(identity.id),
              )}
              state={state}
            />
            <nav
              aria-label={t("taxonomyScreen.sourceClassification")}
              className="taxonomy-classification"
            >
              <h4>{t("taxonomyScreen.fullClassificationPath")}</h4>
              <ol>
                {path.map((node) => (
                  <li key={node.taxon.source_taxon_id}>
                    <button
                      type="button"
                      aria-current={
                        node.taxon.source_taxon_id === state.taxon
                          ? "location"
                          : undefined
                      }
                      onClick={() => {
                        select(node.taxon.source_taxon_id);
                      }}
                    >
                      {node.taxon.scientific_name}{" "}
                      <span>{node.taxon.rank}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
            {genera.length > 0 && (
              <details className="taxonomy-genera">
                <summary>
                  {t("taxonomyScreen.representedGenera", {
                    length: String(genera.length),
                  })}
                </summary>
                <ul>
                  {genera.map((node) => (
                    <li key={node.taxon.source_taxon_id}>
                      <button
                        type="button"
                        className="button--quiet"
                        onClick={() => {
                          select(node.taxon.source_taxon_id);
                        }}
                      >
                        {node.taxon.scientific_name}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <p className="taxonomy-meta taxonomy-boundary">
              {t("taxonomyScreen.classificationDoesNotMeasureGenetic")}
            </p>
          </>
        )}
        {state.taxon && !reviewing && (
          <button
            type="button"
            className="button--quiet taxonomy-clear"
            onClick={() => {
              select("");
            }}
          >
            {t("taxonomyScreen.clearSelectedTaxon")}
          </button>
        )}
      </section>
    </div>
  );
}

export function TaxonomyScreen() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const demoReadOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;
  const [recheckOpen, setRecheckOpen] = useState(false);
  const fullscreenHost = useRef<HTMLDivElement>(null);
  const nativeFullscreen = useRef(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenNotice, setFullscreenNotice] = useState("");
  const leaveFullscreen = useCallback(() => {
    setFullscreen(false);
    setFullscreenNotice("");
    if (
      document.fullscreenElement === fullscreenHost.current &&
      typeof document.exitFullscreen === "function"
    )
      void document.exitFullscreen().catch(() => {
        if (document.fullscreenElement === fullscreenHost.current)
          setFullscreenNotice(t("taxonomyScreen.useYourBrowserSFullscreen"));
      });
    nativeFullscreen.current = false;
  }, []);
  const toggleFullscreen = () => {
    if (fullscreen) {
      leaveFullscreen();
      return;
    }
    const host = fullscreenHost.current;
    const fallback = () => {
      if (!host?.isConnected) return;
      setFullscreen(true);
      setFullscreenNotice(
        t("taxonomyScreen.browserFullscreenUnavailableUsingA"),
      );
    };
    if (host && typeof host.requestFullscreen === "function") {
      // Open the dialog after native fullscreen so its top layer remains above the fullscreen host.
      void host
        .requestFullscreen()
        .then(() => {
          if (host.isConnected && document.fullscreenElement === host)
            setFullscreen(true);
        })
        .catch(fallback);
    } else fallback();
  };
  useEffect(() => {
    const host = fullscreenHost.current;
    const sync = () => {
      if (document.fullscreenElement === host) nativeFullscreen.current = true;
      else if (nativeFullscreen.current) {
        nativeFullscreen.current = false;
        setFullscreen(false);
        setFullscreenNotice("");
      }
    };
    document.addEventListener("fullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      if (
        document.fullscreenElement === host &&
        typeof document.exitFullscreen === "function"
      )
        void document.exitFullscreen().catch(() => {
          /* Navigation has removed the modal; native exit may already be complete. */
        });
    };
  }, []);
  const [state, setState] = useState(readState),
    [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    data?: Tree;
    error?: string;
  } | null>(null);
  const filters = useMemo(
    () => ({
      scope: state.scope,
      record: state.record,
      q: state.q,
      taxon: "",
    }),
    [state.scope, state.record, state.q],
  );
  const key = JSON.stringify(filters);
  useEffect(() => {
    const sync = () => {
      if (window.location.hash.split("?")[0] === "#/taxonomy") {
        const next = readState();
        if (next.view !== "tree") leaveFullscreen();
        setState(next);
      }
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [leaveFullscreen]);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void getTree(filters, capability, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setResult({ key, data });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || isExpectedAuthCancellation(error))
            return;
          if (error instanceof ApiError && error.status === 401)
            sessionExpired();
          else
            setResult((previous) => ({
              key,
              data: previous?.key === key ? previous.data : undefined,
              error:
                error instanceof ApiError && error.status === 409
                  ? t("taxonomyScreen.collectionExceedsTheTaxonomyLimit")
                  : t("taxonomyScreen.couldNotLoadCollectionTaxonomy"),
            }));
        });
    }, 150);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [authorized, capability, key, filters, attempt, sessionExpired]);
  const update = (next: TaxonomyState, typing = false) => {
    const hash = taxonomyHash(next);
    if (hash !== window.location.hash)
      window.history[typing ? "replaceState" : "pushState"](null, "", hash);
    setState(next);
  };
  const current = result?.key === key ? result : null,
    rawData = current?.data;
  const data = useMemo(
    () =>
      rawData
        ? facetTree(rawData, { status: state.status, media: state.media })
        : undefined,
    [rawData, state.status, state.media],
  );
  const activeFilters = [
    ...(state.scope !== "all"
      ? [
          {
            label: t("taxonomyScreen.representation"),
            value:
              scopes.find((scope) => scope.value === state.scope)?.label ??
              t("taxonomyScreen.allRepresented"),
            onRemove: () => {
              update({ ...state, scope: "all" });
            },
          },
        ]
      : []),
    ...state.record.map((category) => ({
      label: labels[category],
      value: "included",
      onRemove: () => {
        update({
          ...state,
          record: state.record.filter((item) => item !== category),
        });
      },
    })),
  ];
  for (const [key, label] of [
    ["branch", t("taxonomyScreen.hierarchyFocus")],
    ["status", t("taxonomyScreen.sourcePlacement")],
    ["media", t("taxonomyScreen.storedThumbnail")],
    ["through", t("taxonomyScreen.treeDepth")],
    ["ranks", t("taxonomyScreen.listRanks")],
    ["photos", t("taxonomyScreen.nodeThumbnails")],
  ] as const) {
    const value = state[key];
    if (value)
      activeFilters.push({
        label,
        value:
          key === "branch"
            ? (rawData?.nodes.find((n) => n.taxon.source_taxon_id === value)
                ?.taxon.scientific_name ?? value)
            : value,
        onRemove: () => {
          update({ ...state, [key]: undefined });
        },
      });
  }
  const clearFilters = () => {
    update({
      ...state,
      scope: "all",
      record: [],
      branch: undefined,
      status: undefined,
      media: undefined,
      through: undefined,
      ranks: undefined,
      photos: undefined,
      panel: undefined,
      identity: undefined,
    });
  };
  const preparingSource =
    !data?.source_available && Boolean(data?.source_preparing);
  const missingSource =
    !data?.source_available && data?.message?.includes("not installed");
  return (
    <div
      ref={fullscreenHost}
      className={`taxonomy-screen taxonomy-refined${state.view === "tree" ? " taxonomy-screen--tree" : ""}`}
    >
      <TaskDialog
        title={t("taxonomyScreen.collectionTaxonomyWorkspace")}
        modal={fullscreen}
        onClose={leaveFullscreen}
        className={`taxonomy-stage${fullscreen ? " taxonomy-stage--fullscreen" : ""}`}
      >
        <Breadcrumbs
          items={[
            { label: t("taxonomyScreen.explore"), href: "#/explore" },
            { label: t("taxonomyScreen.taxonomy") },
          ]}
        />
        <PageFrame
          eyebrow=""
          title={t("taxonomyScreen.taxonomy")}
          titleId="taxonomy-title"
          description={t(
            "taxonomyScreen.classificationOfTheBotanicalIdentities",
          )}
          directory
          tools={
            <DirectoryTools
              name={t("taxonomyScreen.taxonomy")}
              search={
                <>
                  <DirectorySearch
                    id="taxonomy-query"
                    label={t("taxonomyScreen.searchCollectionTaxonomy")}
                    placeholder={t(
                      "taxonomyScreen.searchIdentitiesGeneraFamilies",
                    )}
                    value={state.q}
                    hideLabel
                    maxLength={200}
                    onChange={(q) => {
                      update({ ...state, q }, true);
                    }}
                  />
                  {/* One toggle naming the view it opens, like List/Gallery. */}
                  <div className="taxonomy-view-switch">
                    {state.view === "tree" ? (
                      <ActionButton
                        variant="secondary"
                        icon="list"
                        onClick={() => {
                          leaveFullscreen();
                          update({ ...state, view: undefined });
                        }}
                      >
                        {t("taxonomyScreen.list")}
                      </ActionButton>
                    ) : (
                      <ActionButton
                        variant="secondary"
                        icon="taxonomy"
                        onClick={() => {
                          update({ ...state, view: "tree" });
                        }}
                      >
                        {t("taxonomyScreen.treeExplorer")}
                      </ActionButton>
                    )}
                  </div>
                </>
              }
              activeFilters={activeFilters}
              onReset={clearFilters}
              filters={
                <TaxonomyFilters data={rawData} state={state} update={update} />
              }
              actions={
                <ActionLink
                  className="button--secondary"
                  icon="search"
                  href="#/reference-catalog"
                >
                  {t("taxonomyScreen.browseCatalogue")}
                </ActionLink>
              }
            />
          }
        />
        <div className="taxonomy-source-line">
          {" "}
          <div className="taxonomy-source-summary">
            <span
              className={
                data?.source_available
                  ? "taxonomy-source-status"
                  : "taxonomy-meta"
              }
            >
              {!data
                ? t("taxonomyScreen.checkingWfoSource")
                : data.source_available
                  ? t("taxonomyScreen.wfoSourceAvailable")
                  : preparingSource
                    ? t("taxonomyScreen.wfoSourcePreparing")
                    : missingSource
                      ? t("taxonomyScreen.wfoSourceNotInstalled")
                      : t("taxonomyScreen.wfoSourceUnavailable")}
            </span>
            {data?.source && (
              <details>
                <summary>{data.source.version}</summary>
                <p>{data.source.citation}</p>
                <p>
                  {t("taxonomyScreen.snapshotChecksum")}{" "}
                  <code>{data.source.checksum}</code>
                </p>
                <a
                  href="https://zenodo.org/records/20782718"
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("taxonomyScreen.sourceRelease")}
                </a>{" "}
                ·{" "}
                <a href={data.source.license} target="_blank" rel="noreferrer">
                  {"CC0"}
                </a>
              </details>
            )}
          </div>
          <OverflowMenu
            label={t("taxonomyScreen.aboutTaxonomySearch")}
            ariaLabel={t("taxonomyScreen.aboutTaxonomySearch")}
          >
            <p>{t("taxonomyScreen.collectionSearchIsSeparateFrom")}</p>
          </OverflowMenu>
        </div>
        {fullscreenNotice && (
          <p role="status" className="taxonomy-fullscreen-notice">
            {fullscreenNotice}
          </p>
        )}
        {fullscreen &&
          (!data?.source_available || state.panel === "unresolved") && (
            <ActionButton
              variant="secondary"
              className="taxonomy-fullscreen-exit"
              icon="maximize"
              onClick={leaveFullscreen}
            >
              {t("taxonomyScreen.exitFullscreen")}
            </ActionButton>
          )}
        {state.view === "tree" && data && !data.source_available && (
          <p className="taxonomy-meta">
            {t("taxonomyScreen.theDiagramNeedsTheConfigured")}
          </p>
        )}
        {!current && (
          <LoadingRegion label={t("taxonomyScreen.loadingCollectionTaxonomy")}>
            <DirectorySkeleton view="tree" results="line" />
          </LoadingRegion>
        )}
        {current?.error && (
          <div role="alert" className="taxonomy-source-notice">
            <p>{current.error}</p>
            <ActionButton
              icon="refresh"
              variant="secondary"
              onClick={() => {
                setAttempt(attempt + 1);
              }}
            >
              {t("taxonomyScreen.retryTaxonomy")}
            </ActionButton>
          </div>
        )}
        {data && (
          <>
            <p className="sr-only" role="status">
              {t("taxonomyScreen.representedIdentitiesUnresolvedTaxonomy", {
                represented: data.counts.represented,
                unresolved: String(data.unresolved),
              })}
            </p>
            {!data.source_available && (
              <div className="taxonomy-source-notice">
                <p>
                  <strong>
                    {preparingSource
                      ? t("taxonomyScreen.referenceDataIsBeingPrepared")
                      : missingSource
                        ? t("taxonomyScreen.theOptionalWfoSourceIs")
                        : t("taxonomyScreen.taxonomySourceError")}
                  </strong>{" "}
                  {preparingSource ? null : data.message}{" "}
                  {t("taxonomyScreen.localIdentitiesAndRetainedConfirmation")}
                </p>
                <ActionButton
                  icon="refresh"
                  variant="quiet"
                  onClick={() => {
                    setAttempt(attempt + 1);
                  }}
                >
                  {t("taxonomyScreen.retrySource")}
                </ActionButton>
                <span className="taxonomy-meta">
                  {preparingSource
                    ? t(
                        "taxonomyScreen.retryChecksWhetherBackgroundPreparation",
                      )
                    : t("taxonomyScreen.retryRechecksTheConfiguredSource")}
                </span>
              </div>
            )}
            <CollectionTree
              data={data}
              state={state}
              update={update}
              fullscreen={fullscreen}
              toggleFullscreen={toggleFullscreen}
              onOpenRecheck={
                demoReadOnly
                  ? undefined
                  : () => {
                      setRecheckOpen(true);
                    }
              }
              refresh={() => {
                setAttempt((value) => value + 1);
              }}
            />
          </>
        )}
      </TaskDialog>
      {recheckOpen && !demoReadOnly && (
        <TaxonomyRecheckDialog
          scope="represented"
          onClose={() => {
            setRecheckOpen(false);
          }}
          onApplied={() => {
            setAttempt((value) => value + 1);
          }}
        />
      )}
    </div>
  );
}
