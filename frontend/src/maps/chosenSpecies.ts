import { geographyHref, type GeographyView } from "../geography/routes";

/** The species chosen on one Geography map, in the address of another. */
export function mapHref(
  view: GeographyView,
  species: readonly string[],
): string {
  const params = new URLSearchParams();
  if (view === "native-ranges") params.set("mode", "species");
  // Species distribution shows one species; it keeps the others for the way back.
  for (const id of view === "species-distribution"
    ? species.slice(0, 1)
    : species)
    params.append("identity", id);
  if (view === "species-distribution" && species.length > 1)
    for (const id of species) params.append("compare", id);
  return `${geographyHref(view)}?${params}`;
}

/** The species to hand on from Species distribution: the shown one, with the set it came from. */
export function comparedSpecies(shown: string): string[] {
  if (!shown) return [];
  const set = new URLSearchParams(window.location.hash.split("?", 2)[1]).getAll(
    "compare",
  );
  // Choosing a species outside the set starts again from that one.
  return set.includes(shown) ? set : [shown];
}

/** Clearing the choice, or choosing a species outside the set, drops the set for good. */
export function forgetComparison(chosen = ""): void {
  const [path, query = ""] = window.location.hash.split("?", 2);
  const params = new URLSearchParams(query);
  if (!params.has("compare") || params.getAll("compare").includes(chosen))
    return;
  params.delete("compare");
  window.history.replaceState(
    null,
    "",
    params.size ? `${path}?${params}` : path,
  );
}
