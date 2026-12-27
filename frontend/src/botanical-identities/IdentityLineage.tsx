import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import { useServerCapability } from "../mobile/capabilities";
import { taxonHash } from "../taxonomy/taxaApi";
import type { LineageTaxon } from "./aboutApi";
import { ABOUT_LINEAGE } from "./aboutGroups";

const t = getT(identityAboutCatalog);

function rankLabel(rank: LineageTaxon["rank"]): string {
  switch (rank) {
    case "order":
      return t("lineage.order");
    case "family":
      return t("lineage.family");
    case "genus":
      return t("lineage.genus");
  }
}

/** Order, family and genus, each with the opening of its article in the language being read. */
export function IdentityLineage({
  lineage,
  language,
}: {
  lineage: LineageTaxon[];
  language: string | undefined;
}) {
  const hasTaxonPages = useServerCapability("taxon-pages");
  const credited = lineage.flatMap((taxon) => taxon.summaries).at(0);
  const external = { target: "_blank", rel: "noreferrer" } as const;
  return (
    <section
      className="identity-about__article identity-about__lineage"
      aria-labelledby={ABOUT_LINEAGE}
    >
      <h2 id={ABOUT_LINEAGE} tabIndex={-1}>
        {t("lineage.heading")}
      </h2>
      <dl>
        {lineage.map((taxon) => {
          const summary =
            taxon.summaries.find((item) => item.language === language) ??
            taxon.summaries.at(0);
          return (
            <div key={taxon.rank}>
              <dt>
                <span className="identity-about__meta">
                  {rankLabel(taxon.rank)}
                </span>{" "}
                {hasTaxonPages && taxon.wfo_id ? (
                  <a
                    href={taxonHash(taxon.wfo_id)}
                    className={
                      taxon.rank === "genus"
                        ? "identity-about__taxon identity-about__taxon--genus"
                        : "identity-about__taxon"
                    }
                  >
                    {taxon.scientific_name}
                  </a>
                ) : (
                  <span
                    className={
                      taxon.rank === "genus"
                        ? "identity-about__taxon identity-about__taxon--genus"
                        : "identity-about__taxon"
                    }
                  >
                    {taxon.scientific_name}
                  </span>
                )}
              </dt>
              <dd>
                {summary ? (
                  <>
                    <p lang={summary.language} dir="auto">
                      {summary.text}
                    </p>
                    <a href={summary.source_url} {...external}>
                      {t("lineage.article", {
                        title: summary.title,
                        language: summary.language.toUpperCase(),
                      })}
                    </a>
                  </>
                ) : (
                  <p className="identity-about__meta">
                    {taxon.asked ? t("lineage.none") : t("lineage.notAsked")}
                  </p>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {credited && (
        <p className="identity-about__meta">
          {t.rich("lineage.credit", {
            licence: credited.licence_label,
            licenceLink: (chunks) => (
              <a href={credited.licence_url} {...external}>
                {chunks}
              </a>
            ),
          })}
        </p>
      )}
    </section>
  );
}
