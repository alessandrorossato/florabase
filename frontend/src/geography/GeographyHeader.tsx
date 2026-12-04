import type { ReactNode } from "react";
import "./geography.css";
import { Breadcrumbs } from "../components/CollectionUI";
import { PageHeader } from "../components/ReferenceUI";
import { geographyHref, geographyViews, type GeographyView } from "./routes";
import { getT } from "../i18n";
import { geographyCatalog } from "../i18n/catalogs/geography";
const t = getT(geographyCatalog);

export function GeographyHeader({
  view,
  description,
  tools,
  actions,
}: {
  view: GeographyView;
  description: string;
  tools?: ReactNode;
  actions?: ReactNode;
}) {
  const label = geographyViews.find(([id]) => id === view)?.[1] ?? view;
  return (
    <>
      <Breadcrumbs
        items={[
          { label: t("geographyHeader.explore"), href: "#/explore" },
          {
            label: t("geographyHeader.geography"),
            href: geographyHref("overview"),
          },
          { label },
        ]}
      />
      <PageHeader
        // The page title is the menu entry the person chose, like every other section.
        title={view === "overview" ? t("geographyHeader.geography") : label}
        titleId={
          view === "overview" ? "geography-title" : `geography-${view}-title`
        }
        eyebrow=""
        description={description}
        tools={tools}
        actions={actions}
        // Same header as every directory: title, then one toolbar row (UI-POLISH-005).
        directory={Boolean(tools)}
      />
      {view === "overview" && (
        <h3 className="sr-only" id={`geography-${view}-title`}>
          {label}
        </h3>
      )}
    </>
  );
}
