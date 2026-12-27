import { useEffect, useState } from "react";

import { isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { PageFrame } from "../components/PageFrame";
import { getT } from "../i18n";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
import { useServerCapability } from "../mobile/capabilities";
import { getTree, type Node, type Tree } from "./api";
import { taxonHash } from "./taxaApi";
import "./taxon-page.css";

const t = getT(taxonomyCatalog);

interface LevelExample {
  fromCollection: boolean;
  order?: { name: string; wfoId?: string };
  family?: { name: string; wfoId?: string };
  genus?: { name: string; wfoId?: string };
  species?: { name: string; identityId?: string };
  cultivar?: string;
}

const FIXED_EXAMPLE: LevelExample = {
  fromCollection: false,
  order: { name: "Solanales" },
  family: { name: "Solanaceae" },
  genus: { name: "Solanum" },
  species: { name: "Solanum lycopersicum" },
  cultivar: "San Marzano",
};

/** Picks one real plant from the collection with the most complete classification path. */
function pickCollectionExample(tree: Tree): LevelExample | null {
  if (!tree.source_available || tree.nodes.length === 0) return null;
  const byId = new Map<string, Node>(
    tree.nodes.map((node) => [node.taxon.source_taxon_id, node]),
  );

  let best: { score: number; example: LevelExample } | null = null;
  for (const identity of tree.identities) {
    if (identity.unresolved_reason) continue;
    const ids = identity.classification_ids ?? [];
    if (ids.length === 0) continue;
    const chain = ids
      .map((id) => byId.get(id))
      .filter((node): node is Node => Boolean(node));
    const findRank = (rank: string) =>
      chain.find((node) => node.taxon.rank === rank);
    const order = findRank("order");
    const family = findRank("family");
    const genus = findRank("genus");
    const species = findRank("species");
    if (!family && !genus) continue;

    const trimmedCultivar = identity.cultivar_name?.trim() ?? "";
    const cultivar = trimmedCultivar !== "" ? trimmedCultivar : undefined;
    const score =
      (order ? 2 : 0) +
      (family ? 2 : 0) +
      (genus ? 2 : 0) +
      (species ? 2 : 0) +
      (cultivar ? 3 : 0);

    const candidate: LevelExample = {
      fromCollection: true,
      order: order
        ? {
            name: order.taxon.scientific_name,
            wfoId: order.taxon.source_taxon_id,
          }
        : undefined,
      family: family
        ? {
            name: family.taxon.scientific_name,
            wfoId: family.taxon.source_taxon_id,
          }
        : undefined,
      genus: genus
        ? {
            name: genus.taxon.scientific_name,
            wfoId: genus.taxon.source_taxon_id,
          }
        : undefined,
      species: {
        name: species?.taxon.scientific_name ?? identity.scientific_name,
        identityId: identity.id,
      },
      cultivar,
    };

    if (!best || score > best.score) {
      best = { score, example: candidate };
    }
  }
  return best?.example ?? null;
}

/** Guide to taxonomic levels (#/taxonomy/levels); always works, even offline or empty. */
export function TaxonomyLevelsScreen() {
  const auth = useAuth();
  const hasTaxonPages = useServerCapability("taxon-pages");
  const { capability } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [example, setExample] = useState<LevelExample>(FIXED_EXAMPLE);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getTree(
      { scope: "all", record: [], q: "", taxon: "" },
      capability,
      controller.signal,
    )
      .then((tree) => {
        if (controller.signal.aborted) return;
        const picked = pickCollectionExample(tree);
        setExample(picked ?? FIXED_EXAMPLE);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        // Offline or WFO unavailable: keep the fixed example so this page always works.
        setExample(FIXED_EXAMPLE);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability]);

  const rows: {
    key: string;
    label: string;
    meaning: string;
    exampleNode: React.ReactNode;
  }[] = [
    {
      key: "order",
      label: t("levelsPage.order.name"),
      meaning: t("levelsPage.order.text"),
      exampleNode: example.order ? (
        hasTaxonPages && example.order.wfoId ? (
          <a href={taxonHash(example.order.wfoId)}>{example.order.name}</a>
        ) : (
          example.order.name
        )
      ) : (
        "—"
      ),
    },
    {
      key: "family",
      label: t("levelsPage.family.name"),
      meaning: t("levelsPage.family.text"),
      exampleNode: example.family ? (
        hasTaxonPages && example.family.wfoId ? (
          <a href={taxonHash(example.family.wfoId)}>{example.family.name}</a>
        ) : (
          example.family.name
        )
      ) : (
        "—"
      ),
    },
    {
      key: "genus",
      label: t("levelsPage.genus.name"),
      meaning: t("levelsPage.genus.text"),
      exampleNode: example.genus ? (
        hasTaxonPages && example.genus.wfoId ? (
          <a
            href={taxonHash(example.genus.wfoId)}
            className="taxon-name--italic"
          >
            {example.genus.name}
          </a>
        ) : (
          <span className="taxon-name--italic">{example.genus.name}</span>
        )
      ) : (
        "—"
      ),
    },
    {
      key: "species",
      label: t("levelsPage.species.name"),
      meaning: t("levelsPage.species.text"),
      exampleNode: example.species ? (
        example.species.identityId ? (
          <a
            href={`#/identities/${encodeURIComponent(example.species.identityId)}`}
            className="taxon-name--italic"
          >
            {example.species.name}
          </a>
        ) : (
          <span className="taxon-name--italic">{example.species.name}</span>
        )
      ) : (
        "—"
      ),
    },
    {
      key: "cultivar",
      label: t("levelsPage.cultivar.name"),
      meaning: t("levelsPage.cultivar.text"),
      exampleNode: example.cultivar ? `‘${example.cultivar}’` : "—",
    },
  ];

  const otherLevels = [
    {
      key: "subfamily",
      name: t("levelsPage.subfamily.name"),
      text: t("levelsPage.subfamily.text"),
    },
    {
      key: "tribe",
      name: t("levelsPage.tribe.name"),
      text: t("levelsPage.tribe.text"),
    },
    {
      key: "subspecies",
      name: t("levelsPage.subspecies.name"),
      text: t("levelsPage.subspecies.text"),
    },
    {
      key: "variety",
      name: t("levelsPage.variety.name"),
      text: t("levelsPage.variety.text"),
    },
    {
      key: "form",
      name: t("levelsPage.form.name"),
      text: t("levelsPage.form.text"),
    },
    {
      key: "hybrid",
      name: t("levelsPage.hybrid.name"),
      text: t("levelsPage.hybrid.text"),
    },
  ];

  return (
    <PageFrame
      breadcrumbs={[
        { label: t("taxonomyScreen.explore"), href: "#/explore" },
        { label: t("taxonomyScreen.taxonomy"), href: "#/taxonomy" },
        { label: t("levelsPage.title") },
      ]}
      title={t("levelsPage.title")}
      description={
        example.fromCollection
          ? t("levelsPage.descriptionCollection")
          : t("levelsPage.descriptionFixed")
      }
      keepMobileTitle
    >
      <div className="levels-page">
        <div className="levels-page__card">
          <ol className="levels-page__list">
            {rows.map((row) => (
              <li key={row.key} className="levels-page__row">
                <span className="levels-page__level">{row.label}</span>
                <p className="levels-page__meaning">{row.meaning}</p>
                <span className="levels-page__example">{row.exampleNode}</span>
              </li>
            ))}
          </ol>
        </div>

        <p className="levels-page__note">
          {t("levelsPage.classificationNote")}
        </p>

        <section
          className="levels-page__other"
          aria-labelledby="levels-other-heading"
        >
          <h2 id="levels-other-heading">
            {t("levelsPage.otherLevels.heading")}
          </h2>
          <dl className="levels-page__other-grid">
            {otherLevels.map((item) => (
              <div key={item.key} className="levels-page__other-item">
                <dt>{item.name}</dt>
                <dd>{item.text}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </PageFrame>
  );
}
