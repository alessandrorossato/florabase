import { PageFrame } from "../components/PageFrame";
import { ActionLink } from "../components/Action";

import { getT } from "../i18n";
import { shellA11yCatalog } from "../i18n/catalogs/shellA11y";

const t = getT(shellA11yCatalog);

/** An address no route owns (SHELL-A11Y-001 UX-31): says so instead of showing Today. */
export function PageNotFound() {
  return (
    <section
      aria-labelledby="page-not-found-title"
      className="workspace ui-page"
    >
      <PageFrame
        title={t("pageNotFound.title")}
        titleId="page-not-found-title"
        eyebrow=""
        description={t("pageNotFound.message")}
      />
      <p className="actions">
        <ActionLink icon="sun" variant="primary" href="#/dashboard">
          {t("pageNotFound.goToToday")}
        </ActionLink>
        <ActionLink icon="plant" variant="secondary" href="#/collection">
          {t("pageNotFound.openCollection")}
        </ActionLink>
        <ActionLink icon="document" variant="secondary" href="#/help">
          {t("pageNotFound.openHelp")}
        </ActionLink>
      </p>
    </section>
  );
}
