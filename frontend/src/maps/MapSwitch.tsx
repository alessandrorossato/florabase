import { geographyHref, type GeographyView } from "../geography/routes";
import { getT } from "../i18n";
import { mapsCatalog } from "../i18n/catalogs/maps";
import "./maps.css";
const t = getT(mapsCatalog);

const maps: readonly { view: GeographyView; label: string }[] = [
  { view: "origins", label: t("mapSwitch.collectionOrigins") },
  { view: "species-distribution", label: t("mapSwitch.speciesDistribution") },
  { view: "native-ranges", label: t("mapSwitch.nativeRanges") },
];

/** The three Geography maps as links, in the same place on each of them and on Geography. */
export function MapSwitch({ current }: { current?: GeographyView }) {
  return (
    <nav className="map-switch" aria-label={t("mapSwitch.geographyMaps")}>
      {maps.map(({ view, label }) => (
        <a
          key={view}
          href={geographyHref(view)}
          aria-current={view === current ? "page" : undefined}
        >
          {label}
        </a>
      ))}
    </nav>
  );
}
