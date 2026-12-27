import { useState } from "react";
import { ActionButton, ActionLink } from "../components/Action";
import { useServerCapability } from "../mobile/capabilities";
import type { Identity, Node, Tree } from "./api";
import { identitySubset } from "./facets";
import { IdentityList } from "./IdentityList";
import type { TaxonomyState } from "./state";
import { taxonHash } from "./taxaApi";
import { getT } from "../i18n";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
const t = getT(taxonomyCatalog);

const READABLE_RANKS = new Set(["order", "family", "genus"]);

const subsets = [
  ["represented", t("taxonDetails.all")],
  ["living", t("state.living")],
  ["current", t("state.current")],
  ["historical", t("state.historical")],
] as const;

/** What the collection holds in one taxon, or in all of them when none is selected. */
export function TaxonDetails({
  selected,
  identities,
  path,
  sourcePath,
  source,
  state,
  select,
  focusBranch,
}: {
  selected?: Node;
  identities: Identity[];
  /** Shown ancestors, ending with the selected taxon. */
  path: Node[];
  /** Every source rank, including those the views leave out. */
  sourcePath: Node[];
  source: Tree["source"];
  state: TaxonomyState;
  select: (id: string) => void;
  /** Show only one branch; an empty id shows the whole tree again. */
  focusBranch: (id: string) => void;
}) {
  const hasTaxonPages = useServerCapability("taxon-pages");
  const [subset, setSubset] =
    useState<(typeof subsets)[number][0]>("represented");
  const rows = identitySubset(identities, subset);
  const label = subsets.find(([key]) => key === subset)?.[1] ?? "";
  const focused = selected?.taxon.source_taxon_id === state.branch;
  return (
    <>
      {selected && path.length > 1 && (
        <nav
          aria-label={t("taxonDetails.classification")}
          className="taxonomy-classification taxon-path"
        >
          <ol>
            {path.map((node) => (
              <li key={node.taxon.source_taxon_id}>
                {node === path.at(-1) ? (
                  <span aria-current="location">
                    {node.taxon.scientific_name}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      select(node.taxon.source_taxon_id);
                    }}
                  >
                    {node.taxon.scientific_name}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}
      <section
        className="taxon-collection"
        aria-label={t("taxonDetails.inYourCollection")}
      >
        {selected && <h4>{t("taxonDetails.inYourCollection")}</h4>}
        <div
          className="taxon-subsets"
          role="group"
          aria-label={t("taxonDetails.showIdentities")}
        >
          {subsets.map(([key, name]) => (
            <button
              key={key}
              type="button"
              className="taxon-subset"
              aria-pressed={subset === key}
              onClick={() => {
                setSubset(key);
              }}
            >
              {name} {identitySubset(identities, key).length}
            </button>
          ))}
        </div>
        {rows.length ? (
          <IdentityList key={subset} identities={rows} state={state} />
        ) : (
          <p className="taxonomy-meta">
            {t("taxonDetails.noneHere", { subset: label.toLowerCase() })}
          </p>
        )}
      </section>
      {selected && (
        <>
          {hasTaxonPages && READABLE_RANKS.has(selected.taxon.rank) && (
            <ActionLink
              variant="secondary"
              icon="document"
              href={taxonHash(selected.taxon.source_taxon_id)}
            >
              {t("taxonDetails.readAbout", {
                name: selected.taxon.scientific_name,
              })}
            </ActionLink>
          )}
          <ActionButton
            variant="secondary"
            onClick={() => {
              focusBranch(focused ? "" : selected.taxon.source_taxon_id);
            }}
          >
            {focused
              ? t("taxonDetails.showWholeTree")
              : t("taxonDetails.showOnlyThisBranch")}
          </ActionButton>
          <details className="taxon-source">
            <summary>{t("taxonDetails.sourceDetails")}</summary>
            <dl className="taxonomy-source-facts">
              <div>
                <dt>{t("taxonDetails.author")}</dt>
                <dd>
                  {selected.taxon.authorship || t("taxonDetails.notSupplied")}
                </dd>
              </div>
              <div>
                <dt>{t("taxonDetails.source")}</dt>
                <dd>
                  {t("taxonDetails.sourceRelease", {
                    version: source?.version ?? "",
                  })}
                </dd>
              </div>
              <div>
                <dt>{t("taxonDetails.identifier")}</dt>
                <dd>
                  <code>{selected.taxon.source_taxon_id}</code>
                </dd>
              </div>
              <div>
                <dt>{t("taxonDetails.allLevels")}</dt>
                <dd>
                  <ul>
                    {sourcePath.map(({ taxon }) => (
                      <li key={taxon.source_taxon_id}>
                        {taxon.scientific_name} ({taxon.rank})
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            </dl>
          </details>
        </>
      )}
    </>
  );
}
