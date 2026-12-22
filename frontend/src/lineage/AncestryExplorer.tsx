import { PageFrame } from "../components/PageFrame";
import { FullscreenStage } from "../components/FullscreenStage";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import type { components } from "../api/schema";
import { ApiError, isExpectedAuthCancellation, requestJson } from "../auth/api";
import { useAuth } from "../auth/context";
import { InfoDisclosure } from "../components/ContextualHelp";
import { DetailEmptyState } from "../components/DetailEmptyState";
import { Breadcrumbs } from "../components/Breadcrumbs";

import { LifecycleStatus } from "../components/WorkspaceUI";
import { formatPartialDate } from "../events/eventData";
import {
  ancestryHref,
  lineageFallbackLabels,
  lineageKindLabels,
  lineageVerbs,
  recordHref,
} from "./useRecordedLineage";
import "./ancestry-explorer.css";
import { getT } from "../i18n";
import { lineageCatalog } from "../i18n/catalogs/lineage";
const t = getT(lineageCatalog);

type AncestryResponse = components["schemas"]["AncestryResponse"];
type AncestryNode = components["schemas"]["AncestryNode"];
type AncestryChildren = components["schemas"]["AncestryChildren"];
export type AncestryKind = AncestryNode["record"]["kind"];

const PAGE = 25;

const originLabels: Record<NonNullable<AncestryNode["origin"]>, string> = {
  purchased: t("ancestryExplorer.purchased"),
  purchased_fruit: t("ancestryExplorer.fromPurchasedFruit"),
  self_collected: t("ancestryExplorer.selfCollected"),
  collection_produced: t("ancestryExplorer.producedFromMyCollection"),
  gift_exchange: t("ancestryExplorer.giftExchange"),
  other: t("ancestryExplorer.otherOrigin"),
  unknown: t("ancestryExplorer.unknownOrigin"),
};

function nameOf(node: AncestryNode) {
  return node.record.label ?? lineageFallbackLabels[node.record.kind];
}

function childrenPath(node: AncestryNode, offset: number) {
  return `/api/v1/lineage/${node.record.kind}/${node.record.id}/children?offset=${String(offset)}&limit=${String(PAGE)}`;
}

/**
 * How the oldest recorded record entered the collection. Nothing beyond it is recorded, so
 * the explorer states that instead of implying a parent.
 */
export function OriginNote({
  node,
}: {
  node: Pick<AncestryNode, "record" | "origin">;
}) {
  const { origin } = node;
  let text: string;
  if (origin === "collection_produced")
    text =
      node.record.kind === "seed_lot"
        ? t("ancestryExplorer.producedInTheCollectionBut")
        : t("ancestryExplorer.producedInTheCollectionButIts");
  else if (!origin || origin === "unknown")
    text = t("ancestryExplorer.originNotRecordedNoEarlier");
  else
    text = t("ancestryExplorer.independentlyAcquiredNoEarlierCollection", {
      value: originLabels[origin],
    });
  return <p className="ancestry-origin">{text}</p>;
}

/** The evidence that owns the edge from this record's recorded source to it. */
export function Evidence({
  node,
  parentKind,
}: {
  node: AncestryNode;
  parentKind?: AncestryKind;
}) {
  const conversion = node.harvest_conversion;
  if (conversion)
    return (
      <p className="ancestry-evidence">
        {conversion.status === "reversed"
          ? t("ancestryExplorer.reversedHarvestConversion")
          : t("ancestryExplorer.harvestConversion")}{" "}
        {t("ancestryExplorer.from")}{" "}
        <a href={`#/harvests/${conversion.harvest_id}`}>
          {conversion.harvest_label ?? t("ancestryExplorer.unlabelledHarvest")}
        </a>
        {" · "}
        {conversion.harvested_on
          ? formatPartialDate(conversion.harvested_on)
          : t("ancestryExplorer.harvestDateNotRecorded")}
      </p>
    );
  if (!parentKind) return null;
  const owner = lineageKindLabels[node.record.kind].toLowerCase();
  const what =
    node.record.kind === "seed_lot"
      ? t("ancestryExplorer.producer")
      : parentKind === "plant_group" && node.record.kind === "plant"
        ? t("ancestryExplorer.extraction")
        : t("ancestryExplorer.source");
  return (
    <p className="ancestry-evidence">
      {t("ancestryExplorer.recordedOnThis", { what, owner })}
    </p>
  );
}

function NodeCard({
  node,
  generation,
  parentKind,
  current = false,
  linkRef,
}: {
  node: AncestryNode;
  generation: number;
  parentKind?: AncestryKind;
  current?: boolean;
  linkRef?: (element: HTMLAnchorElement | null) => void;
}) {
  const { record } = node;
  return (
    <article
      className="ancestry-node"
      data-kind={record.kind}
      aria-current={current ? "true" : undefined}
    >
      <p className="ancestry-node__meta">
        <span>
          {current ? t("ancestryExplorer.this") : ""}
          {lineageKindLabels[record.kind]}
        </span>
        <span>
          {t("ancestryExplorer.generation", { generation: String(generation) })}
        </span>
      </p>
      <a
        className="ancestry-node__name"
        href={recordHref(record.kind, record.id)}
        ref={linkRef}
      >
        {nameOf(node)}
      </a>
      <p className="ancestry-node__facts">
        <LifecycleStatus state={record.lifecycle} />
        {"botanical_identity" in record && (
          <span>{record.botanical_identity.display_label}</span>
        )}
      </p>
      <Evidence node={node} parentKind={parentKind} />
      {!current && (
        <a
          className="ancestry-node__focus"
          href={ancestryHref(record.kind, record.id)}
          aria-label={t("ancestryExplorer.exploreAncestryFrom", {
            nameOf: nameOf(node),
          })}
        >
          {t("ancestryExplorer.exploreFromHere")}
        </a>
      )}
    </article>
  );
}

function Verb({ from, to }: { from: AncestryKind; to: AncestryKind }) {
  const verb = lineageVerbs[`${from}>${to}`];
  return verb ? <span className="ancestry-verb">{verb}</span> : null;
}

/** A recorded production step starts the next material generation. */
const nextGeneration = (generation: number, kind: AncestryKind) =>
  kind === "seed_lot" ? generation + 1 : generation;

type Load =
  | { status: "idle" | "loading" | "error" }
  | { status: "ready"; value: AncestryChildren };

/** One page-bounded level of recorded descendants; further levels load on request. */
function Descendants({
  parent,
  initial,
  generation,
}: {
  parent: AncestryNode;
  initial: AncestryChildren;
  generation: number;
}) {
  const { capability, sessionExpired } = useAuth();
  const [items, setItems] = useState(initial.items);
  const [total, setTotal] = useState(initial.total);
  const [more, setMore] = useState<"idle" | "loading" | "error">("idle");
  const firstNew = useRef<string | null>(null);
  const links = useRef(new Map<string, HTMLAnchorElement>());
  useEffect(() => {
    if (firstNew.current) links.current.get(firstNew.current)?.focus();
    firstNew.current = null;
  }, [items]);
  async function loadMore() {
    setMore("loading");
    try {
      const page = await requestJson<AncestryChildren>(
        childrenPath(parent, items.length),
        { capability },
      );
      // Offset pages can overlap if records were added meanwhile; keep each record once.
      const seen = new Set(
        items.map((item) => `${item.record.kind}:${item.record.id}`),
      );
      const added = page.items.filter(
        (item) => !seen.has(`${item.record.kind}:${item.record.id}`),
      );
      firstNew.current = added[0]?.record.id ?? null;
      setItems((current) => [...current, ...added]);
      setTotal(page.total);
      setMore("idle");
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setMore("idle");
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        setMore("idle");
        return;
      }
      setMore("error");
    }
  }
  const remaining = total - items.length;
  return (
    <>
      <ul className="ancestry-tree">
        {items.map((node) => (
          <DescendantItem
            key={`${node.record.kind}:${node.record.id}`}
            node={node}
            parentKind={parent.record.kind}
            generation={nextGeneration(generation, node.record.kind)}
            linkRef={(element) => {
              if (element) links.current.set(node.record.id, element);
              else links.current.delete(node.record.id);
            }}
          />
        ))}
      </ul>
      {remaining > 0 && (
        <div className="ancestry-more">
          <button
            type="button"
            className="button--secondary"
            disabled={more === "loading"}
            onClick={() => {
              void loadMore();
            }}
          >
            {more === "loading"
              ? t("ancestryExplorer.loading")
              : remaining <= PAGE
                ? t("ancestryExplorer.showMore", {
                    remaining: String(remaining),
                  })
                : t("ancestryExplorer.showMoreOfRemaining", {
                    PAGE: String(PAGE),
                    remaining: String(remaining),
                  })}
          </button>
          {more === "error" && (
            <span role="alert">
              {t("ancestryExplorer.descendantsCouldNotBeLoaded")}
            </span>
          )}
        </div>
      )}
    </>
  );
}

function DescendantItem({
  node,
  parentKind,
  generation,
  linkRef,
}: {
  node: AncestryNode;
  parentKind: AncestryKind;
  generation: number;
  linkRef: (element: HTMLAnchorElement | null) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [open, setOpen] = useState(false);
  const [load, setLoad] = useState<Load>({ status: "idle" });
  const panelId = useId();
  const count = node.descendant_count;
  useEffect(() => {
    if (!authorized || !open || load.status !== "loading") return;
    const controller = new AbortController();
    requestJson<AncestryChildren>(childrenPath(node, 0), {
      capability,
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) setLoad({ status: "ready", value });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
          return;
        }
        setLoad({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, open, load.status, node, sessionExpired]);
  return (
    <li>
      <Verb from={parentKind} to={node.record.kind} />
      <NodeCard
        node={node}
        generation={generation}
        parentKind={parentKind}
        linkRef={linkRef}
      />
      {count > 0 && (
        <button
          type="button"
          className="button--quiet ancestry-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            setOpen(!open);
            if (!open && load.status !== "ready")
              setLoad({ status: "loading" });
          }}
        >
          {open
            ? t("ancestryExplorer.hideRecordedDescendants", { count })
            : t("ancestryExplorer.showRecordedDescendants", { count })}{" "}
          <span className="sr-only">
            {t("ancestryExplorer.of", { nameOf: nameOf(node) })}
          </span>
        </button>
      )}
      {count > 0 && (
        // Hidden, not unmounted, so collapsing keeps loaded pages and nested expansions.
        <div id={panelId} hidden={!open}>
          {load.status === "loading" && (
            <p role="status">{t("ancestryExplorer.loadingDescendants")}</p>
          )}
          {load.status === "error" && (
            <p className="notice notice--error" role="alert">
              {t("ancestryExplorer.descendantsCouldNotBeLoaded")}{" "}
              <button
                type="button"
                className="button--quiet"
                onClick={() => {
                  setLoad({ status: "loading" });
                }}
              >
                {t("ancestryExplorer.retry")}
              </button>
            </p>
          )}
          {load.status === "ready" && (
            <Descendants
              parent={node}
              initial={load.value}
              generation={generation}
            />
          )}
        </div>
      )}
    </li>
  );
}

type State =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "error" }
  | { status: "ready"; value: AncestryResponse };

/**
 * Material ancestry centred on one record: its explicit recorded upstream chain, then its
 * recorded descendants, expanded progressively. Nothing is inferred from shared identity,
 * Location, taxonomy or photographs. This is not taxonomy or phylogeny.
 */
export function AncestryExplorer({
  kind,
  id,
}: {
  kind: AncestryKind;
  id: string;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const titleId = useId();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    if (!authorized) return;
    // App keys this page by record, so a new focus always mounts in its loading state.
    const controller = new AbortController();
    requestJson<AncestryResponse>(
      `/api/v1/lineage/${kind}/${id}?limit=${String(PAGE)}`,
      { capability, signal: controller.signal },
    )
      .then((value) => {
        if (!controller.signal.aborted) setState({ status: "ready", value });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
          return;
        }
        setState({
          status:
            error instanceof ApiError && [404, 422].includes(error.status)
              ? "missing"
              : "error",
        });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, kind, id, attempt, sessionExpired]);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  if (state.status !== "ready")
    return (
      <section className="ancestry-explorer" aria-labelledby={titleId}>
        <PageFrame
          eyebrow={t("ancestryExplorer.materialAncestry")}
          title={t("ancestryExplorer.ancestry", {
            value: lineageKindLabels[kind],
          })}
          titleId={titleId}
        />
        {state.status === "loading" && (
          <p role="status">{t("ancestryExplorer.loadingRecordedAncestry")}</p>
        )}
        {state.status === "missing" && (
          <DetailEmptyState>
            {t("ancestryExplorer.thisRecordWasNotFound")}
          </DetailEmptyState>
        )}
        {state.status === "error" && (
          <div className="notice notice--error" role="alert">
            <p>{t("ancestryExplorer.florabaseCouldNotLoadRecorded")}</p>
            <button type="button" onClick={retry}>
              {t("ancestryExplorer.retryAncestry")}
            </button>
          </div>
        )}
      </section>
    );

  const { focus, ancestors, children } = state.value;
  // The API walks nearest-first; material flows oldest-first.
  const chain = [...ancestors].reverse();
  const oldest = chain[0] ?? focus;
  const generations: number[] = [];
  [...chain, focus].forEach((node, index) => {
    generations.push(
      index === 0
        ? 1
        : nextGeneration(generations[index - 1], node.record.kind),
    );
  });
  const focusGeneration = generations[chain.length];
  return (
    <section className="ancestry-explorer" aria-labelledby={titleId}>
      <Breadcrumbs
        items={[
          { label: t("ancestryExplorer.explore"), href: "#/explore" },
          { label: t("ancestryExplorer.lineage"), href: "#/lineage" },
          { label: nameOf(focus) },
        ]}
      />
      <PageFrame
        eyebrow=""
        title={nameOf(focus)}
        titleId={titleId}
        titleClassName="scientific-name"
        description={t("ancestryExplorer.recordedMaterialRelationshipsOnly", {
          value: lineageKindLabels[focus.record.kind],
        })}
        actions={
          <a
            className="button-link button--secondary"
            href={recordHref(focus.record.kind, focus.record.id)}
          >
            {t("ancestryExplorer.open", {
              lowerCase: lineageKindLabels[focus.record.kind].toLowerCase(),
            })}
          </a>
        }
      />
      <InfoDisclosure label={t("ancestryExplorer.howAncestryIsRecorded")}>
        <p>{t("ancestryExplorer.onlyExplicitCollectionRecordsAre")}</p>
      </InfoDisclosure>

      <section
        className="ancestry-section"
        aria-labelledby={`${titleId}-origin`}
      >
        <h3 id={`${titleId}-origin`}>{t("ancestryExplorer.recordedOrigin")}</h3>
        <OriginNote node={oldest} />
        <ol
          className="ancestry-chain"
          aria-label={t("ancestryExplorer.recordedUpstreamPath")}
        >
          {chain.map((node, index) => (
            <li key={`${node.record.kind}:${node.record.id}`}>
              {index > 0 && (
                <Verb
                  from={chain[index - 1].record.kind}
                  to={node.record.kind}
                />
              )}
              <NodeCard
                node={node}
                generation={generations[index]}
                parentKind={chain[index - 1]?.record.kind}
              />
            </li>
          ))}
          <li>
            {chain.length > 0 && (
              <Verb
                from={chain[chain.length - 1].record.kind}
                to={focus.record.kind}
              />
            )}
            <NodeCard
              node={focus}
              generation={focusGeneration}
              parentKind={chain[chain.length - 1]?.record.kind}
              current
            />
          </li>
        </ol>
      </section>

      <FullscreenStage
        className="ancestry-section"
        titleId={`${titleId}-descendants`}
        title={t("ancestryExplorer.recordedDescendants")}
        label={t("ancestryExplorer.recordedDescendantsLowercase")}
      >
        {children.total === 0 ? (
          <DetailEmptyState>
            {t("ancestryExplorer.noRecordedDescendants")}
          </DetailEmptyState>
        ) : (
          <Descendants
            parent={focus}
            initial={children}
            generation={focusGeneration}
          />
        )}
      </FullscreenStage>
    </section>
  );
}
