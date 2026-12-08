import { RecordVisual } from "../photos/RecordVisual";
import { StatStrip } from "../components/ReferenceUI";
import type { BotanicalIdentityResponse } from "./api";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
const t = getT(botanicalIdentitiesCatalog);

export function IdentityImage({
  identity,
}: {
  identity: BotanicalIdentityResponse;
}) {
  return (
    <RecordVisual
      identity={identity}
      kind="identity"
      label={identity.display_label}
      allowExternalCover
      className={`identity-image identity-image--${identity.compact_cover_kind ?? "none"}`}
    />
  );
}

export function IdentityName({
  identity,
}: {
  identity: BotanicalIdentityResponse;
}) {
  return (
    <span className="identity-name">
      <i className="identity-scientific-name">{identity.scientific_name}</i>
      {identity.cultivar_group && (
        <>
          {" "}
          <span className="identity-cultivar-group">
            {identity.cultivar_group}
          </span>
        </>
      )}
      {identity.cultivar_name && (
        <>
          {" "}
          <span className="identity-cultivar">‘{identity.cultivar_name}’</span>
        </>
      )}
    </span>
  );
}

export function IdentityStats({
  identity,
}: {
  identity: BotanicalIdentityResponse;
}) {
  const counts = identity.collection_counts;
  if (!counts) return null;
  return (
    <StatStrip
      items={[
        { label: t("identitySummary.seedLots"), value: counts.seed_lots },
        { label: t("identitySummary.sowings"), value: counts.sowings },
        { label: t("identitySummary.plants"), value: counts.plants },
        { label: t("identitySummary.plantGroups"), value: counts.plant_groups },
      ]}
    />
  );
}

export function IdentityCardContext({
  identity,
  filterQuery,
}: {
  identity: BotanicalIdentityResponse;
  filterQuery?: string;
}) {
  const counts = identity.collection_counts;
  const synonyms = identity.synonyms ?? [];
  const trimmedQuery = filterQuery?.trim().toLocaleLowerCase() ?? "";
  const matchedSynonym = trimmedQuery
    ? synonyms.find((synonym) =>
        synonym.toLocaleLowerCase().includes(trimmedQuery),
      )
    : undefined;
  const synonymText = matchedSynonym
    ? t("identitySummary.synonym", { matchedSynonym })
    : synonyms.length > 0
      ? t("identitySummary.synonyms", { count: synonyms.length })
      : null;

  if (!counts && !synonymText) return null;
  const countText = counts
    ? (
        [
          [
            counts.seed_lots,
            (count: number) => t("identitySummary.seedLotsCount", { count }),
          ],
          [
            counts.plants,
            (count: number) => t("identitySummary.plantsCount", { count }),
          ],
          [
            counts.plant_groups,
            (count: number) => t("identitySummary.plantGroupsCount", { count }),
          ],
          [
            counts.sowings,
            (count: number) => t("identitySummary.sowingsCount", { count }),
          ],
        ] as const
      )
        .filter(([n]) => n > 0)
        .slice(0, 2)
        .map(([n, label]) => label(n))
        .join(" · ") || t("identitySummary.noActiveRecords")
    : null;
  const parts = [countText, synonymText].filter(Boolean);
  return <small className="identity-card-context">{parts.join(" · ")}</small>;
}
