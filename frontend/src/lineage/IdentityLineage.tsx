import { PageFrame } from "../components/PageFrame";
import { FullscreenStage } from "../components/FullscreenStage";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { ApiError, isExpectedAuthCancellation, requestJson } from "../auth/api";
import { useAuth } from "../auth/context";
import { InfoDisclosure } from "../components/ContextualHelp";
import { DetailEmptyState } from "../components/DetailEmptyState";
import { Breadcrumbs } from "../components/Breadcrumbs";

import { LifecycleStatus } from "../components/WorkspaceUI";
import { Icon, type IconName } from "../components/Icon";
import { usePhoneWidth } from "../components/usePhoneWidth";
import { useProtectedImage } from "../photos/useProtectedImage";
import { Evidence, OriginNote } from "./AncestryExplorer";
import {
  buildForest,
  nodeKey,
  recordedLines,
  type GraphNode,
  type IdentityLineageGraph,
  type LineageForest,
  type LineItem,
  type RecordedLine,
  type RecordedParent,
} from "./identityForest";
import {
  ancestryHref,
  lineageFallbackLabels,
  lineageKindLabels,
  lineageVerbs,
  recordHref,
} from "./useRecordedLineage";
import "./ancestry-explorer.css";
import "../maps/maps.css";
import "./identity-lineage.css";
import { getT } from "../i18n";
import { lineageCatalog } from "../i18n/catalogs/lineage";
const t = getT(lineageCatalog);

const nameOf = (node: GraphNode) =>
  node.record.label ?? lineageFallbackLabels[node.record.kind];

const kindIcons: Record<GraphNode["record"]["kind"], IconName> = {
  seed_lot: "seed",
  sowing: "sprout",
  plant: "plant",
  plant_group: "layers",
  vegetative_lot: "cutting",
  propagation_attempt: "sprout",
};

/** Lifecycles that need no word under a node: the item is simply there or went on as planned. */
const quietLifecycles = new Set(["active", "completed", "available"]);
const statusWord = (node: GraphNode) => {
  const { lifecycle } = node.record;
  return lifecycle.charAt(0).toUpperCase() + lifecycle.slice(1);
};

/** Decorative: the control that holds it names the record and says when it is a species photo. */
function NodePhoto({ node }: { node: GraphNode }) {
  const [target, media] = useProtectedImage({
    rawUrl: node.photo?.thumbnail_url,
  });
  return (
    <span ref={target} className="lineage-photo" aria-hidden="true">
      {media.src ? (
        <img src={media.src} alt="" decoding="async" />
      ) : (
        <Icon name={kindIcons[node.record.kind]} />
      )}
    </span>
  );
}

interface TreeProps {
  selectedKey: string;
  select: (key: string) => void;
  parentCount: (node: GraphNode) => number;
}

function TreeNode({
  node,
  reference = false,
  selectedKey,
  select,
  parentCount,
}: TreeProps & { node: GraphNode; reference?: boolean }) {
  const key = nodeKey(node);
  const parents = parentCount(node);
  const words = [
    ...(reference ? [t("identityLineage.alsoShown")] : []),
    ...(quietLifecycles.has(node.record.lifecycle) ? [] : [statusWord(node)]),
    ...(node.in_identity ? [] : [t("identityLineage.outsideThisIdentity")]),
    ...(parents > 1
      ? [t("identityLineage.parentCount", { count: parents })]
      : []),
  ];
  const label = [
    nameOf(node),
    lineageKindLabels[node.record.kind],
    ...words,
    ...(node.photo?.source === "identity_cover"
      ? [t("identityLineage.speciesPhoto")]
      : []),
  ].join(", ");
  return (
    <button
      type="button"
      className="lineage-node"
      data-kind={node.record.kind}
      data-outside={node.in_identity ? undefined : "true"}
      data-reference={reference ? "true" : undefined}
      aria-pressed={key === selectedKey}
      aria-label={label}
      title={nameOf(node)}
      onClick={() => {
        select(key);
      }}
    >
      <span className="lineage-node__picture">
        <NodePhoto node={node} />
        <span className="lineage-node__kind" aria-hidden="true">
          <Icon name={kindIcons[node.record.kind]} />
        </span>
      </span>
      <span className="lineage-node__text">
        <span className="lineage-node__name">{nameOf(node)}</span>
        {words.length > 0 && (
          <span className="lineage-node__words">{words.join(" · ")}</span>
        )}
      </span>
    </button>
  );
}

function Branch({ item, ...tree }: TreeProps & { item: LineItem }) {
  return (
    <li>
      <TreeNode node={item.node} reference={item.reference} {...tree} />
      {item.children.length > 0 && (
        <ul>
          {item.children.map((child) => (
            <Branch key={nodeKey(child.node)} item={child} {...tree} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** The seed parent alone reads as "produced this"; roles are named once pollen is recorded. */
function relationship(parent: GraphNode, child: GraphNode, roles: string[]) {
  if (roles.includes("pollen"))
    return roles.includes("seed")
      ? t("identityLineage.seedAndPollenParent")
      : t("identityLineage.pollenParent");
  return t("identityLineage.verbThis", {
    verb: lineageVerbs[`${parent.record.kind}>${child.record.kind}`] ?? "",
  });
}

function SelectedRecord({
  node,
  parents,
  select,
}: {
  node: GraphNode;
  parents: RecordedParent[];
  select: (key: string) => void;
}) {
  const { record } = node;
  const name = nameOf(node);
  return (
    <section
      className="lineage-selected"
      aria-label={t("identityLineage.selectedItem")}
    >
      <NodePhoto node={node} />
      <div className="lineage-selected__facts" aria-live="polite">
        <p className="lineage-selected__title">
          <strong>{name}</strong>
          <span>{lineageKindLabels[record.kind]}</span>
          <LifecycleStatus state={record.lifecycle} />
          {!node.in_identity && (
            <span>
              {t("identityLineage.outsideThisIdentity")}
              {"botanical_identity" in record &&
                `: ${record.botanical_identity.display_label}`}
            </span>
          )}
          {node.photo?.source === "identity_cover" && (
            <span>{t("identityLineage.speciesPhoto")}</span>
          )}
        </p>
        {parents.length === 0 ? (
          node.in_identity && <OriginNote node={node} />
        ) : (
          <>
            <ul
              className="lineage-selected__parents"
              aria-label={t("identityLineage.recordedParents")}
            >
              {parents.map(({ node: parent, roles }) => (
                <li key={nodeKey(parent)}>
                  {t.rich("identityLineage.parentRelationship", {
                    relationship: relationship(parent, node, roles),
                    parent: (
                      <button
                        type="button"
                        className="button--quiet"
                        onClick={() => {
                          select(nodeKey(parent));
                        }}
                      >
                        {nameOf(parent)}
                      </button>
                    ),
                  })}
                </li>
              ))}
            </ul>
            <Evidence node={node} parentKind={parents[0].node.record.kind} />
          </>
        )}
      </div>
      <p className="lineage-selected__actions">
        <a
          className="button-link button--secondary"
          href={ancestryHref(record.kind, record.id)}
          aria-label={t("identityLineage.exploreAncestryFrom", {
            nameOf: name,
          })}
        >
          {t("identityLineage.ancestry")}
        </a>
        <a
          className="button-link button--secondary"
          href={recordHref(record.kind, record.id)}
          aria-label={t("identityLineage.openItem", { nameOf: name })}
        >
          {t("identityLineage.open")}
        </a>
      </p>
    </section>
  );
}

/** Up to three pictures that tell lines apart: different photos first, the root's always. */
function linePictures(nodes: GraphNode[]): GraphNode[] {
  const seen = new Set<string>();
  const pictures = nodes.filter((node) => {
    const url = node.photo?.thumbnail_url;
    if (!url || seen.has(url)) return false;
    seen.add(url);
    return true;
  });
  return pictures.length > 0 ? pictures.slice(0, 3) : nodes.slice(0, 1);
}

const ALONE = "alone";

/** One recorded line at a time as a photo tree, with the selected record described below it. */
function LineageStage({
  graph,
  forest,
  lines,
  titleId,
}: {
  graph: IdentityLineageGraph;
  forest: LineageForest;
  lines: RecordedLine[];
  titleId: string;
}) {
  const phone = usePhoneWidth();
  const groups = [
    ...lines.map((line) => ({
      key: line.key,
      label: nameOf(line.root.node),
      nodes: line.nodes,
      root: line.root,
    })),
    ...(forest.independent.length > 0
      ? [
          {
            key: ALONE,
            label: t("identityLineage.onTheirOwn"),
            nodes: forest.independent,
            root: null,
          },
        ]
      : []),
  ];
  const [chosen, setChosen] = useState({
    group: groups[0].key,
    record: nodeKey(groups[0].nodes[0]),
  });
  const group = groups.find(({ key }) => key === chosen.group) ?? groups[0];
  const selected =
    group.nodes.find((node) => nodeKey(node) === chosen.record) ??
    group.nodes[0];
  const showGroup = (key: string) => {
    const next = groups.find((item) => item.key === key);
    if (next) setChosen({ group: key, record: nodeKey(next.nodes[0]) });
  };
  // A second parent can start another line: selecting it moves there.
  const select = (record: string) => {
    const holds = (item: (typeof groups)[number]) =>
      item.nodes.some((node) => nodeKey(node) === record);
    const target = holds(group) ? group : groups.find(holds);
    if (target) setChosen({ group: target.key, record });
  };
  // The parent buttons leave with the selection they describe: focus follows to the tree.
  const canvas = useRef<HTMLDivElement>(null);
  const followFocus = useRef(false);
  useEffect(() => {
    if (!followFocus.current) return;
    followFocus.current = false;
    canvas.current
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.focus();
  }, [chosen]);
  const selectParent = (record: string) => {
    followFocus.current = true;
    select(record);
  };
  const tree: TreeProps = {
    selectedKey: nodeKey(selected),
    select,
    parentCount: (node) => forest.parents.get(nodeKey(node))?.length ?? 0,
  };
  const count = (nodes: GraphNode[]) =>
    t("identityLineage.itemCount", { count: nodes.length });
  return (
    <FullscreenStage
      className="lineage-stage lineage-tree-stage"
      titleId={`${titleId}-lines`}
      title={t("identityLineage.recordedLinesPlain")}
      label={t("identityLineage.recordedLinesVariantAlt")}
    >
      <div className="lineage-tree-stage__body">
        {phone ? (
          <label className="lineage-lines__select">
            {t("identityLineage.showLine")}
            <select
              value={group.key}
              onChange={(event) => {
                showGroup(event.target.value);
              }}
            >
              {groups.map(({ key, label, nodes }) => (
                <option key={key} value={key}>
                  {`${label} · ${count(nodes)}`}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <ul
            className="lineage-lines"
            aria-label={t("identityLineage.recordedLinesPlain")}
          >
            {groups.map(({ key, label, nodes }) => (
              <li key={key}>
                <button
                  type="button"
                  aria-pressed={key === group.key}
                  onClick={() => {
                    showGroup(key);
                  }}
                >
                  <span className="lineage-lines__pictures">
                    {linePictures(nodes).map((node) => (
                      <NodePhoto key={nodeKey(node)} node={node} />
                    ))}
                  </span>
                  <span className="lineage-lines__text">
                    <strong>{label}</strong>
                    <span>{count(nodes)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div
          key={group.key}
          ref={canvas}
          className="lineage-canvas"
          role="group"
          aria-label={group.label}
        >
          {group.root ? (
            <ul className="lineage-tree">
              <Branch item={group.root} {...tree} />
            </ul>
          ) : (
            <>
              <p className="lineage-canvas__note">
                {t("identityLineage.onTheirOwnNote")}
              </p>
              <ul className="lineage-alone">
                {group.nodes.map((node) => (
                  <li key={nodeKey(node)}>
                    <TreeNode node={node} {...tree} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
      <SelectedRecord
        node={selected}
        parents={forest.parents.get(nodeKey(selected)) ?? []}
        select={selectParent}
      />
      {graph.truncated && (
        <p className="notice" role="note">
          {t("identityLineage.showingTheFirstOfRecords", {
            limit: graph.limit,
            total: graph.total,
          })}
        </p>
      )}
    </FullscreenStage>
  );
}

type State =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "error" }
  | { status: "ready"; value: IdentityLineageGraph };

/**
 * Recorded lineage across every record of one Botanical identity: one line at a time,
 * with its recorded descendants, plus records explicitly linked from other identities.
 */
export function IdentityLineage({ identityId }: { identityId: string }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const titleId = useId();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    requestJson<IdentityLineageGraph>(
      `/api/v1/lineage/identities/${identityId}/graph`,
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
  }, [attempt, authorized, capability, identityId, sessionExpired]);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  if (state.status !== "ready")
    return (
      <section className="ancestry-explorer" aria-labelledby={titleId}>
        <PageFrame
          eyebrow={t("identityLineage.explore")}
          title={t("identityLineage.identityLineage")}
          titleId={titleId}
        />
        {state.status === "loading" && (
          <p role="status">{t("identityLineage.loadingRecordedLineage")}</p>
        )}
        {state.status === "missing" && (
          <DetailEmptyState>
            {t("identityLineage.thisBotanicalIdentityWasNot")}
          </DetailEmptyState>
        )}
        {state.status === "error" && (
          <div className="notice notice--error" role="alert">
            <p>{t("identityLineage.florabaseCouldNotLoadRecorded")}</p>
            <button type="button" onClick={retry}>
              {t("identityLineage.retryLineage")}
            </button>
          </div>
        )}
      </section>
    );

  const graph = state.value;
  const forest = buildForest(graph);
  const lines = recordedLines(forest);
  const identity = graph.botanical_identity;
  return (
    <section className="ancestry-explorer" aria-labelledby={titleId}>
      <Breadcrumbs
        items={[
          { label: t("identityLineage.explore"), href: "#/explore" },
          { label: t("identityLineage.lineage"), href: "#/lineage" },
          { label: identity.display_label },
        ]}
      />
      <PageFrame
        eyebrow=""
        title={identity.display_label}
        titleId={titleId}
        titleClassName="scientific-name"
        description={
          graph.total > 0
            ? t("identityLineage.summary", {
                total: graph.total,
                lines: lines.length,
                alone: forest.independent.length,
              })
            : undefined
        }
        actions={
          <a
            className="button-link button--secondary"
            href={`#/identities/${identity.id}`}
          >
            {t("identityLineage.openIdentity")}
          </a>
        }
      />
      <InfoDisclosure label={t("identityLineage.howIdentityLineageIsBuilt")}>
        <p>{t("identityLineage.everySeedLotSowingPlant")}</p>
      </InfoDisclosure>
      {graph.total === 0 && (
        <DetailEmptyState>
          {t("identityLineage.noRecordsUseThisIdentity")}
        </DetailEmptyState>
      )}
      {(lines.length > 0 || forest.independent.length > 0) && (
        <LineageStage
          key={identity.id}
          graph={graph}
          forest={forest}
          lines={lines}
          titleId={titleId}
        />
      )}
    </section>
  );
}
