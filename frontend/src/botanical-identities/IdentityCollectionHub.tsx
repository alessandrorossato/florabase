import { identityDirectory } from "./identityNavigation";
import { IdentityTaskLink } from "./IdentityTaskLink";
import type { BotanicalIdentityCollectionResponse } from "../collection/api";
import { IdentitySourceAction } from "./IdentitySourceAction";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
const t = getT(botanicalIdentitiesCatalog);

export function IdentityCollectionHub({
  value,
}: {
  value: BotanicalIdentityCollectionResponse;
}) {
  const id = value.identity.id;
  const sections = [
    {
      key: "seeds" as const,
      name: t("identityCollectionHub.seedLots"),
      records: value.seed_lots.map((r) => ({
        id: r.id,
        label: r.label ?? t("identityCollectionHub.unlabelledSeedLot"),
        detail: r.lifecycle,
        href: `#/seeds/${r.id}`,
      })),
      action: (
        <IdentityTaskLink
          className="button-link button--secondary"
          href={`#/seeds?action=create&identity=${id}`}
        >
          {t("identityCollectionHub.addSeedLot")}
        </IdentityTaskLink>
      ),
    },
    {
      key: "sowings" as const,
      name: t("identityCollectionHub.sowings"),
      records: value.sowings.map((r) => ({
        id: r.id,
        label: r.label ?? t("identityCollectionHub.unlabelledSowing"),
        detail: (
          <>
            {t("identityCollectionHub.source", { lifecycle: r.lifecycle })}{" "}
            <a href={`#/seeds/${r.seed_lot.id}`}>
              {r.seed_lot.label ?? t("identityCollectionHub.unlabelledSeedLot")}
            </a>
            {r.lifecycle === "active" && (
              <span className="actions">
                <IdentityTaskLink
                  href={`#/plants?action=from-sowing&sowing=${r.id}&kind=plant`}
                >
                  {t("identityCollectionHub.createPlantFromThisSowing")}
                </IdentityTaskLink>
                <IdentityTaskLink
                  href={`#/plants?action=from-sowing&sowing=${r.id}&kind=group`}
                >
                  {t("identityCollectionHub.createPlantGroupFromThis")}
                </IdentityTaskLink>
              </span>
            )}
          </>
        ),
        href: `#/sowings/${r.id}`,
      })),
      action: <IdentitySourceAction identityId={id} kind="sowing" />,
    },
    {
      key: "plants" as const,
      name: t("identityCollectionHub.plants"),
      records: value.plants.map((r) => ({
        id: r.id,
        label: r.label ?? r.botanical_identity.display_label,
        detail: r.lifecycle,
        href: `#/plants/${r.id}`,
      })),
      action: (
        <IdentityTaskLink
          className="button-link button--secondary"
          href={`#/plants?action=create&identity=${id}&kind=plant`}
        >
          {t("identityCollectionHub.addPlant")}
        </IdentityTaskLink>
      ),
    },
    {
      key: "groups" as const,
      name: t("identityCollectionHub.plantGroups"),
      records: value.plant_groups.map((r) => ({
        id: r.id,
        label: r.label ?? r.botanical_identity.display_label,
        detail: r.lifecycle,
        href: `#/plant-groups/${r.id}`,
      })),
      action: (
        <IdentityTaskLink
          className="button-link button--secondary"
          href={`#/plants?action=create&identity=${id}&kind=group`}
        >
          {t("identityCollectionHub.addPlantGroup")}
        </IdentityTaskLink>
      ),
    },
    {
      key: "harvests" as const,
      name: t("identityCollectionHub.harvests"),
      records: value.harvests.map((r) => ({
        id: r.id,
        label: r.display_title,
        detail: t("identityCollectionHub.materialLines", {
          length: String(r.items.length),
        }),
        href: `#/harvests/${r.id}`,
      })),
      action: <IdentitySourceAction identityId={id} kind="harvest" />,
    },
  ];
  return (
    <div className="identity-hub-grid">
      {sections.map((section) => (
        <section
          id={`identity-${section.key}`}
          tabIndex={-1}
          key={section.key}
          className="identity-hub-section"
          aria-label={section.name}
        >
          <header>
            <h3>
              {section.name}{" "}
              <span className="identity-section-count">
                {t("identityCollectionHub.recorded", {
                  length: String(section.records.length),
                })}
              </span>
            </h3>
            {section.action}
          </header>
          {section.records.length ? (
            <ul className="identity-related-list">
              {section.records.slice(0, 4).map((record) => (
                <li key={record.id}>
                  <a href={record.href}>{record.label}</a>
                  <small>{record.detail}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {t("identityCollectionHub.noRecorded", {
                lowerCase: section.name.toLowerCase(),
              })}
            </p>
          )}
          <a href={identityDirectory(section.key, id)}>
            {t("identityCollectionHub.viewAllForThisIdentity", {
              name: section.name,
            })}
          </a>
        </section>
      ))}
    </div>
  );
}
