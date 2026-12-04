import { useMemo } from "react";
import {
  IdentityRecordMedia,
  type IdentityMediaRecord,
} from "./IdentityRecordMedia";
import { BotanicalIdentityCover } from "../photos/BotanicalIdentityCover";
import { InfoDisclosure } from "../components/ContextualHelp";
import type { BotanicalIdentityResponse } from "./api";
import type { BotanicalIdentityCollectionResponse } from "../collection/api";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
const t = getT(botanicalIdentitiesCatalog);

export function IdentityMedia({
  identity,
  csrfToken,
  collection,
}: {
  identity: BotanicalIdentityResponse;
  csrfToken: string;
  collection: BotanicalIdentityCollectionResponse | null;
}) {
  const records = useMemo<IdentityMediaRecord[]>(
    () =>
      collection
        ? [
            ...collection.seed_lots.map((r) => ({
              id: r.id,
              label: r.label ?? t("identityMedia.unlabelledSeedLot"),
              kind: t("identityMedia.seedLot"),
              target: "seed_lot" as const,
              href: `#/seeds/${r.id}?tab=photos`,
            })),
            ...collection.sowings.map((r) => ({
              id: r.id,
              label: r.label ?? t("identityMedia.unlabelledSowing"),
              kind: t("identityMedia.sowing"),
              target: "sowing" as const,
              href: `#/sowings/${r.id}?tab=photos`,
            })),
            ...collection.plants.map((r) => ({
              id: r.id,
              label: r.label ?? r.botanical_identity.display_label,
              kind: t("identityMedia.plant"),
              target: "plant" as const,
              href: `#/plants/${r.id}?tab=photos`,
            })),
            ...collection.plant_groups.map((r) => ({
              id: r.id,
              label: r.label ?? r.botanical_identity.display_label,
              kind: t("identityMedia.plantGroup"),
              target: "plant_group" as const,
              href: `#/plant-groups/${r.id}?tab=photos`,
            })),
            ...collection.harvests.map((r) => ({
              id: r.id,
              label: r.display_title,
              kind: t("identityMedia.harvest"),
              target: "harvest" as const,
              href: `#/harvests/${r.id}`,
            })),
          ]
        : [],
    [collection],
  );
  return (
    <div className="identity-media-page">
      <h3 className="sr-only">{t("identityMedia.identityMedia")}</h3>
      <div className="identity-media-gallery">
        <BotanicalIdentityCover
          featured
          showAssetMetadata
          identityId={identity.id}
          identityLabel={identity.display_label}
          csrfToken={csrfToken}
        />
      </div>
      <section aria-labelledby="identity-record-photos">
        <div className="identity-media-heading">
          <h3 id="identity-record-photos">
            {t("identityMedia.collectionRecordPhotos")}
          </h3>
          <InfoDisclosure
            label={t("identityMedia.aboutCollectionRecordPhotos")}
          >
            <p>{t("identityMedia.photosStayWithTheirOwn")}</p>
          </InfoDisclosure>
        </div>
        {collection &&
          (records.length ? (
            <IdentityRecordMedia records={records} />
          ) : (
            <p className="identity-media-empty">
              {t("identityMedia.noCollectionRecordsUseThis")}
            </p>
          ))}
      </section>
    </div>
  );
}
