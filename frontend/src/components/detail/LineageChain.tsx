import type { ReactNode } from "react";
import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
import "./detail-redesign.css";

const t = getT(componentsCatalog);

export interface LineageChainNode {
  id: string;
  kind: string;
  name: string;
  status?: string;
  href?: string;
}

function NodeCard({
  node,
  current = false,
}: {
  node: LineageChainNode;
  current?: boolean;
}) {
  const inner = (
    <>
      <span className="lineage-chain-node__kind">{node.kind}</span>
      <span className="lineage-chain-node__name">{node.name}</span>
      {node.status && (
        <span className="lineage-chain-node__status">{node.status}</span>
      )}
    </>
  );
  if (node.href && !current) {
    return (
      <a href={node.href} className="lineage-chain-node">
        {inner}
      </a>
    );
  }
  return (
    <div
      className={`lineage-chain-node${current ? " lineage-chain-node--current" : ""}`}
      aria-current={current ? "location" : undefined}
    >
      {inner}
    </div>
  );
}

/**
 * Unified LineageChain (UI-POLISH-008, R2):
 * Single horizontal chain: ancestors → this record (highlighted) → derivatives.
 * Replaces PropagationPath and the old header LineageStrip.
 */
export function LineageChain({
  ancestors,
  current,
  derivatives,
  exploreHref,
  pedigree,
  headingId,
}: {
  ancestors: LineageChainNode[];
  current: LineageChainNode;
  derivatives: LineageChainNode[];
  exploreHref?: string;
  /** Optional collapsible pedigree panel rendered only when crosses exist. */
  pedigree?: ReactNode;
  headingId?: string;
}) {
  const isEmpty = ancestors.length === 0 && derivatives.length === 0;
  return (
    <section className="lineage-chain-panel" aria-labelledby={headingId}>
      <div className="lineage-chain-panel__top">
        <h2 id={headingId}>{t("detail.lineageTitle")}</h2>
        {exploreHref && (
          <a href={exploreHref}>{t("detail.lineageOpenInExplore")}</a>
        )}
      </div>

      {isEmpty ? (
        <p className="facts-list__hint">{t("detail.lineageEmpty")}</p>
      ) : (
        <div className="lineage-chain">
          <div
            className="lineage-chain__col"
            aria-label={t("detail.lineageAncestors")}
          >
            {ancestors.length > 0 ? (
              ancestors.map((node) => <NodeCard key={node.id} node={node} />)
            ) : (
              <div className="lineage-chain-node">
                <span className="lineage-chain-node__status">
                  {t("detail.lineageUnrecordedOrigin")}
                </span>
              </div>
            )}
          </div>

          <span className="lineage-chain__arrow" aria-hidden="true">
            →
          </span>

          <div
            className="lineage-chain__col"
            aria-label={t("detail.lineageCurrent")}
          >
            <NodeCard node={current} current />
          </div>

          {derivatives.length > 0 && (
            <>
              <span className="lineage-chain__arrow" aria-hidden="true">
                →
              </span>
              <div
                className="lineage-chain__col"
                aria-label={t("detail.lineageDerivatives")}
              >
                {derivatives.map((node) => (
                  <NodeCard key={node.id} node={node} />
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {pedigree && (
        <details>
          <summary>{t("detail.lineagePedigree")}</summary>
          <div style={{ marginTop: "var(--space-3)" }}>{pedigree}</div>
        </details>
      )}
    </section>
  );
}
