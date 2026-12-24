/** Stable main sections; historical URLs remain entry points to the hub. */
export const identitySections = [
  "overview",
  "about",
  "collection",
  "reference",
  "maps",
  "photos",
  "activity",
] as const;

export type IdentitySection = (typeof identitySections)[number];

export type IdentityCollectionFilter =
  "all" | "seeds" | "sowings" | "plants" | "groups" | "harvests";

export type IdentityMapLayer = "origins" | "native-range" | "occurrences";

export function identitySection(tab?: string): IdentitySection {
  if (identitySections.includes(tab as IdentitySection))
    return tab as IdentitySection;
  if (
    tab === "seeds" ||
    tab === "sowings" ||
    tab === "plants" ||
    tab === "groups" ||
    tab === "harvests"
  )
    return "collection";
  if (tab === "taxonomy" || tab === "profile" || tab === "source")
    return "reference";
  if (tab === "native-range" || tab === "occurrences") return "maps";
  if (tab === "media") return "photos";
  if (tab === "history" || tab === "events" || tab === "journal")
    return "activity";
  return "overview";
}

export function identityCollectionFilter(
  tab?: string,
): IdentityCollectionFilter {
  if (
    tab === "seeds" ||
    tab === "sowings" ||
    tab === "plants" ||
    tab === "groups" ||
    tab === "harvests"
  )
    return tab;
  return "all";
}

export function identityMapLayer(tab?: string): IdentityMapLayer | undefined {
  if (tab === "native-range") return "native-range";
  if (tab === "occurrences") return "occurrences";
  return undefined;
}

export function identityAnchor(tab?: string): string | undefined {
  if (tab === "source") return "identity-source";
  if (tab === "taxonomy") return "identity-advanced";
  if (tab === "native-range" || tab === "occurrences") return `identity-${tab}`;
  return undefined;
}

/** Links that ask for a panel kept inside the closed "Advanced" part of Reference. */
export function opensReferenceAdvanced(tab?: string): boolean {
  return tab === "source" || tab === "taxonomy";
}
