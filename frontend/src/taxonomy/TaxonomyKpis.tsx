import { OverflowMenu } from "../components/ReferenceUI";
import type { Identity } from "./api";
import type { TaxonomyState } from "./state";
import { identitySubset } from "./facets";
import { IdentityList } from "./IdentityList";
import { getT } from "../i18n";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
const t = getT(taxonomyCatalog);

export function TaxonomyKpis({
  identities,
  state,
}: {
  identities: Identity[];
  state: TaxonomyState;
}) {
  return (
    <section
      className="taxonomy-coverage"
      aria-label={t("taxonomyKpis.collectionRepresentationCounts")}
    >
      <h4>{t("taxonomyKpis.collectionRepresentation")}</h4>
      <div className="taxonomy-kpis">
        {(
          [
            ["represented", t("taxonomyKpis.identitiesPlain")],
            ["living", t("taxonomyKpis.living")],
            ["current", t("taxonomyKpis.current")],
            ["historical", t("taxonomyKpis.historical")],
          ] as const
        ).map(([key, label]) => {
          const rows = identitySubset(identities, key);
          return (
            <OverflowMenu
              key={key}
              label={label}
              ariaLabel={`${label}: ${String(rows.length)}`}
              triggerContent={
                <>
                  <strong>{rows.length}</strong>
                  <span>{label}</span>
                </>
              }
              closeOnAction={false}
              popoverClassName="taxonomy-kpi-popover"
            >
              <h4>
                {t("taxonomyKpis.identities", { count: rows.length, label })}
              </h4>
              <p className="field-help">
                {t("taxonomyKpis.distinctIdentitiesUnderThisTaxon")}
              </p>
              {rows.length ? (
                <IdentityList
                  key={`${key}:${state.taxon}`}
                  identities={rows}
                  state={state}
                />
              ) : (
                <p>
                  {t("taxonomyKpis.noIdentitiesUnderThisTaxon", {
                    lowerCase: label.toLowerCase(),
                  })}
                </p>
              )}
            </OverflowMenu>
          );
        })}
      </div>
      <p className="taxonomy-meta">
        {t("taxonomyKpis.livingIsIncludedInCurrent")}
      </p>
    </section>
  );
}
