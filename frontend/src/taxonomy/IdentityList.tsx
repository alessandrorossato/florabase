import { useState } from "react";
import { ActionButton } from "../components/Action";
import { BotanicalName } from "../components/ReferenceUI";
import { TaxonomyCover } from "./TaxonomyCover";
import type { Identity } from "./api";
import {
  representation,
  taxonomyIdentityHash,
  type TaxonomyState,
} from "./state";
import { getT } from "../i18n";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
const t = getT(taxonomyCatalog);

export function IdentityList({
  identities,
  state,
}: {
  identities: Identity[];
  state: TaxonomyState;
}) {
  const [limit, setLimit] = useState(24);
  const visible = identities.slice(0, limit);
  return (
    <>
      <ul className="taxonomy-identities">
        {visible.map((identity) => (
          <li key={identity.id}>
            <TaxonomyCover identity={identity} />
            <a href={taxonomyIdentityHash(identity.id, state)}>
              <BotanicalName
                label={identity.display_label}
                scientificName={identity.scientific_name}
              />
            </a>
            <span className="taxonomy-meta">
              {identity.common_name ? `${identity.common_name} · ` : ""}
              {representation[identity.representation]}
            </span>
            {identity.synonym_of && (
              <p className="taxonomy-synonym">
                {t.rich("identityList.wfoTreatsTheLinkedSource", {
                  synonym_of: identity.synonym_of,
                  i: (chunks) => <i>{chunks}</i>,
                })}
              </p>
            )}
            {identity.unresolved_reason && <p>{identity.unresolved_reason}</p>}
            {identity.cover && (
              <p className="taxonomy-cover-credit">
                {identity.cover.attribution ??
                  t("identityList.attributionNotRecorded")}{" "}
                ·{" "}
                <a href={`#/media/${identity.cover.asset_id}`}>
                  {t("identityList.coverMedia")}
                </a>
                {identity.cover.source_url && (
                  <a
                    href={identity.cover.source_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("identityList.source")}
                  </a>
                )}
                {identity.cover.licence_label &&
                  (identity.cover.licence_url ? (
                    <a
                      href={identity.cover.licence_url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {identity.cover.licence_label}
                    </a>
                  ) : (
                    identity.cover.licence_label
                  ))}
              </p>
            )}
          </li>
        ))}
      </ul>
      {visible.length < identities.length && (
        <ActionButton
          variant="secondary"
          onClick={() => {
            setLimit((n) => n + 24);
          }}
        >
          {t("identityList.showMoreIdentitiesOf", {
            length: String(visible.length),
            length2: String(identities.length),
          })}
        </ActionButton>
      )}
    </>
  );
}
