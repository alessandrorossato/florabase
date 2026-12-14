import { activeLocale } from "../i18n";
import type { ReferenceChoice } from "../components/referenceChoice";
import type {
  BotanicalIdentityCommonNameResponse,
  BotanicalIdentityCommonNameWrite,
} from "./api";

export interface CommonNameEntry {
  name: string;
  language?: string | null;
  is_preferred?: boolean;
}

export interface CommonNameDraft {
  id: string;
  name: string;
  language: string;
  is_preferred: boolean;
}

export const COMMON_NAME_LANGUAGE_CODES = [
  "en",
  "it",
  "fr",
  "de",
  "es",
  "pt",
  "nl",
  "la",
  "pl",
  "ru",
  "ja",
  "zh",
] as const;

/**
 * R1 per-locale common-name selection with display-cache fallback.
 * Prefers a preferred entry matching the active locale primary tag, then any entry in that
 * language, then a preferred unlabelled entry, then any preferred entry, then the first entry,
 * finally falling back to the backend `common_name` display cache.
 */
export function preferredCommonName(
  identity: {
    common_name?: string | null;
    common_names?: readonly CommonNameEntry[] | null;
  },
  locale: string,
): string | null {
  const entries = identity.common_names ?? [];
  if (entries.length > 0) {
    const primary = locale.trim().toLowerCase().split(/[-_]/)[0] || "";
    if (primary) {
      const preferredForLocale = entries.find(
        (entry) =>
          entry.is_preferred && entry.language?.toLowerCase() === primary,
      );
      if (preferredForLocale) return preferredForLocale.name;
      const anyForLocale = entries.find(
        (entry) => entry.language?.toLowerCase() === primary,
      );
      if (anyForLocale) return anyForLocale.name;
    }
    const preferredUnlabelled = entries.find(
      (entry) => entry.is_preferred && !entry.language,
    );
    if (preferredUnlabelled) return preferredUnlabelled.name;
    const anyPreferred = entries.find((entry) => entry.is_preferred);
    if (anyPreferred) return anyPreferred.name;
    return entries[0].name;
  }
  return identity.common_name ?? null;
}

let draftCounter = 0;

export function nextCommonNameDraftId(): string {
  draftCounter += 1;
  return `cn-${String(draftCounter)}`;
}

export function commonNamesFromIdentity(identity: {
  common_name?: string | null;
  common_names?: readonly BotanicalIdentityCommonNameResponse[] | null;
}): CommonNameDraft[] {
  const entries = identity.common_names ?? [];
  if (entries.length > 0) {
    return entries.map((entry) => ({
      id: nextCommonNameDraftId(),
      name: entry.name,
      language: entry.language ?? "",
      is_preferred: entry.is_preferred,
    }));
  }
  if (identity.common_name) {
    return [
      {
        id: nextCommonNameDraftId(),
        name: identity.common_name,
        language: "",
        is_preferred: true,
      },
    ];
  }
  return [];
}

export function commonNamesToPayload(
  drafts: readonly CommonNameDraft[],
): BotanicalIdentityCommonNameWrite[] {
  const nonEmpty = drafts
    .map((draft) => ({
      name: draft.name.trim(),
      language: draft.language.trim().toLowerCase() || null,
      is_preferred: draft.is_preferred,
    }))
    .filter((entry) => entry.name.length > 0);

  // Enforce at most one preferred per language in case user edited language selects.
  const seenPreferred = new Set<string | null>();
  return nonEmpty.map((entry) => {
    if (entry.is_preferred) {
      if (seenPreferred.has(entry.language)) {
        return { ...entry, is_preferred: false };
      }
      seenPreferred.add(entry.language);
    }
    return entry;
  });
}

/** Accent- and case-insensitive normalization for picker search matching. */
export function foldSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase();
}

export interface SearchableBotanicalIdentity {
  id: string;
  display_label: string;
  scientific_name?: string | null;
  common_name?: string | null;
  common_names?: readonly CommonNameEntry[] | null;
}

export function botanicalIdentitySearchTerms(
  identity: Pick<
    SearchableBotanicalIdentity,
    "display_label" | "scientific_name" | "common_name" | "common_names"
  >,
): string[] {
  const terms: string[] = [];
  if (identity.scientific_name) terms.push(identity.scientific_name);
  if (identity.common_name) terms.push(identity.common_name);
  for (const entry of identity.common_names ?? []) {
    if (entry.name) terms.push(entry.name);
  }
  return terms;
}

export function botanicalIdentityChoice(
  identity: SearchableBotanicalIdentity,
  locale: string = activeLocale(),
): ReferenceChoice {
  const preferred = preferredCommonName(identity, locale);
  return {
    id: identity.id,
    label: identity.display_label,
    scientificName: identity.scientific_name ?? undefined,
    description: preferred ?? undefined,
    searchTerms: botanicalIdentitySearchTerms(identity),
  };
}
