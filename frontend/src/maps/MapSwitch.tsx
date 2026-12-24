import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/context";
import { BotanicalName } from "../components/ReferenceUI";
import { geographyHref, type GeographyView } from "../geography/routes";
import { getT } from "../i18n";
import { mapsCatalog } from "../i18n/catalogs/maps";
import {
  getRepresentedIdentity,
  type RepresentedIdentity,
} from "../species-distribution/api";
import { mapHref } from "./chosenSpecies";
import { carryViewport } from "./viewport";
import "./maps.css";
const t = getT(mapsCatalog);

const maps: readonly { view: GeographyView; label: string }[] = [
  { view: "origins", label: t("mapSwitch.collectionOrigins") },
  { view: "species-distribution", label: t("mapSwitch.speciesDistribution") },
  { view: "native-ranges", label: t("mapSwitch.nativeRanges") },
];

/** Names one species; several, or one whose name cannot be read, are counted. */
function SpeciesName({ species }: { species: readonly string[] }) {
  const { state, capability } = useAuth();
  const authorized =
    state.status === "authenticated" && capability.isAuthorized();
  const [identity, setIdentity] = useState<RepresentedIdentity | null>(null);
  const only = species.length === 1 ? species[0] : "";
  useEffect(() => {
    if (!only || !authorized || identity?.id === only) return;
    const controller = new AbortController();
    getRepresentedIdentity(only, "all", capability, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setIdentity(value);
      })
      // The page itself explains a species it cannot read.
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, [only, authorized, capability, identity]);
  return only && identity?.id === only ? (
    <BotanicalName
      label={identity.display_label}
      scientificName={identity.scientific_name}
    />
  ) : (
    t("mapSwitch.speciesCount", { count: species.length })
  );
}

/**
 * The three Geography maps as links, in the same place on each of them and on Geography. The
 * chosen species, and the place and zoom on screen, go along to the next map.
 */
export function MapSwitch({
  current,
  species = [],
  onClearSpecies,
}: {
  current?: GeographyView;
  species?: readonly string[];
  onClearSpecies?: () => void;
}) {
  const currentRef = useRef<HTMLAnchorElement | null>(null);
  return (
    <div className="map-switch-group">
      <nav className="map-switch" aria-label={t("mapSwitch.geographyMaps")}>
        {maps.map(({ view, label }) => {
          const href = species.length
            ? mapHref(view, species)
            : geographyHref(view);
          return (
            <a
              key={view}
              ref={view === current ? currentRef : undefined}
              href={href}
              aria-current={view === current ? "page" : undefined}
              onClick={() => {
                if (current && view !== current) carryViewport(href);
              }}
            >
              {label}
            </a>
          );
        })}
      </nav>
      {species.length > 0 && onClearSpecies && (
        <button
          type="button"
          className="map-species"
          aria-label={t("mapSwitch.clearSpecies", { count: species.length })}
          onClick={() => {
            onClearSpecies();
            currentRef.current?.focus();
          }}
        >
          <SpeciesName species={species} />
          <span aria-hidden="true">×</span>
        </button>
      )}
    </div>
  );
}
