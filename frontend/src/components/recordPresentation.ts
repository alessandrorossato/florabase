import { createContext, useCallback, useContext, useEffect } from "react";
import type { BotanicalIdentityResponse } from "../botanical-identities/api";
import {
  botanicalIdentitySearchTerms,
  foldSearchText,
  preferredCommonName,
} from "../botanical-identities/names";
import type { IdentificationQualifier } from "../identifications/api";
import { activeLocale } from "../i18n";
import {
  formatQualifiedName,
  formatQualifierShort,
  isProvisionalQualifier,
} from "../identifications/format";

type Identity = Pick<BotanicalIdentityResponse, "id" | "display_label"> &
  Partial<BotanicalIdentityResponse>;
export interface NamedRecord {
  label?: string | null;
  identification_qualifier?: IdentificationQualifier | null;
  botanical_identity?: Identity;
  botanical_identity_id?: string;
  botanical_identity_display_label?: string;
  seed_lot?: {
    botanical_identity_id: string;
    botanical_identity_display_label: string;
  };
}
export const RecordIdentities = createContext<
  ReadonlyMap<string, BotanicalIdentityResponse>
>(new Map());
export function recordIdentity(
  record: NamedRecord | null | undefined,
  identities: ReadonlyMap<string, BotanicalIdentityResponse>,
): Identity | undefined {
  if (!record) return undefined;
  const flattened = record.seed_lot ?? record;
  const summary =
    record.botanical_identity ??
    (flattened.botanical_identity_id
      ? {
          id: flattened.botanical_identity_id,
          display_label: flattened.botanical_identity_display_label ?? "",
        }
      : undefined);
  return summary ? (identities.get(summary.id) ?? summary) : undefined;
}
export function recordQualifiedIdentityLabel(
  record: NamedRecord | null | undefined,
  identities: ReadonlyMap<string, BotanicalIdentityResponse> = new Map(),
): string {
  const identity = recordIdentity(record, identities);
  const label = identity?.display_label.trim() ?? "";
  return formatQualifiedName(label, record?.identification_qualifier);
}
export function recordDisplayName(
  record: NamedRecord | null | undefined,
  fallback: string,
  identities: ReadonlyMap<string, BotanicalIdentityResponse> = new Map(),
): string {
  const explicit = record?.label?.trim();
  if (explicit) return explicit;
  const qualifier = record?.identification_qualifier;
  const provisional = isProvisionalQualifier(qualifier);
  const identity = recordIdentity(record, identities);
  const scientific = identity?.scientific_name?.trim();
  const cultivar = identity?.cultivar_name?.trim();
  const common = identity?.common_name?.trim();
  if (common) {
    return provisional
      ? `${common} (${formatQualifierShort(qualifier)})`
      : common;
  }
  if (
    cultivar &&
    cultivar.toLocaleLowerCase() !== scientific?.toLocaleLowerCase()
  ) {
    return provisional
      ? `${cultivar} (${formatQualifierShort(qualifier)})`
      : cultivar;
  }
  if (scientific) return formatQualifiedName(scientific, qualifier);
  const summary = identity?.display_label.trim();
  if (summary) return formatQualifiedName(summary, qualifier);
  return fallback;
}
export function useRecordName() {
  const identities = useContext(RecordIdentities);
  return (record: NamedRecord | null | undefined, fallback: string) =>
    recordDisplayName(record, fallback, identities);
}

/**
 * Names a record picker shows and searches besides the record's own label, so material can be
 * found by any common name of its identity. Empty until the shell has read the identities.
 */
export function useIdentityNames() {
  const identities = useContext(RecordIdentities);
  return useCallback(
    (identityId: string | null | undefined, shownLabel = "") => {
      const identity = identityId ? identities.get(identityId) : undefined;
      if (!identity) return { searchTerms: [] as string[] };
      const common = preferredCommonName(identity, activeLocale());
      return {
        // Not repeated when the label already carries it.
        description:
          common && !foldSearchText(shownLabel).includes(foldSearchText(common))
            ? common
            : undefined,
        searchTerms: [
          identity.display_label,
          ...botanicalIdentitySearchTerms(identity),
        ],
      };
    },
    [identities],
  );
}

export const RecordIdentityWriter = createContext<
  ((items: BotanicalIdentityResponse[]) => void) | null
>(null);
export function usePublishRecordIdentities(
  items: BotanicalIdentityResponse[] | undefined,
) {
  const publish = useContext(RecordIdentityWriter);
  useEffect(() => {
    if (items && publish) publish(items);
  }, [items, publish]);
}
