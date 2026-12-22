import type { BotanicalIdentityResponse, BotanicalIdentityUpdate } from "./api";
import {
  commonNamesFromIdentity,
  commonNamesToPayload,
  type CommonNameDraft,
} from "./names";

/** The name fields every identity form shares, as typed. */
export interface IdentityNameValues {
  scientific_name: string;
  cultivar_name: string;
  cultivar_group: string;
  trade_name: string;
  authorship: string;
  common_names: CommonNameDraft[];
}

/** A spelling proposed by a reference source, opened in the editor for review. */
export type IdentityNameSuggestion = Partial<
  Record<
    "scientific_name" | "authorship" | "cultivar_name",
    string | null | undefined
  >
>;

export function blankIdentityNames(scientificName = ""): IdentityNameValues {
  return {
    scientific_name: scientificName,
    cultivar_name: "",
    cultivar_group: "",
    trade_name: "",
    authorship: "",
    common_names: [],
  };
}

export function identityNames(
  identity: BotanicalIdentityResponse,
  suggestion?: IdentityNameSuggestion | null,
): IdentityNameValues {
  // null clears a value; undefined keeps the saved one.
  const suggested = (field: keyof IdentityNameSuggestion) =>
    suggestion?.[field] === undefined ? identity[field] : suggestion[field];
  return {
    scientific_name: suggestion?.scientific_name ?? identity.scientific_name,
    cultivar_name: suggested("cultivar_name") ?? "",
    cultivar_group: identity.cultivar_group ?? "",
    trade_name: identity.trade_name ?? "",
    authorship: suggested("authorship") ?? "",
    common_names: commonNamesFromIdentity(identity),
  };
}

export function identityNamesPayload(
  values: IdentityNameValues,
): BotanicalIdentityUpdate {
  return {
    scientific_name: values.scientific_name,
    cultivar_name: values.cultivar_name || null,
    cultivar_group: values.cultivar_group || null,
    trade_name: values.trade_name || null,
    authorship: values.authorship || null,
    common_name: null,
    common_names: commonNamesToPayload(values.common_names),
  };
}
