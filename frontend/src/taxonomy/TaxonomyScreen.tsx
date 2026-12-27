import { DirectorySkeleton, LoadingRegion } from "../components/async/Skeleton";
import { PageFrame } from "../components/PageFrame";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import {
  getBotanicalIdentity,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { ActionButton, ActionLink, IconButton } from "../components/Action";
import { Breadcrumbs } from "../components/CollectionUI";
import { BottomSheet } from "../components/BottomSheet";
import { DirectoryTools } from "../components/DirectoryTools";
import { Icon } from "../components/Icon";
import { BotanicalName, DirectorySearch } from "../components/ReferenceUI";
import { getTree, type Tree, type Node, type Identity } from "./api";
import { IdentityTaxonomyPanel } from "./IdentityTaxonomyPanel";
import { TreeExplorer } from "./TreeExplorer";

import { TaxonDetails } from "./TaxonDetails";
import { TAXONOMY_LEVELS_HASH } from "./taxaApi";
import { TaxonomyCover } from "./TaxonomyCover";
import {
  ancestry,
  branchIds,
  displayNodes,
  graphIndex,
  GRAPH_LIMIT,
  initialExpansion,
  isItalicRank,
  isSpeciesRank,
  reachable,
  type GraphIndex,
} from "./graph";
import { TaxonomyFilters } from "./TaxonomyFilters";
import { TaxonomyRecheckDialog } from "./TaxonomyRecheckDialog";
import { facetTree } from "./facets";
import { TaskDialog } from "../components/TaskDialog";
import { usePhoneWidth } from "../components/usePhoneWidth";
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

function Branch({
  node,
  children,
  expanded,
  selected,
  covers,
  toggle,
  select,
  depth,
}: {
  node: Node;
  children: Map<string | null, Node[]>;
  covers: Map<string, Identity>;
  expanded: Set<string>;
  selected: string;
  toggle: (id: string) => void;
  select: (id: string) => void;
  depth: number;
}) {
  const id = node.taxon.source_taxon_id,
    descendants = children.get(id) ?? [],
    open = expanded.has(id),
    cover = covers.get(id);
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
          {cover && (
            <TaxonomyCover identity={cover} representative decorative />
          )}
          <span
            className={
              isItalicRank(node.taxon.rank) ? "taxonomy-scientific" : undefined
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
              covers={covers}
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
  sheetOpen,
  setSheetOpen,
}: {
  data: Tree;
  state: TaxonomyState;
  update: (next: TaxonomyState, typing?: boolean) => void;
  refresh: () => void;
  fullscreen: boolean;
  toggleFullscreen: () => void;
  /** Phone details; the page keeps this, because a new search mounts the tree again. */
  sheetOpen: boolean;
  setSheetOpen: (open: boolean) => void;
}) {
  const allRanks = state.ranks === "all";
  const phone = usePhoneWidth();
  const tree = state.view === "tree";
  // Closing the panel clears the selection; any selection, also from Back, shows it again.
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [closed, setClosed] = useState<Set<string>>(new Set()),
    [opened, setOpened] = useState<Set<string>>(new Set());
  const inspector = useRef<HTMLElement>(null),
    browser = useRef<HTMLElement>(null);
  const sourceIndex = useMemo(() => graphIndex(data.nodes), [data]);
  const index = useMemo(
    () =>
      graphIndex(
        displayNodes(data.nodes, allRanks, [state.taxon, state.branch]),
      ),
    [data, allRanks, state.taxon, state.branch],
  );
  const children = useMemo(() => {
    const focused = branchIds(index, state.branch);
    const result = new Map<string | null, Node[]>();
    for (const [parent, ids] of index.children)
      result.set(
        parent,
        ids.flatMap((id) => {
          const node = index.nodes.get(id);
          return node && (!focused.size || focused.has(id)) ? [node] : [];
        }),
      );
    return result;
  }, [index, state.branch]);
  const covers = useMemo(() => {
    const result = new Map<string, Identity>();
    if (state.photos === "hide") return result;
    const identities = new Map(data.identities.map((row) => [row.id, row]));
    for (const node of data.nodes) {
      if (!isSpeciesRank(node.taxon.rank)) continue;
      const id = node.identity_ids
        .filter((item) => identities.get(item)?.cover)
        .sort()[0];
      const identity = id ? identities.get(id) : undefined;
      if (identity) result.set(node.taxon.source_taxon_id, identity);
    }
    return result;
  }, [data, state.photos]);
  const expanded = tree
    ? initialExpansion(index)
    : new Set(
        [...index.nodes.values()]
          .filter(
            ({ taxon }) =>
              taxon.rank !== "order" &&
              taxon.rank !== "genus" &&
              !isSpeciesRank(taxon.rank),
          )
          .map((node) => node.taxon.source_taxon_id),
      );
  for (const id of [
    ...opened,
    ...ancestry(index, state.taxon).slice(0, -1),
    ...ancestry(index, state.branch ?? ""),
  ])
    expanded.add(id);
  for (const id of closed) expanded.delete(id);
  const toggle = (id: string) => {
    const nextOpened = new Set(opened),
      nextClosed = new Set(closed);
    if (expanded.has(id)) {
      nextClosed.add(id);
      nextOpened.delete(id);
    } else {
      nextOpened.add(id);
      nextClosed.delete(id);
    }
    setOpened(nextOpened);
    setClosed(nextClosed);
  };
  const expandAll = () => {
    // The diagram draws a bounded number of taxa, so a large one opens one level at a time.
    setOpened(
      new Set(
        tree && index.nodes.size > GRAPH_LIMIT
          ? reachable(index, expanded)
          : index.nodes.keys(),
      ),
    );
    setClosed(new Set());
  };
  const collapseAll = () => {
    setOpened(new Set());
    setClosed(new Set(index.nodes.keys()));
  };
  const focusBranch = (id: string) => {
    setClosed(new Set());
    if (id) setOpened(new Set(opened).add(id));
    setSheetOpen(false);
    update({
      ...state,
      branch: id || undefined,
      through: undefined,
      taxon: id || state.taxon,
    });
  };
  const selected = index.nodes.get(state.taxon);
  const nodePath = (from: GraphIndex) =>
    ancestry(from, state.taxon).flatMap((id) => from.nodes.get(id) ?? []);
  const unresolved = data.identities.filter(
    (identity) => !identity.classification_ids?.length,
  );
  const reviewing = state.panel === "unresolved" || !data.source_available;
  const selectedIdentity = state.identity
    ? data.identities.find((identity) => identity.id === state.identity)
    : unresolved[0];
  const select = (taxon: string) => {
    setDetailsOpen(true);
    setSheetOpen(phone);
    // A taxon chosen from the path may sit in a collapsed branch: open the way to it.
    const above = ancestry(index, taxon).slice(0, -1);
    setClosed(new Set([...closed].filter((id) => !above.includes(id))));
    update({ ...state, taxon, panel: undefined, identity: undefined });
  };
  const closeDetails = () => {
    setDetailsOpen(false);
    update({ ...state, taxon: "" });
    browser.current?.focus();
  };
  const missingSelection =
    state.taxon && !selected
      ? t("taxonomyScreen.selectedTaxonIsMissingOr")
      : undefined;
  const showDetails =
    !reviewing && !phone && (detailsOpen || Boolean(state.taxon));
  const details = (
    <TaxonDetails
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
      selected={selected}
      identities={data.identities.filter((identity) =>
        selected
          ? selected.identity_ids.includes(identity.id)
          : identity.classification_ids?.length,
      )}
      path={nodePath(index)}
      sourcePath={nodePath(sourceIndex)}
      source={data.source}
      state={state}
      select={select}
      focusBranch={focusBranch}
    />
  );
  const treeTools = !reviewing && index.nodes.size > 0 && (
    <div className="taxonomy-tree-tools">
      <button type="button" onClick={expandAll}>
        {t("taxonomyScreen.expandAll")}
      </button>
      <button type="button" onClick={collapseAll}>
        {t("taxonomyScreen.collapseAll")}
      </button>
    </div>
  );
  const jump = (target: HTMLElement | null) => {
    target?.focus();
    target?.scrollIntoView({ block: "start" });
  };
  return (
    <div
      className={`taxonomy-workspace${reviewing ? "" : " taxonomy-workspace--explore"}${reviewing || showDetails ? "" : " taxonomy-workspace--wide"}`}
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
            {t("taxonomyScreen.classified")}{" "}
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
          {!phone && treeTools}
        </div>
        {!reviewing && phone && missingSelection && (
          <p role="status" className="taxonomy-list-help">
            {missingSelection}
          </p>
        )}
        {!reviewing && tree ? (
          <TreeExplorer
            index={index}
            covers={covers}
            state={state}
            expanded={expanded}
            toggle={toggle}
            select={select}
            reveal={focusBranch}
            fullscreen={fullscreen}
            toggleFullscreen={toggleFullscreen}
          />
        ) : !reviewing ? (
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
                  covers={covers}
                  toggle={toggle}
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
        {phone && treeTools}
        {!reviewing && (
          <p className="taxonomy-browser-footer">
            {t("taxonomyScreen.summary", {
              identities: data.counts.represented - data.unresolved,
              families: data.nodes.filter(
                (node) => node.taxon.rank === "family",
              ).length,
              version: data.source?.version ?? "",
            })}
          </p>
        )}
        {reviewing && (
          <ActionButton
            variant="quiet"
            className="taxonomy-mobile-jump"
            onClick={() => {
              jump(inspector.current);
            }}
          >
            {t("taxonomyScreen.inspectSelection")}
          </ActionButton>
        )}
      </section>
      {(reviewing || showDetails) && (
        <section
          aria-label={t("taxonomyScreen.selectedTaxonDetail")}
          className="taxonomy-inspector"
          ref={inspector}
          tabIndex={-1}
        >
          {reviewing && (
            <ActionButton
              variant="quiet"
              className="taxonomy-mobile-jump"
              onClick={() => {
                jump(browser.current);
              }}
            >
              {t("taxonomyScreen.backToHierarchy")}
            </ActionButton>
          )}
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
          ) : (
            <>
              <header className="taxonomy-inspector-heading taxon-heading">
                <div>
                  {selected && <p className="eyebrow">{selected.taxon.rank}</p>}
                  <h3
                    className={
                      selected && isItalicRank(selected.taxon.rank)
                        ? "taxonomy-scientific"
                        : undefined
                    }
                  >
                    {selected?.taxon.scientific_name ??
                      t("taxonDetails.inYourCollection")}
                  </h3>
                </div>
                <IconButton
                  icon="close"
                  className="button--quiet"
                  label={t("taxonomyScreen.closeDetails")}
                  tooltip={t("taxonomyScreen.closeDetails")}
                  onClick={closeDetails}
                />
              </header>
              {missingSelection ? (
                <p role="status">{missingSelection}</p>
              ) : (
                details
              )}
            </>
          )}
        </section>
      )}
      {phone && sheetOpen && !reviewing && selected && (
        <BottomSheet
          title={selected.taxon.scientific_name}
          className="taxon-sheet"
          fallbackFocusTo={browser}
          onClose={() => {
            setSheetOpen(false);
          }}
        >
          <p className="eyebrow">{selected.taxon.rank}</p>
          {details}
        </BottomSheet>
      )}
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
  const [sheetOpen, setSheetOpen] = useState(Boolean(state.taxon));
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
        if (next.taxon !== state.taxon) setSheetOpen(Boolean(next.taxon));
        setState(next);
      }
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [leaveFullscreen, state.taxon]);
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
    <div ref={fullscreenHost} className="taxonomy-screen taxonomy-refined">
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
                        {t("taxonomyScreen.tree")}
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
                <OverflowMenu popoverClassName="taxonomy-menu">
                  {!demoReadOnly && (
                    <ActionButton
                      variant="quiet"
                      icon="refresh"
                      onClick={() => {
                        setRecheckOpen(true);
                      }}
                    >
                      {t("taxonomyScreen.recheckAll")}
                    </ActionButton>
                  )}
                  <ActionLink
                    variant="quiet"
                    icon="search"
                    href="#/reference-catalog"
                  >
                    {t("taxonomyScreen.browseCatalogue")}
                  </ActionLink>
                  <ActionLink
                    variant="quiet"
                    icon="document"
                    href={TAXONOMY_LEVELS_HASH}
                  >
                    {t("taxonomyScreen.howTheLevelsWork")}
                  </ActionLink>
                  <div className="taxonomy-menu__about">
                    <p>{t("taxonomyScreen.aboutClassification")}</p>
                    {data?.source && (
                      <>
                        <p>{data.source.citation}</p>
                        <p>
                          <a
                            href="https://zenodo.org/records/20782718"
                            target="_blank"
                            rel="noreferrer"
                          >
                            {t("taxonomyScreen.sourceRelease")}
                          </a>{" "}
                          ·{" "}
                          <a
                            href={data.source.license}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {"CC0"}
                          </a>
                        </p>
                        <p>
                          {t("taxonomyScreen.snapshotChecksum")}{" "}
                          <code>{data.source.checksum}</code>
                        </p>
                      </>
                    )}
                  </div>
                </OverflowMenu>
              }
            />
          }
        />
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
              sheetOpen={sheetOpen}
              setSheetOpen={setSheetOpen}
              toggleFullscreen={toggleFullscreen}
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
