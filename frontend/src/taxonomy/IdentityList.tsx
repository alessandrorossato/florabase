import { useState } from "react";
import { ActionButton } from "../components/Action";
import { Icon } from "../components/Icon";
import { BotanicalName } from "../components/ReferenceUI";
import { TaxonomyCover } from "./TaxonomyCover";
import type { Identity } from "./api";
import { taxonomyIdentityHash, type TaxonomyState } from "./state";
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
      <ul className="taxonomy-identities taxon-identities">
        {visible.map((identity) => (
          <li key={identity.id}>
            <a href={taxonomyIdentityHash(identity.id, state)}>
              <TaxonomyCover identity={identity} decorative />
              <span className="taxon-identity-copy">
                <BotanicalName
                  label={identity.display_label}
                  scientificName={identity.scientific_name}
                />
                {identity.common_name && (
                  <small className="taxonomy-meta">
                    {identity.common_name}
                  </small>
                )}
              </span>
              <small className="taxonomy-meta">
                {t("identityList.items", { count: identity.retained_records })}
              </small>
              <Icon name="chevron-right" />
            </a>
            {identity.synonym_of && (
              <p className="taxonomy-synonym">
                {t.rich("identityList.wfoTreatsTheLinkedSource", {
                  synonym_of: identity.synonym_of,
                  i: (chunks) => <i>{chunks}</i>,
                })}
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
