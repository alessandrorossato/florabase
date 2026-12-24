import { lazy, Suspense } from "react";
import { loadWorkspaceChunk } from "../components/workspaceChunk";
import { PageFrame } from "../components/PageFrame";
import { MapSwitch } from "../maps/MapSwitch";
import { geographyPageMeta, type GeographyView } from "./routes";
import { getT } from "../i18n";
import { geographyCatalog } from "../i18n/catalogs/geography";
const t = getT(geographyCatalog);

const NativeRanges = lazy(() =>
  loadWorkspaceChunk(async () => ({
    default: (await import("../native-ranges/NativeRangesScreen"))
      .NativeRangesScreen,
  })),
);
const Distribution = lazy(() =>
  loadWorkspaceChunk(async () => ({
    default: (await import("../species-distribution/SpeciesDistributionScreen"))
      .SpeciesDistributionScreen,
  })),
);
const Origins = lazy(() =>
  loadWorkspaceChunk(async () => ({
    default: (await import("../provenance-map/ProvenanceMapScreen"))
      .ProvenanceMapScreen,
  })),
);
const Management = lazy(() =>
  loadWorkspaceChunk(async () => ({
    default: (await import("../geographic-places/GeographyScreen"))
      .GeographyScreen,
  })),
);
const Overview = lazy(() =>
  loadWorkspaceChunk(async () => ({
    default: (await import("./GeographyOverview")).GeographyOverview,
  })),
);

const mapViews: readonly GeographyView[] = [
  "origins",
  "species-distribution",
  "native-ranges",
];

export function GeographyWorkspace({
  view,
  siteId,
  placeId,
  startCreating,
}: {
  view: GeographyView;
  siteId?: string;
  placeId?: string;
  startCreating?: boolean;
}) {
  return (
    <Suspense
      fallback={
        <>
          {/* The heading and the switch keep their place while a map's code loads. */}
          {mapViews.includes(view) && (
            <section className="workspace geography-map">
              <PageFrame
                {...geographyPageMeta(view)}
                directory
                siblings={<MapSwitch current={view} />}
              />
            </section>
          )}
          <p role="status">{t("geographyWorkspace.loadingGeographyView")}</p>
        </>
      }
    >
      {view === "overview" ? (
        <Overview />
      ) : view === "native-ranges" ? (
        <NativeRanges />
      ) : view === "species-distribution" ? (
        <Distribution />
      ) : view === "origins" ? (
        <Origins />
      ) : (
        <Management
          key={siteId ?? placeId ?? "directory"}
          initialSiteId={siteId}
          initialPlaceId={placeId}
          startCreating={startCreating}
        />
      )}
    </Suspense>
  );
}
