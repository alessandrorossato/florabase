import { useId } from "react";

import { DetailEmptyState } from "../components/DetailEmptyState";
import { LineageChain, type LineageChainNode } from "../components/detail";
import {
  ancestryHref,
  ancestryKinds,
  lineageFallbackLabels as fallbackLabels,
  lineageHref as href,
  lineageKindLabels as labels,
  upstreamPath,
  useDirectDescendants,
  useRecordedLineage,
  type AncestryChildren,
  type AncestryKind,
  type LineageEndpoint,
  type LineageNode,
} from "./useRecordedLineage";
import "./lineage-panel.css";
import { getT } from "../i18n";
import { lineageCatalog } from "../i18n/catalogs/lineage";
const t = getT(lineageCatalog);

export interface LineagePanelSubject {
  kind: LineageNode["kind"] | "harvest";
  id: string;
  label: string | null;
  lifecycle: string;
}

/**
 * The record's Lineage tab, uniform across every Collection record type (Seed lot, Sowing,
 * Plant, Plant group, Vegetative lot, Rooting attempt, Harvest):
 *   1. Explore material ancestry link
 *   2. Ancestors (horizontal chain ending in "This record", or empty wording)
 *   3. Recorded from this record (elbow-connector tree, or empty wording)
 */
export function LineagePanel({
  kind,
  id,
  includeSubject = false,
  subject,
  descendantsKind,
  descendantsId,
  descendantsOverride,
  explorerHref,
}: {
  kind: LineageEndpoint;
  id: string;
  /** True when `kind`/`id` is the parent record (Sowing reads its Seed lot, Harvest its source). */
  includeSubject?: boolean;
  /** The current record when `includeSubject` is true (Sowing or Harvest). */
  subject?: LineagePanelSubject;
  /** Explicit kind/id for direct descendants (used by Sowing). */
  descendantsKind?: AncestryKind;
  descendantsId?: string;
  /** Pre-loaded direct descendants (used by Harvest seed-lot conversions). */
  descendantsOverride?: AncestryChildren;
  /** Override for the Material ancestry explorer link. */
  explorerHref?: string;
}) {
  const [upstream, retryUpstream] = useRecordedLineage(kind, id);
  const resolvedDescKind: AncestryKind | null =
    descendantsOverride !== undefined
      ? null
      : (descendantsKind ?? (!includeSubject ? ancestryKinds[kind] : null));
  const resolvedDescId =
    descendantsOverride !== undefined
      ? null
      : (descendantsId ?? (!includeSubject ? id : null));
  const [loadedDescendants, retryDescendants] = useDirectDescendants(
    resolvedDescKind,
    resolvedDescId,
  );
  const descendants =
    descendantsOverride !== undefined
      ? ({ status: "ready", value: descendantsOverride } as const)
      : loadedDescendants;

  const headingId = useId();
  const explorer =
    explorerHref ??
    (descendantsKind && descendantsId
      ? ancestryHref(descendantsKind, descendantsId)
      : ancestryHref(ancestryKinds[kind], id));

  let body;
  if (upstream.status === "loading" || descendants.status === "loading")
    body = (
      <div className="lineage-chain">
        <div className="lineage-chain__header">
          <p role="status">{t("lineagePanel.loadingRecordedLineage")}</p>
          <a className="lineage-chain__explore" href={explorer}>
            {t("lineagePanel.openInExploreLineage")}
          </a>
        </div>
      </div>
    );
  else {
    const responseSubject =
      upstream.status === "ready"
        ? (upstream.value as { subject?: LineageNode }).subject
        : undefined;
    const ancestorNodes: LineageNode[] =
      upstream.status === "ready"
        ? [
            ...upstreamPath(upstream.value),
            ...(includeSubject && responseSubject ? [responseSubject] : []),
          ]
        : [];
    const currentRecord: LineagePanelSubject | null =
      subject ??
      (responseSubject
        ? {
            kind: responseSubject.kind,
            id: responseSubject.id,
            label: responseSubject.label ?? null,
            lifecycle: responseSubject.lifecycle,
          }
        : null);

    if (
      upstream.status === "ready" &&
      descendants.status === "ready" &&
      ancestorNodes.length === 0 &&
      descendants.value.total === 0
    ) {
      body = (
        <DetailEmptyState>
          {t("lineagePanel.noRecordedLineage")}
        </DetailEmptyState>
      );
    } else if (upstream.status === "error" && descendants.status === "error") {
      body = (
        <>
          <div className="notice notice--error" role="alert">
            <p>{t("lineagePanel.florabaseCouldNotLoadThe")}</p>
            <button type="button" onClick={retryUpstream}>
              {t("lineagePanel.retryLineage")}
            </button>
          </div>
          <div className="notice notice--error" role="alert">
            <p>{t("lineagePanel.florabaseCouldNotLoadWhat")}</p>
            <button type="button" onClick={retryDescendants}>
              {t("lineagePanel.retryRecordedDescendants")}
            </button>
          </div>
        </>
      );
    } else {
      const chainAncestors: LineageChainNode[] = ancestorNodes.map((node) => ({
        id: `${node.kind}:${node.id}`,
        kind: labels[node.kind],
        name: node.label ?? fallbackLabels[node.kind],
        status: node.lifecycle,
        href: href(node.kind, node.id),
      }));
      const chainCurrent: LineageChainNode = currentRecord
        ? {
            id: `${currentRecord.kind}:${currentRecord.id}`,
            kind: t("lineagePanel.this", { value: labels[currentRecord.kind] }),
            name: currentRecord.label ?? fallbackLabels[currentRecord.kind],
            status: currentRecord.lifecycle,
          }
        : {
            id: `${kind}:${id}`,
            kind: labels[ancestryKinds[kind]],
            name: fallbackLabels[ancestryKinds[kind]],
          };
      const chainDerivatives: LineageChainNode[] =
        descendants.status === "ready"
          ? descendants.value.items.map(({ record, descendant_count }) => ({
              id: `${record.kind}:${record.id}`,
              kind: labels[record.kind],
              name: record.label ?? fallbackLabels[record.kind],
              status:
                descendant_count > 0
                  ? `${record.lifecycle} · ${t("lineagePanel.recordedFromIt", {
                      descendant_count: String(descendant_count),
                    })}`
                  : record.lifecycle,
              href: href(record.kind, record.id),
            }))
          : [];
      body = (
        <>
          {upstream.status === "error" && (
            <div className="notice notice--error" role="alert">
              <p>{t("lineagePanel.florabaseCouldNotLoadThe")}</p>
              <button type="button" onClick={retryUpstream}>
                {t("lineagePanel.retryLineage")}
              </button>
            </div>
          )}
          {(chainAncestors.length > 0 || chainDerivatives.length > 0) && (
            <LineageChain
              headingId={headingId}
              ancestors={chainAncestors}
              current={chainCurrent}
              derivatives={chainDerivatives}
              exploreHref={explorer}
            />
          )}
          {descendants.status === "error" && (
            <div className="notice notice--error" role="alert">
              <p>{t("lineagePanel.florabaseCouldNotLoadWhat")}</p>
              <button type="button" onClick={retryDescendants}>
                {t("lineagePanel.retryRecordedDescendants")}
              </button>
            </div>
          )}
          {descendants.status === "ready" &&
            descendants.value.total > descendants.value.items.length && (
              <p className="lineage-panel__more">
                {t.rich("lineagePanel.showingOfExploreMaterialAncestry", {
                  length: String(descendants.value.items.length),
                  total: String(descendants.value.total),
                  a: (chunks) => <a href={explorer}>{chunks}</a>,
                })}
              </p>
            )}
        </>
      );
    }
  }
  return <>{body}</>;
}
