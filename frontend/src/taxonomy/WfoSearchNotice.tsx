import { getT } from "../i18n";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
import { ErrorReference } from "../shell/ServerErrorNotice";
import type { wfoUnavailable } from "./wfoAvailability";

const t = getT(taxonomyCatalog);

export function WfoSearchNotice({
  failure,
}: {
  failure: NonNullable<ReturnType<typeof wfoUnavailable>>;
}) {
  return (
    <div className="field-help" role="status">
      <p>
        {t(
          failure.preparing
            ? "taxonPage.wfoPreparing.title"
            : "identityTaxonomyPanel.localTaxonomySourceUnavailable",
        )}{" "}
        <a href="#/data-sources">{t("taxonPage.openDataSources")}</a>
      </p>
      {failure.requestId && <ErrorReference requestId={failure.requestId} />}
    </div>
  );
}
