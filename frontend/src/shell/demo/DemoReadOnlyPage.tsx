import { useId } from "react";

import { ActionLink } from "../../components/Action";
import { PageFrame } from "../../components/PageFrame";
import { getT } from "../../i18n";
import { fieldCaptureCatalog } from "../../i18n/catalogs/fieldCapture";
import { mobileNativeCatalog } from "../../i18n/catalogs/mobileNative";
import { recordCatalog } from "../../i18n/catalogs/record";

const t = getT(recordCatalog);
const tFieldCapture = getT(fieldCaptureCatalog);
const tNative = getT(mobileNativeCatalog);

/** What the public demo shows at the addresses of pages that only record new data. */
export function DemoReadOnlyPage({
  page,
}: {
  page: "record" | "field-capture";
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="workspace ui-page">
      <PageFrame
        title={
          page === "record"
            ? t("page.title")
            : tFieldCapture("fieldCaptureScreen.fieldCapture")
        }
        titleId={titleId}
      />
      <p className="notice notice--warning" role="status">
        {t("page.demoReadOnly")}
      </p>
      <div className="actions">
        <ActionLink variant="primary" href="#/dashboard">
          {tNative("offlineUnavailable.openToday")}
        </ActionLink>
      </div>
    </section>
  );
}
