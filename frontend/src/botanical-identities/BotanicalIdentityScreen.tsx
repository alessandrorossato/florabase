import { WriteOnly } from "../components/WriteOnly";
import { useCanWrite } from "../auth/useCanWrite";
import { DirectorySkeleton, LoadingRegion } from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { keepAfterFailedRead } from "../components/async/asyncState";
import { PageFrame } from "../components/PageFrame";
import { RecordNotFound } from "../components/RecordNotFound";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import { ActionButton, ActionLink } from "../components/Action";
import {
  DirectoryRecordContent,
  DirectoryWorkspace,
} from "../components/DirectoryPage";
import { DirectoryResults } from "../components/DirectoryResults";
import { DirectoryTools } from "../components/DirectoryTools";
import { FormLayout, FormSection } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { TaskDialog } from "../components/TaskDialog";
import { Icon } from "../components/Icon";
import "../components/collection-directory.css";
import { usePublishRecordIdentities } from "../components/recordPresentation";
import { useDirectoryPagination } from "../components/useDirectoryPagination";
import { DirectorySortSelect } from "../components/DirectorySort";
import { sortDirectory } from "../components/directorySort";
import { useEditRoute } from "../components/useEditRoute";
import {
  useFormDismissal,
  useUnsavedChangesGuard,
} from "../components/useUnsavedChangesGuard";
import { EmptyState } from "../components/WorkspaceUI";
import { componentsCatalog } from "../i18n/catalogs/components";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import {
  editorPartFromRoute,
  wcvpReviewFromRoute,
  type IdentityEditorPart,
} from "./identityEditorParts";
import { IdentityEditor } from "./IdentityEditor";
import {
  blankIdentityNames,
  identityNamesPayload,
  type IdentityNameSuggestion,
} from "./identityNameForm";
import { IdentityNameFields } from "./IdentityNameFields";
import { IdentityAbout } from "./IdentityAbout";
import { IdentityMaps } from "./IdentityMaps";
import { IdentityMedia } from "./IdentityMedia";
import { IdentitySourceAction } from "./IdentitySourceAction";
import { IdentityTaskLink } from "./IdentityTaskLink";
import "./botanical-identities.css";
import { identityDirectory } from "./identityNavigation";
import { scrollToAnchor } from "./scrollToAnchor";
import {
  identityAnchor,
  identityCollectionFilter,
  identityMapLayer,
  identitySection,
  opensReferenceAdvanced,
  type IdentityCollectionFilter,
  type IdentitySection,
} from "./identitySections";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { BotanicalIdentityDeleteDialog } from "./BotanicalIdentityDeleteDialog";
import {
  FactsList,
  NotRecordedInline,
  RecordFrame,
  RecordTable,
  type RecordStatItem,
} from "../components/detail";
import { BotanicalProfilePanel } from "../botanical-profiles/BotanicalProfilePanel";
import {
  getBotanicalProfile,
  listBotanicalNativeRanges,
  type BotanicalNativeRangeResponse,
  type BotanicalProfileResponse,
} from "../botanical-profiles/api";
import {
  getWcvpKewData,
  type KewIdentityDataResponse,
} from "../botanical-profiles/enrichment-api";
import {
  getIdentityCollection,
  type BotanicalIdentityCollectionResponse,
} from "../collection/api";
import { DetailLoading } from "../components/CollectionUI";
import { LifecycleStatus } from "../components/WorkspaceUI";
import { DirectorySearch, OverflowMenu } from "../components/ReferenceUI";
import { useCreationDisclosure } from "../components/useCreationDisclosure";
import { EventFeed } from "../events/EventFeed";
import { identityLineageHref } from "../lineage/useRecordedLineage";
import { getSystemReferences } from "../settings/api";
import { IdentityTaxonomyPanel } from "../taxonomy/IdentityTaxonomyPanel";
import { TaxonomyRecheckDialog } from "../taxonomy/TaxonomyRecheckDialog";
import { getIdentityTaxonomy, type IdentityTaxonomy } from "../taxonomy/api";
import { taxonomyReturnHash } from "../taxonomy/state";
import { IdentitySourcesPanel } from "../enrichment-sources/IdentitySourcesPanel";
import { ExternalBotanicalDataPanel } from "./ExternalBotanicalDataPanel";
import { IdentityJournal } from "./IdentityJournal";
import { journalReturnTop } from "./journalNavigation";
import { IdentityReconciliationPanel } from "./IdentityReconciliationPanel";
import {
  IdentityCardContext,
  IdentityImage,
  IdentityName,
} from "./IdentitySummary";
import {
  conflictExistingId,
  createBotanicalIdentity,
  createBotanicalIdentitySynonym,
  deleteBotanicalIdentitySynonym,
  getBotanicalIdentity,
  identityErrorSpec,
  listBotanicalIdentities,
  listBotanicalIdentitySynonyms,
  searchKewSynonymMatches,
  validationMessages,
  type BotanicalIdentityCreate,
  type BotanicalIdentityResponse,
  type IdentityHistoricalNameResponse,
} from "./api";
import { preferredCommonName } from "./names";
import { activeLocale, getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import { formatDateTime, formatPartialDate } from "../i18n/format";
const t = getT(botanicalIdentitiesCatalog);
const tComponents = getT(componentsCatalog);

type DirectoryState =
  | { status: "loading" }
  | {
      status: "ready";
      identities: BotanicalIdentityResponse[];
      failures?: number;
    }
  | { status: "error" };
type CreateState =
  | { status: "idle" }
  | { status: "submitting" }
  | { status: "duplicate"; existingId: string | null }
  | { status: "loading-existing"; existingId: string }
  | { status: "created"; message: string };

const createErrorSpec = {
  ...identityErrorSpec,
  codeMessages: {
    botanical_identity_conflict: t(
      "botanicalIdentityScreen.anotherBotanicalIdentityAlreadyUses",
    ),
  },
  forbidden: t("botanicalIdentityScreen.florabaseCouldNotAuthorizeThis"),
  fallback: t("botanicalIdentityScreen.florabaseCouldNotSaveOr"),
};

function IdentityDetails({
  identity,
  csrfToken,
  initialTab,
  onSaved,
  onDeleted,
  adjacent,
  directoryHref,
  wcvpReady,
}: {
  identity: BotanicalIdentityResponse;
  csrfToken: string;
  directoryHref: string;
  initialTab?: string;
  adjacent: {
    previous?: BotanicalIdentityResponse;
    next?: BotanicalIdentityResponse;
  };
  onSaved: (identity: BotanicalIdentityResponse) => Promise<void>;
  onDeleted: () => Promise<void>;
  wcvpReady: boolean;
}) {
  const { state: detailAuthState, capability, sessionExpired } = useAuth();
  const canWrite = useCanWrite();
  const authorized =
    detailAuthState.status === "authenticated" && capability.isAuthorized();
  type IdentityTab = IdentitySection;
  const [tab, setTab] = useState<IdentityTab>(() =>
    identitySection(initialTab),
  );
  const [collectionFilter, setCollectionFilter] =
    useState<IdentityCollectionFilter>(() =>
      identityCollectionFilter(initialTab),
    );
  const [mapLayer, setMapLayer] = useState<
    "origins" | "native-range" | "occurrences" | undefined
  >(() => identityMapLayer(initialTab));
  const [lastRouteTab, setLastRouteTab] = useState(initialTab);
  const [editorPart, setEditorPart] =
    useState<IdentityEditorPart>(editorPartFromRoute);
  const [reviewWcvp, setReviewWcvp] = useState(wcvpReviewFromRoute);
  const [nameSuggestion, setNameSuggestion] =
    useState<IdentityNameSuggestion | null>(null);
  const [recheckOpen, setRecheckOpen] = useState(false);
  const recheckIdentityIds = useMemo(() => [identity.id], [identity.id]);
  const [taxonomyAttempt, setTaxonomyAttempt] = useState(0);
  const [overviewMeta, setOverviewMeta] = useState<{
    taxonomy: IdentityTaxonomy | null;
    profile: BotanicalProfileResponse | null;
    /** Null while the ranges cannot be read: unknown is not the same as empty. */
    nativeRanges: BotanicalNativeRangeResponse[] | null;
  } | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(() =>
    opensReferenceAdvanced(initialTab),
  );
  const [collection, setCollection] = useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "ready"; value: BotanicalIdentityCollectionResponse }
    | { status: "error" }
  >({ status: "idle" });
  const loadedCollectionIdentity = useRef<string | null>(null);
  const [collectionAttempt, setCollectionAttempt] = useState(0);
  const [editing, setEditing] = useState(initialTab === "edit");
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const editState = useRef({ dirty: false, pending: false });
  const onEditStateChange = useCallback((dirty: boolean, pending: boolean) => {
    editState.current = { dirty, pending };
  }, []);
  const [sourceAction, setSourceAction] = useState<"sowing" | "harvest" | null>(
    null,
  );
  const titleRef = useRef<HTMLHeadingElement>(null);
  // Focus the title in the commit that mounts it: a passive effect ran a task later and
  // could take focus back from a control the user (or a test) had already reached.
  useLayoutEffect(() => {
    // The guided tour opens this page under its own card and keeps the reader there.
    if (document.activeElement?.closest("[data-keeps-focus]")) return;
    titleRef.current?.focus({ preventScroll: true });
    if (journalReturnTop(identity.id) === null) window.scrollTo({ top: 0 });
  }, [identity.id]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [synonymRows, setSynonymRows] = useState<
    IdentityHistoricalNameResponse[]
  >([]);
  const [kewData, setKewData] = useState<KewIdentityDataResponse | null>(null);
  const [kewSynonymsExpandedId, setKewSynonymsExpandedId] = useState<
    string | null
  >(null);
  const kewSynonymsExpanded = kewSynonymsExpandedId === identity.id;
  const [addingSynonym, setAddingSynonym] = useState(false);
  const [newSynonymName, setNewSynonymName] = useState("");
  const [synonymBusy, setSynonymBusy] = useState(false);
  const [synonymError, setSynonymError] = useState<string | null>(null);
  if (lastRouteTab !== initialTab) {
    setLastRouteTab(initialTab);
    if (initialTab === "edit" && !editing) {
      setEditorPart(editorPartFromRoute());
      setReviewWcvp(wcvpReviewFromRoute());
      setEditing(true);
    } else if (initialTab !== "edit") {
      setTab(identitySection(initialTab));
      if (opensReferenceAdvanced(initialTab)) setAdvancedOpen(true);
      const nextFilter = identityCollectionFilter(initialTab);
      if (nextFilter !== "all") setCollectionFilter(nextFilter);
      const nextMapLayer = identityMapLayer(initialTab);
      if (nextMapLayer) setMapLayer(nextMapLayer);
    }
  }

  const unsavedGuard = useUnsavedChangesGuard({
    title: t("botanicalIdentityScreen.discardUnsavedBotanicalIdentityChanges"),
  });
  const detailParams = new URLSearchParams();
  if (tab !== "overview") detailParams.set("tab", tab);
  const currentTaxonomyReturn = taxonomyReturnHash();
  if (currentTaxonomyReturn)
    detailParams.set("taxonomy_return", currentTaxonomyReturn);
  const detailQuery = detailParams.toString();
  const detailHash = `#/identities/${identity.id}${detailQuery ? `?${detailQuery}` : ""}`;
  const edit = useEditRoute({
    routeIsEdit: editing || initialTab === "edit",
    canClose: () => !editState.current.pending,
    isDirty: () => editState.current.dirty,
    requestDiscard: (proceed, cancel) => {
      unsavedGuard.confirm(true, proceed, { onCancel: cancel });
    },
    onDismiss: () => {
      setEditing(false);
      editState.current = { dirty: false, pending: false };
      // Each part of the editor saves on its own, so read the page again.
      setTaxonomyAttempt((n) => n + 1);
    },
    detailHash,
  });
  useEffect(() => {
    if (!editing) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (editState.current.dirty || editState.current.pending)
        event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
    };
  }, [editing]);

  useEffect(() => {
    if (
      !authorized ||
      !["overview", "collection", "photos", "activity"].includes(tab) ||
      loadedCollectionIdentity.current === identity.id
    )
      return;
    const controller = new AbortController();
    setCollection({ status: "loading" });
    void getIdentityCollection(identity.id, capability, controller.signal)
      .then((value) => {
        if (!Array.isArray(value.seed_lots)) return;
        loadedCollectionIdentity.current = identity.id;
        setCollection({ status: "ready", value });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
          return;
        }
        setCollection({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    identity.id,
    tab,
    collectionAttempt,
    sessionExpired,
  ]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void Promise.allSettled([
      getIdentityTaxonomy(identity.id, capability, controller.signal),
      getBotanicalProfile(identity.id, capability, controller.signal),
      listBotanicalNativeRanges(identity.id, capability, controller.signal),
    ]).then(([taxonomy, profile, ranges]) => {
      if (controller.signal.aborted) return;
      for (const result of [taxonomy, profile, ranges]) {
        if (
          result.status === "rejected" &&
          result.reason instanceof ApiError &&
          result.reason.status === 401
        ) {
          sessionExpired();
          return;
        }
      }
      if (
        [taxonomy, profile, ranges].some(
          (result) =>
            result.status === "rejected" &&
            isExpectedAuthCancellation(result.reason),
        )
      )
        return;
      setOverviewMeta({
        taxonomy: taxonomy.status === "fulfilled" ? taxonomy.value : null,
        profile: profile.status === "fulfilled" ? profile.value : null,
        nativeRanges:
          ranges.status === "fulfilled" && Array.isArray(ranges.value)
            ? ranges.value
            : null,
      });
    });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    identity.id,
    identity.updated_at,
    taxonomyAttempt,
    sessionExpired,
  ]);

  useEffect(() => {
    const controller = new AbortController();
    void listBotanicalIdentitySynonyms(
      identity.id,
      undefined,
      capability,
      controller.signal,
    )
      .then((rows) => {
        if (!controller.signal.aborted) setSynonymRows(rows);
      })
      .catch(() => {
        // Keep overview usable if synonym list is not loaded.
      });
    return () => {
      controller.abort();
    };
  }, [identity.id, identity.updated_at, capability]);

  useEffect(() => {
    const controller = new AbortController();
    void getWcvpKewData(identity.id, capability, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setKewData(data);
      })
      .catch(() => {
        // Failure here never hides the owner's synonyms or native range.
        if (!controller.signal.aborted) setKewData(null);
      });
    return () => {
      controller.abort();
    };
  }, [identity.id, identity.updated_at, capability, taxonomyAttempt]);

  async function saveQuickSynonym(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newSynonymName.trim();
    if (!trimmed || synonymBusy || !csrfToken) return;
    setSynonymBusy(true);
    setSynonymError(null);
    try {
      await createBotanicalIdentitySynonym(
        identity.id,
        { scientific_name: trimmed },
        csrfToken,
        capability,
      );
      setNewSynonymName("");
      setAddingSynonym(false);
      const refreshed = await getBotanicalIdentity(identity.id, capability);
      await onSaved(refreshed);
      const rows = await listBotanicalIdentitySynonyms(
        identity.id,
        undefined,
        capability,
      );
      setSynonymRows(rows);
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setSynonymError(
        error instanceof ApiError && error.status === 422
          ? validationMessages(error).join(" ")
          : t("botanicalIdentityScreen.florabaseCouldNotSaveThis"),
      );
    } finally {
      setSynonymBusy(false);
    }
  }

  async function removeQuickSynonym(nameId: string) {
    if (synonymBusy || !csrfToken) return;
    setSynonymBusy(true);
    setSynonymError(null);
    try {
      await deleteBotanicalIdentitySynonym(
        identity.id,
        nameId,
        csrfToken,
        capability,
      );
      const refreshed = await getBotanicalIdentity(identity.id, capability);
      await onSaved(refreshed);
      const rows = await listBotanicalIdentitySynonyms(
        identity.id,
        undefined,
        capability,
      );
      setSynonymRows(rows);
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setSynonymError(t("botanicalIdentityScreen.florabaseCouldNotSaveThis"));
    } finally {
      setSynonymBusy(false);
    }
  }

  const counts = collection.status === "ready" ? collection.value : null;
  useEffect(() => {
    const anchor = identityAnchor(initialTab);
    if (anchor) return scrollToAnchor(anchor);
  }, [initialTab, counts]);

  const taxonomyReturn = taxonomyReturnHash();
  const taxonomyContext = taxonomyReturn
    ? `&taxonomy_return=${encodeURIComponent(taxonomyReturn)}`
    : "";
  const selectTab = (next: IdentityTab) => {
    setTab(next);
    const params = new URLSearchParams(window.location.hash.split("?", 2)[1]);
    if (next !== "overview") params.set("tab", next);
    else params.delete("tab");
    for (const key of Array.from(params.keys())) {
      if (key.startsWith("journal_")) params.delete(key);
    }
    const query = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      `#/identities/${identity.id}${query ? `?${query}` : ""}`,
    );
  };
  const openReferenceAdvanced = (anchor: string) => {
    setAdvancedOpen(true);
    selectTab("reference");
    scrollToAnchor(anchor);
  };
  const openCollectionFilter = (kind: IdentityCollectionFilter) => {
    setCollectionFilter(kind);
    selectTab("collection");
  };
  const openIdentityEditor = (
    part: IdentityEditorPart = "identity",
    trigger?: HTMLButtonElement | null,
    suggestion: IdentityNameSuggestion | null = null,
    wcvp = false,
  ) => {
    if (trigger) editTrigger.current = trigger;
    setEditorPart(part);
    setReviewWcvp(wcvp);
    setNameSuggestion(suggestion);
    setEditing(true);
    edit.open(`#/identities/${identity.id}?tab=edit`);
  };

  const hasActiveSeed = Boolean(
    counts?.seed_lots.some((lot) => lot.lifecycle === "active"),
  );
  const collectionTotal = counts
    ? counts.seed_lots.length +
      counts.sowings.length +
      counts.plants.length +
      counts.plant_groups.length +
      counts.harvests.length
    : undefined;
  const kewSynonyms = kewData?.available ? (kewData.synonyms ?? []) : [];
  const hasOwnerSynonyms =
    synonymRows.length > 0 || (identity.synonyms ?? []).length > 0;
  const hasSynonyms = hasOwnerSynonyms || kewSynonyms.length > 0;
  const kewSpeciesCaption =
    kewData?.available &&
    kewData.taxon_name &&
    (Boolean(identity.cultivar_name) ||
      kewData.taxon_name.trim().toLocaleLowerCase() !==
        identity.scientific_name.trim().toLocaleLowerCase())
      ? kewData.taxon_name
      : null;
  const visibleKewSynonyms = kewSynonymsExpanded
    ? kewSynonyms
    : kewSynonyms.slice(0, 5);
  const taxonomyLink = overviewMeta?.taxonomy?.link ?? null;
  const acceptedTaxon = taxonomyLink?.evidence.classification.at(-1);
  const nativeRanges = overviewMeta?.nativeRanges ?? null;
  const description = overviewMeta?.profile?.description ?? null;
  // A profile written by hand has no entry here, whatever the index type says.
  const descriptionSource: { provider: string } | undefined =
    overviewMeta?.profile?.attributions?.description;
  const contributions = overviewMeta && {
    ranges: nativeRanges && {
      total: nativeRanges.length,
      fromWcvp: nativeRanges.filter((range) => range.coverage).length,
    },
    description: !description
      ? null
      : descriptionSource?.provider === "wikipedia"
        ? ("wikipedia" as const)
        : ("other" as const),
  };
  const taxonomyFamily = taxonomyLink?.evidence.classification.find(
    (taxon) => taxon.rank.toLowerCase() === "family",
  )?.scientific_name;
  const taxonomyAuthorship = taxonomyLink?.evidence.taxon.authorship ?? null;

  const headerPrimaryAction = hasActiveSeed ? (
    <button
      className="button--primary"
      type="button"
      onClick={() => {
        setSourceAction("sowing");
      }}
    >
      {t("botanicalIdentityScreen.startSowing")}
    </button>
  ) : (
    <OverflowMenu
      label={t("botanicalIdentityScreen.addToCollection")}
      ariaLabel={t("botanicalIdentityScreen.addToCollectionPlain")}
    >
      <div className="identity-add-items">
        <IdentityTaskLink
          href={`#/seeds?action=create&identity=${identity.id}`}
        >
          {t("botanicalIdentityScreen.addSeedLot")}
        </IdentityTaskLink>
        <IdentityTaskLink href={`#/cuttings/new?identity=${identity.id}`}>
          {t("botanicalIdentityScreen.addCuttings")}
        </IdentityTaskLink>
        <button
          type="button"
          className="button--quiet"
          onClick={() => {
            setSourceAction("sowing");
          }}
        >
          {t("botanicalIdentityScreen.startSowing")}
        </button>
        <IdentityTaskLink
          href={`#/plants?action=create&identity=${identity.id}&kind=plant`}
        >
          {t("botanicalIdentityScreen.addPlant")}
        </IdentityTaskLink>
        <IdentityTaskLink
          href={`#/plants?action=create&identity=${identity.id}&kind=group`}
        >
          {t("botanicalIdentityScreen.addPlantGroup")}
        </IdentityTaskLink>
        <button
          type="button"
          className="button--quiet"
          onClick={() => {
            setSourceAction("harvest");
          }}
        >
          {t("botanicalIdentityScreen.recordHarvest")}
        </button>
      </div>
    </OverflowMenu>
  );

  const headerStats: RecordStatItem[] = counts
    ? [
        {
          id: "seeds",
          label: t("botanicalIdentityScreen.seedLots"),
          value: String(counts.seed_lots.length),
          sublabel: t("botanicalIdentityScreen.active", {
            active: String(
              counts.seed_lots.filter((r) => r.lifecycle === "active").length,
            ),
          }),
          onClick: () => {
            openCollectionFilter("seeds");
          },
        },
        {
          id: "sowings",
          label: t("botanicalIdentityScreen.sowings"),
          value: String(counts.sowings.length),
          sublabel: t("botanicalIdentityScreen.active", {
            active: String(
              counts.sowings.filter((r) => r.lifecycle === "active").length,
            ),
          }),
          onClick: () => {
            openCollectionFilter("sowings");
          },
        },
        {
          id: "plants",
          label: t("botanicalIdentityScreen.plants"),
          value: String(counts.plants.length),
          sublabel: t("botanicalIdentityScreen.active", {
            active: String(
              counts.plants.filter((r) => r.lifecycle === "active").length,
            ),
          }),
          onClick: () => {
            openCollectionFilter("plants");
          },
        },
        {
          id: "groups",
          label: t("botanicalIdentityScreen.plantGroups"),
          value: String(counts.plant_groups.length),
          sublabel: t("botanicalIdentityScreen.active", {
            active: String(
              counts.plant_groups.filter((r) => r.lifecycle === "active")
                .length,
            ),
          }),
          onClick: () => {
            openCollectionFilter("groups");
          },
        },
        {
          id: "harvests",
          label: t("botanicalIdentityScreen.harvests"),
          value: String(counts.harvests.length),
          onClick: () => {
            openCollectionFilter("harvests");
          },
        },
      ]
    : [];

  return (
    <section
      aria-labelledby="identity-summary-title"
      className={`collection-detail ui-detail-page identity-detail-stack${editing ? " identity-detail-stack--editing" : ""}`}
    >
      {sourceAction && (
        <IdentitySourceAction
          key={sourceAction}
          identityId={identity.id}
          kind={sourceAction}
          dialogOnly
          onDismiss={() => {
            setSourceAction(null);
          }}
        />
      )}
      {recheckOpen && (
        <TaxonomyRecheckDialog
          scope="all"
          identityIds={recheckIdentityIds}
          onClose={() => {
            setRecheckOpen(false);
          }}
          onApplied={() => {
            setTaxonomyAttempt((n) => n + 1);
            void getBotanicalIdentity(identity.id, capability)
              .then((refreshed) => onSaved(refreshed))
              .catch(() => undefined);
          }}
        />
      )}
      <div
        className="collection-context-page record-detail-shell"
        inert={editing}
        aria-hidden={editing || undefined}
      >
        <RecordFrame
          breadcrumbs={[
            {
              label: t("botanicalIdentityScreen.explore"),
              href: "#/explore",
            },
            {
              label: t("botanicalIdentityScreen.botanicalIdentities"),
              href: directoryHref,
            },
            { label: identity.display_label },
          ]}
          navControls={
            <div className="identity-nav-controls">
              {taxonomyReturn && (
                <a className="identity-taxonomy-return" href={taxonomyReturn}>
                  {t("botanicalIdentityScreen.returnToTaxonomy")}
                </a>
              )}
              {(adjacent.previous ?? adjacent.next) && (
                <nav
                  aria-label={t(
                    "botanicalIdentityScreen.adjacentBotanicalIdentities",
                  )}
                  className="identity-record-navigation"
                >
                  {adjacent.previous ? (
                    <a
                      title={adjacent.previous.display_label}
                      aria-label={t(
                        "botanicalIdentityScreen.previousIdentity",
                        {
                          display_label: adjacent.previous.display_label,
                        },
                      )}
                      href={`#/identities/${adjacent.previous.id}?tab=${tab}${taxonomyContext}`}
                    >
                      {t("botanicalIdentityScreen.previous")}{" "}
                      <span className="identity-record-navigation__name">
                        · <IdentityName identity={adjacent.previous} />
                      </span>
                    </a>
                  ) : (
                    <span />
                  )}
                  {adjacent.next && (
                    <a
                      title={adjacent.next.display_label}
                      aria-label={t("botanicalIdentityScreen.nextIdentity", {
                        display_label: adjacent.next.display_label,
                      })}
                      href={`#/identities/${adjacent.next.id}?tab=${tab}${taxonomyContext}`}
                    >
                      {t("botanicalIdentityScreen.next")}{" "}
                      <span className="identity-record-navigation__name">
                        · <IdentityName identity={adjacent.next} />
                      </span>
                    </a>
                  )}
                </nav>
              )}
            </div>
          }
          kindLabel={t("botanicalIdentityScreen.botanicalIdentity")}
          title={<IdentityName identity={identity} />}
          titleId="identity-summary-title"
          headingRef={titleRef}
          thumbnail={
            <a
              className="identity-header-visual"
              href={`#/identities/${identity.id}?tab=photos`}
              aria-label={t("botanicalIdentityScreen.viewIdentityMedia")}
              onClick={(event) => {
                event.preventDefault();
                selectTab("photos");
              }}
            >
              <IdentityImage identity={identity} />
            </a>
          }
          status={
            wcvpReady && identity.needs_enrichment_review ? (
              <span
                className="identity-review-badge"
                title={t("botanicalIdentityScreen.needsEnrichmentReviewHint")}
              >
                {t("botanicalIdentityScreen.needsReview")}
              </span>
            ) : taxonomyLink && !taxonomyLink.stale ? (
              <span className="record-header__meta-chip">
                {t("botanicalIdentityScreen.wfoLinked")}
              </span>
            ) : undefined
          }
          subtitle={taxonomyFamily ? <span>{taxonomyFamily}</span> : undefined}
          primaryAction={headerPrimaryAction}
          editLabel={t("botanicalIdentityScreen.editBotanicalIdentity")}
          onEdit={(trigger) => {
            openIdentityEditor("identity", trigger);
          }}
          actions={[
            {
              id: "add-seed",
              label: t("botanicalIdentityScreen.addSeedLot"),
              href: `#/seeds?action=create&identity=${identity.id}`,
            },
            {
              id: "add-cuttings",
              label: t("botanicalIdentityScreen.addCuttings"),
              href: `#/cuttings/new?identity=${identity.id}`,
            },
            {
              id: "start-sowing",
              label: t("botanicalIdentityScreen.startSowing"),
              onSelect: () => {
                setSourceAction("sowing");
              },
            },
            {
              id: "add-plant",
              label: t("botanicalIdentityScreen.addPlant"),
              href: `#/plants?action=create&identity=${identity.id}&kind=plant`,
            },
            {
              id: "add-group",
              label: t("botanicalIdentityScreen.addPlantGroup"),
              href: `#/plants?action=create&identity=${identity.id}&kind=group`,
            },
            {
              id: "record-harvest",
              label: t("botanicalIdentityScreen.recordHarvest"),
              onSelect: () => {
                setSourceAction("harvest");
              },
            },
            {
              id: "recheck-taxonomy",
              label: t("botanicalIdentityScreen.recheckTaxonomy"),
              icon: "refresh",
              onSelect: () => {
                setRecheckOpen(true);
              },
            },
          ]}
          deleteAction={{
            id: "delete",
            label: t("botanicalIdentityScreen.deleteBotanicalIdentity"),
            danger: true,
            onSelect: () => {
              setConfirmDelete(true);
            },
          }}
          stats={headerStats}
          tabs={[
            {
              id: "overview" as const,
              label: t("botanicalIdentityScreen.tabOverview"),
            },
            {
              id: "about" as const,
              label: t("botanicalIdentityScreen.tabAbout"),
            },
            {
              id: "collection" as const,
              label: t("botanicalIdentityScreen.tabCollection"),
              count: collectionTotal,
            },
            {
              id: "reference" as const,
              label: t("botanicalIdentityScreen.tabReference"),
            },
            {
              id: "maps" as const,
              label: t("botanicalIdentityScreen.tabMaps"),
            },
            {
              id: "photos" as const,
              label: t("botanicalIdentityScreen.tabPhotos"),
            },
            {
              id: "activity" as const,
              label: t("botanicalIdentityScreen.tabActivity"),
              count: counts?.events.length,
            },
          ]}
          activeTab={tab}
          onSelectTab={selectTab}
        />
        <div className="identity-detail-main">
          {identity.merged_into_id && (
            <div className="notice" role="status">
              <p>
                {t.rich(
                  "botanicalIdentityScreen.thisBotanicalIdentityHasBeen",
                  {
                    a: (chunks) => (
                      <a href={`#/identities/${identity.merged_into_id ?? ""}`}>
                        {chunks}
                      </a>
                    ),
                  },
                )}
              </p>
            </div>
          )}
          <>
            {["overview", "collection", "photos", "activity"].includes(tab) &&
              collection.status === "loading" && (
                <p role="status">
                  {t("botanicalIdentityScreen.loadingCollectionContext")}
                </p>
              )}
            {["overview", "collection", "photos", "activity"].includes(tab) &&
              collection.status === "error" && (
                <div className="notice notice--error" role="alert">
                  <p>
                    {t("botanicalIdentityScreen.florabaseCouldNotLoadThis")}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setCollectionAttempt((n) => n + 1);
                    }}
                  >
                    {t("botanicalIdentityScreen.retryCollection")}
                  </button>
                </div>
              )}
            {tab === "overview" && (
              <div
                id="panel-overview"
                className="detail-tab-panel"
                role="tabpanel"
                aria-labelledby="tab-overview"
              >
                <div className="record-overview-grid">
                  <div className="record-overview-grid__details">
                    <FactsList
                      heading={t("botanicalIdentityScreen.sheetHeading")}
                      headingId="identity-sheet-title"
                      rows={[
                        {
                          id: "name",
                          label: t("botanicalIdentityScreen.scientificName"),
                          value: (
                            <span>
                              <IdentityName identity={identity} />
                              {(() => {
                                const author =
                                  identity.authorship ?? taxonomyAuthorship;
                                return author ? ` ${author}` : "";
                              })()}
                              {identity.trade_name && (
                                <span className="identity-trade-name">
                                  {" · "}
                                  {identity.trade_name}
                                </span>
                              )}
                            </span>
                          ),
                        },
                        {
                          id: "common-name",
                          label: t("botanicalIdentityScreen.commonName"),
                          // R1: locale-aware common name with common_name cache fallback
                          value: (() => {
                            const primary = preferredCommonName(
                              identity,
                              activeLocale(),
                            );
                            const extras = (identity.common_names ?? []).filter(
                              (entry) => entry.name !== primary,
                            );
                            return (
                              <span data-slot="common-names-future">
                                {primary ? (
                                  <>
                                    <span>{primary}</span>
                                    {extras.length > 0 && (
                                      <span className="identity-common-names-extra">
                                        {" · "}
                                        {extras
                                          .map((entry) =>
                                            entry.language
                                              ? `${entry.name} (${entry.language.toUpperCase()})`
                                              : entry.name,
                                          )
                                          .join(", ")}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <NotRecordedInline
                                    onAction={() => {
                                      openIdentityEditor("identity");
                                    }}
                                  />
                                )}
                              </span>
                            );
                          })(),
                        },
                        {
                          id: "synonyms",
                          label: t(
                            "botanicalIdentityScreen.synonymsFormerNames",
                          ),
                          value: (
                            <div className="identity-overview-synonyms">
                              {synonymRows.length > 0 ? (
                                <ul className="identity-synonym-chips">
                                  {synonymRows.map((row) => (
                                    <li
                                      key={row.id}
                                      className="identity-synonym-chip"
                                    >
                                      <em>{row.scientific_name}</em>
                                      {row.status_kind === "operator_synonym" &&
                                      canWrite ? (
                                        <button
                                          type="button"
                                          className="ghost small"
                                          disabled={synonymBusy}
                                          aria-label={`${t("names.removeSynonym")} ${row.scientific_name}`}
                                          onClick={() =>
                                            void removeQuickSynonym(row.id)
                                          }
                                        >
                                          {t("names.removeSynonym")}
                                        </button>
                                      ) : null}
                                    </li>
                                  ))}
                                </ul>
                              ) : identity.synonyms &&
                                identity.synonyms.length > 0 ? (
                                <span>
                                  {identity.synonyms.map((name, idx) => (
                                    <span key={`${name}-${String(idx)}`}>
                                      {idx > 0 ? ", " : ""}
                                      <em>{name}</em>
                                    </span>
                                  ))}
                                </span>
                              ) : addingSynonym ||
                                kewSynonyms.length > 0 ? null : (
                                <NotRecordedInline
                                  onAction={() => {
                                    setAddingSynonym(true);
                                  }}
                                />
                              )}
                              {hasSynonyms && canWrite && !addingSynonym && (
                                <button
                                  type="button"
                                  className="ghost small"
                                  onClick={() => {
                                    setAddingSynonym(true);
                                  }}
                                >
                                  {t("names.addSynonym")}
                                </button>
                              )}
                              {kewSynonyms.length > 0 && (
                                <div className="identity-kew-synonyms">
                                  <p className="identity-kew-synonyms__heading">
                                    {kewSpeciesCaption
                                      ? t("names.fromKewSpecies", {
                                          taxon: kewSpeciesCaption,
                                        })
                                      : t("names.fromKew")}
                                  </p>
                                  <ul className="identity-synonym-chips identity-synonym-chips--kew">
                                    {visibleKewSynonyms.map((syn) => (
                                      <li
                                        key={syn.name}
                                        className="identity-synonym-chip identity-synonym-chip--readonly"
                                      >
                                        <em>{syn.name}</em>
                                      </li>
                                    ))}
                                  </ul>
                                  {kewSynonyms.length > 5 && (
                                    <button
                                      type="button"
                                      className="ghost small"
                                      aria-expanded={kewSynonymsExpanded}
                                      onClick={() => {
                                        setKewSynonymsExpandedId((prev) =>
                                          prev === identity.id
                                            ? null
                                            : identity.id,
                                        );
                                      }}
                                    >
                                      {kewSynonymsExpanded
                                        ? t("names.showFewerSynonyms")
                                        : t("names.showAllSynonyms", {
                                            count: kewSynonyms.length,
                                          })}
                                    </button>
                                  )}
                                  {kewData?.source?.version && (
                                    <p className="identity-kew-synonyms__attribution">
                                      {t("names.kewAttribution", {
                                        version: kewData.source.version,
                                      })}
                                    </p>
                                  )}
                                </div>
                              )}
                              {addingSynonym && (
                                <form
                                  className="identity-quick-synonym-form"
                                  onSubmit={(event) =>
                                    void saveQuickSynonym(event)
                                  }
                                >
                                  <input
                                    type="text"
                                    maxLength={255}
                                    value={newSynonymName}
                                    disabled={synonymBusy}
                                    placeholder={t("names.synonymPlaceholder")}
                                    aria-label={t("names.addSynonym")}
                                    onChange={(event) => {
                                      setNewSynonymName(
                                        event.currentTarget.value,
                                      );
                                    }}
                                  />
                                  <button
                                    type="submit"
                                    className="small"
                                    disabled={
                                      synonymBusy || !newSynonymName.trim()
                                    }
                                  >
                                    {t("names.saveSynonym")}
                                  </button>
                                  <button
                                    type="button"
                                    className="ghost small"
                                    disabled={synonymBusy}
                                    onClick={() => {
                                      setAddingSynonym(false);
                                      setNewSynonymName("");
                                      setSynonymError(null);
                                    }}
                                  >
                                    {t("botanicalIdentityScreen.cancel")}
                                  </button>
                                </form>
                              )}
                              {synonymError && (
                                <p role="alert" className="field-error">
                                  {synonymError}
                                </p>
                              )}
                            </div>
                          ),
                        },
                        {
                          id: "taxonomy",
                          label: t("botanicalIdentityScreen.taxonomyLabel"),
                          value: taxonomyLink ? (
                            <span>
                              {taxonomyLink.evidence.taxon.scientific_name}
                              {taxonomyLink.stale
                                ? ` · ${t("botanicalIdentityScreen.needsReview")}`
                                : ` · ${t("botanicalIdentityScreen.wfoLinked")}`}{" "}
                              ·{" "}
                              <a
                                href={`#/taxonomy?taxon=${taxonomyLink.evidence.classification.at(-1)?.source_taxon_id ?? ""}`}
                              >
                                {t("botanicalIdentityScreen.viewInTaxonomy")}
                              </a>
                            </span>
                          ) : (
                            <NotRecordedInline
                              actionLabel={t(
                                "botanicalIdentityScreen.linkAction",
                              )}
                              onAction={() => {
                                openReferenceAdvanced("identity-advanced");
                              }}
                            />
                          ),
                        },
                        {
                          id: "native-range",
                          label: t("botanicalIdentityScreen.nativeRange"),
                          value:
                            nativeRanges && nativeRanges.length > 0 ? (
                              <span>
                                {t(
                                  "botanicalIdentityScreen.recordedNativeAreasCount",
                                  {
                                    count: nativeRanges.length,
                                  },
                                )}{" "}
                                ·{" "}
                                <button
                                  type="button"
                                  className="facts-list__inline-action"
                                  onClick={() => {
                                    setMapLayer("native-range");
                                    selectTab("maps");
                                  }}
                                >
                                  {t("botanicalIdentityScreen.viewOnMap")}
                                </button>
                              </span>
                            ) : (
                              <NotRecordedInline
                                onAction={() => {
                                  openIdentityEditor("native-range");
                                }}
                              />
                            ),
                        },
                        {
                          id: "description",
                          label: t("botanicalIdentityScreen.descriptionLabel"),
                          value: description ? (
                            <span>
                              {description.length > 220
                                ? `${description.slice(0, 220)}…`
                                : description}{" "}
                              ·{" "}
                              <button
                                type="button"
                                className="facts-list__inline-action"
                                onClick={() => {
                                  selectTab("reference");
                                }}
                              >
                                {t("botanicalIdentityScreen.readReference")}
                              </button>
                            </span>
                          ) : (
                            <NotRecordedInline
                              onAction={() => {
                                openIdentityEditor("reference");
                              }}
                            />
                          ),
                        },
                        {
                          id: "lineage",
                          label: t("botanicalIdentityScreen.lineageLabel"),
                          value: (
                            <a href={identityLineageHref(identity.id)}>
                              {t(
                                "botanicalIdentityScreen.exploreTheRecordedLineageOf",
                              )}
                            </a>
                          ),
                        },
                      ]}
                    />
                    <details className="identity-record-metadata">
                      <summary>
                        {t("botanicalIdentityScreen.recordMetadata")}
                      </summary>
                      <dl>
                        <dt>{t("botanicalIdentityScreen.created")}</dt>
                        <dd>
                          {formatDateTime(
                            new Date(identity.created_at),
                            undefined,
                            "device",
                          )}
                        </dd>
                        <dt>{t("botanicalIdentityScreen.lastUpdated")}</dt>
                        <dd>
                          {formatDateTime(
                            new Date(identity.updated_at),
                            undefined,
                            "device",
                          )}
                        </dd>
                      </dl>
                    </details>
                  </div>
                  <div className="record-overview-grid__activity">
                    <section
                      className="activity-timeline activity-timeline--compact"
                      aria-labelledby="identity-recent-activity-heading"
                    >
                      <div className="activity-timeline__header">
                        <h2 id="identity-recent-activity-heading">
                          {t("botanicalIdentityScreen.recentActivity")}
                        </h2>
                        {counts && counts.events.length > 0 && (
                          <div className="activity-timeline__actions">
                            <button
                              type="button"
                              className="facts-list__inline-action"
                              onClick={() => {
                                selectTab("activity");
                              }}
                            >
                              {t("botanicalIdentityScreen.viewAllActivity")}
                            </button>
                          </div>
                        )}
                      </div>
                      {counts && counts.events.length > 0 ? (
                        <EventFeed
                          compact
                          journal
                          identityContextId={identity.id}
                          events={counts.events.slice(0, 4)}
                        />
                      ) : (
                        <p className="detail-empty-hint">
                          {t(
                            "botanicalIdentityScreen.noEventsRecordedForLinked",
                          )}
                        </p>
                      )}
                    </section>
                  </div>
                </div>
              </div>
            )}
            {tab === "collection" && counts && (
              <section
                id="panel-collection"
                className="detail-tab-panel identity-collection-panel"
                role="tabpanel"
                aria-labelledby="tab-collection"
              >
                {(() => {
                  interface CollectionRow {
                    id: string;
                    kind: Exclude<IdentityCollectionFilter, "all">;
                    kindLabel: string;
                    title: string;
                    href: string;
                    date: string;
                    lifecycle?: string;
                  }
                  const allRows: CollectionRow[] = [
                    ...counts.seed_lots.map((lot) => ({
                      id: `seed-${lot.id}`,
                      kind: "seeds" as const,
                      kindLabel: t("botanicalIdentityScreen.kindSeedLot"),
                      title:
                        lot.label ??
                        t("identityCollectionHub.unlabelledSeedLot"),
                      href: `#/seeds/${lot.id}`,
                      date: lot.acquisition_date
                        ? formatPartialDate(lot.acquisition_date)
                        : "—",
                      lifecycle: lot.lifecycle,
                    })),
                    ...counts.sowings.map((sowing) => ({
                      id: `sowing-${sowing.id}`,
                      kind: "sowings" as const,
                      kindLabel: t("botanicalIdentityScreen.kindSowing"),
                      title:
                        sowing.label ??
                        t("identityCollectionHub.unlabelledSowing"),
                      href: `#/sowings/${sowing.id}`,
                      date: sowing.sowing_date
                        ? formatPartialDate(sowing.sowing_date)
                        : "—",
                      lifecycle: sowing.lifecycle,
                    })),
                    ...counts.plants.map((plant) => ({
                      id: `plant-${plant.id}`,
                      kind: "plants" as const,
                      kindLabel: t("botanicalIdentityScreen.kindPlant"),
                      title:
                        plant.label ?? plant.botanical_identity.display_label,
                      href: `#/plants/${plant.id}`,
                      date: plant.collection_entry_date
                        ? formatPartialDate(plant.collection_entry_date)
                        : "—",
                      lifecycle: plant.lifecycle,
                    })),
                    ...counts.plant_groups.map((group) => ({
                      id: `group-${group.id}`,
                      kind: "groups" as const,
                      kindLabel: t("botanicalIdentityScreen.kindPlantGroup"),
                      title:
                        group.label ?? group.botanical_identity.display_label,
                      href: `#/plant-groups/${group.id}`,
                      date: group.collection_entry_date
                        ? formatPartialDate(group.collection_entry_date)
                        : "—",
                      lifecycle: group.lifecycle,
                    })),
                    ...counts.harvests.map((harvest) => ({
                      id: `harvest-${harvest.id}`,
                      kind: "harvests" as const,
                      kindLabel: t("botanicalIdentityScreen.kindHarvest"),
                      title:
                        harvest.display_title ||
                        t("botanicalIdentityScreen.kindHarvest"),
                      href: `#/harvests/${harvest.id}`,
                      date: harvest.occurred_on
                        ? formatPartialDate(harvest.occurred_on)
                        : "—",
                    })),
                  ];
                  const filteredRows =
                    collectionFilter === "all"
                      ? allRows
                      : allRows.filter((row) => row.kind === collectionFilter);
                  const filters: {
                    id: IdentityCollectionFilter;
                    label: string;
                    count: number;
                  }[] = [
                    {
                      id: "all",
                      label: t("botanicalIdentityScreen.filterAll"),
                      count: allRows.length,
                    },
                    {
                      id: "seeds",
                      label: t("botanicalIdentityScreen.seedLots"),
                      count: counts.seed_lots.length,
                    },
                    {
                      id: "sowings",
                      label: t("botanicalIdentityScreen.sowings"),
                      count: counts.sowings.length,
                    },
                    {
                      id: "plants",
                      label: t("botanicalIdentityScreen.plants"),
                      count: counts.plants.length,
                    },
                    {
                      id: "groups",
                      label: t("botanicalIdentityScreen.plantGroups"),
                      count: counts.plant_groups.length,
                    },
                    {
                      id: "harvests",
                      label: t("botanicalIdentityScreen.harvests"),
                      count: counts.harvests.length,
                    },
                  ];
                  return (
                    <>
                      <div
                        className="identity-collection-filters"
                        role="group"
                        aria-label={t(
                          "botanicalIdentityScreen.filterCollectionRecords",
                        )}
                      >
                        {filters.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className="identity-maps-toggle"
                            aria-pressed={collectionFilter === item.id}
                            onClick={() => {
                              setCollectionFilter(item.id);
                            }}
                          >
                            <span>{item.label}</span>
                            <span
                              className="identity-maps-toggle__count"
                              aria-hidden="true"
                            >
                              {item.count}
                            </span>
                          </button>
                        ))}
                        {collectionFilter !== "all" && (
                          <a
                            className="identity-maps-explore-link"
                            href={identityDirectory(
                              collectionFilter,
                              identity.id,
                            )}
                          >
                            {t("botanicalIdentityScreen.openInDirectory")}
                          </a>
                        )}
                      </div>
                      <RecordTable
                        summary={t(
                          "botanicalIdentityScreen.collectionTableSummary",
                          {
                            count: filteredRows.length,
                          },
                        )}
                        emptyMessage={t(
                          "botanicalIdentityScreen.noMatchingCollectionRecords",
                        )}
                        rows={filteredRows}
                        columns={[
                          {
                            id: "kind",
                            header: t("botanicalIdentityScreen.columnType"),
                            render: (row) => row.kindLabel,
                          },
                          {
                            id: "record",
                            header: t("botanicalIdentityScreen.columnRecord"),
                            render: (row) => <a href={row.href}>{row.title}</a>,
                          },
                          {
                            id: "date",
                            header: t("botanicalIdentityScreen.columnDate"),
                            render: (row) => row.date,
                          },
                          {
                            id: "status",
                            header: t("botanicalIdentityScreen.columnStatus"),
                            render: (row) =>
                              row.lifecycle ? (
                                <LifecycleStatus state={row.lifecycle}>
                                  {row.lifecycle}
                                </LifecycleStatus>
                              ) : (
                                "—"
                              ),
                          },
                        ]}
                      />
                      <p className="field-help">
                        {t(
                          "botanicalIdentityScreen.countsAreRecordsIncludingHistory",
                        )}
                      </p>
                    </>
                  );
                })()}
              </section>
            )}
            {tab === "about" && (
              <section
                id="panel-about"
                className="detail-tab-panel"
                role="tabpanel"
                aria-labelledby="tab-about"
              >
                <IdentityAbout
                  key={identity.id}
                  identity={identity}
                  csrfToken={csrfToken}
                />
              </section>
            )}
            {tab === "reference" && (
              <section
                id="panel-reference"
                className="detail-tab-panel identity-taxonomy"
                role="tabpanel"
                aria-labelledby="tab-reference"
              >
                <p className="field-help">
                  {t(
                    "botanicalIdentityScreen.theLocalBotanicalIdentityRemains",
                  )}
                </p>
                <IdentitySourcesPanel
                  key={identity.id}
                  identityId={identity.id}
                  csrfToken={csrfToken}
                  refreshKey={`${identity.updated_at}:${String(taxonomyAttempt)}`}
                  contributions={contributions}
                  staleLink={taxonomyLink?.stale ?? false}
                  onChanged={() => {
                    setTaxonomyAttempt((n) => n + 1);
                  }}
                  onOpenWfoReview={() => {
                    setRecheckOpen(true);
                  }}
                  onOpenGbifReview={() => {
                    openReferenceAdvanced("identity-source");
                  }}
                  onReviewRange={() => {
                    openIdentityEditor("native-range");
                  }}
                  onReviewWcvp={() => {
                    openIdentityEditor("native-range", undefined, null, true);
                  }}
                  onEditName={(suggestion) => {
                    openIdentityEditor("identity", undefined, suggestion);
                  }}
                  facts={
                    <BotanicalProfilePanel
                      identityId={identity.id}
                      refreshKey={taxonomyAttempt}
                      includeNativeRange={false}
                      onEditRequest={() => {
                        openIdentityEditor("reference");
                      }}
                      knownFacts={{
                        acceptedName: taxonomyLink && acceptedTaxon && (
                          <>
                            <em>{acceptedTaxon.scientific_name}</em>
                            {acceptedTaxon.authorship &&
                              ` ${acceptedTaxon.authorship}`}
                            <p className="profile-attribution">
                              {t("botanicalIdentityScreen.fromWfo", {
                                version: taxonomyLink.evidence.source.version,
                              })}
                            </p>
                          </>
                        ),
                        ranges: nativeRanges,
                        onViewMap: () => {
                          setMapLayer("native-range");
                          selectTab("maps");
                        },
                        onReviewRange: () => {
                          openIdentityEditor("native-range");
                        },
                      }}
                    />
                  }
                  advancedOpen={advancedOpen}
                  onAdvancedOpenChange={setAdvancedOpen}
                  advanced={
                    <>
                      <IdentityTaxonomyPanel
                        key={`${identity.id}:${identity.updated_at}:${String(taxonomyAttempt)}`}
                        identityId={identity.id}
                        scientificName={identity.scientific_name}
                        updatedAt={identity.updated_at}
                        collapseSearch
                        onRecheck={() => {
                          setRecheckOpen(true);
                        }}
                        onLinkChanged={() => {
                          setTaxonomyAttempt((n) => n + 1);
                        }}
                        onIdentityRefreshed={(refreshed) => {
                          void onSaved(refreshed);
                        }}
                      />
                      <IdentityReconciliationPanel
                        key={`reconciliation-${identity.id}`}
                        identity={identity}
                        csrfToken={csrfToken}
                        onIdentityUpdated={onSaved}
                      />
                      <section id="identity-source">
                        <ExternalBotanicalDataPanel
                          key={`external-${identity.id}:${identity.scientific_name}:${String(taxonomyAttempt)}`}
                          identityId={identity.id}
                          csrfToken={csrfToken}
                          scientificName={identity.scientific_name}
                          view="source"
                        />
                      </section>
                    </>
                  }
                />
              </section>
            )}
            {tab === "maps" && (
              <section
                id="panel-maps"
                className="detail-tab-panel"
                role="tabpanel"
                aria-labelledby="tab-maps"
              >
                <IdentityMaps
                  identity={identity}
                  csrfToken={csrfToken}
                  initialLayer={mapLayer}
                  onEditRange={() => {
                    openIdentityEditor("native-range");
                  }}
                  onLinkGbif={() => {
                    openReferenceAdvanced("identity-source");
                  }}
                />
              </section>
            )}
            {tab === "photos" && (
              <section
                id="panel-photos"
                className="detail-tab-panel"
                role="tabpanel"
                aria-labelledby="tab-photos"
              >
                <IdentityMedia
                  identity={identity}
                  csrfToken={csrfToken}
                  collection={counts}
                />
              </section>
            )}
            {counts && tab === "activity" && (
              <div
                id="panel-activity"
                className="detail-tab-panel"
                role="tabpanel"
                aria-labelledby="tab-activity"
              >
                <h2>{t("botanicalIdentityScreen.recordedHistory")}</h2>
                <p>
                  {t(
                    "botanicalIdentityScreen.observationsAndOperationalFactsIncluding",
                  )}
                </p>
                <p className="field-help">
                  {t(
                    "botanicalIdentityScreen.sowingAndGerminationRecordsRemain",
                  )}
                </p>
                <div className="actions">
                  <a href={identityDirectory("sowings", identity.id)}>
                    {t("botanicalIdentityScreen.viewAllSowings")}
                  </a>
                  <a href={identityDirectory("harvests", identity.id)}>
                    {t("botanicalIdentityScreen.viewAllHarvests")}
                  </a>
                  <a href="#/schedule">
                    {t("botanicalIdentityScreen.viewSchedule")}
                  </a>
                </div>
                <IdentityJournal
                  identityId={identity.id}
                  events={counts.events}
                />
              </div>
            )}
          </>
        </div>
      </div>
      {editing && (
        <IdentityEditor
          identity={identity}
          csrfToken={csrfToken}
          initialPart={editorPart}
          reviewWcvp={reviewWcvp}
          suggestion={nameSuggestion}
          onSaved={onSaved}
          onClose={() => {
            edit.close();
          }}
          onEditStateChange={onEditStateChange}
          returnFocusTo={editTrigger}
        />
      )}
      {confirmDelete && (
        <BotanicalIdentityDeleteDialog
          identity={identity}
          csrfToken={csrfToken}
          capability={capability}
          onSessionExpired={sessionExpired}
          onDeleted={onDeleted}
          onMerged={(survivorId) => {
            setConfirmDelete(false);
            window.location.hash = `#/identities/${survivorId}`;
          }}
          onClose={() => {
            setConfirmDelete(false);
          }}
        />
      )}
      {unsavedGuard.dialog}
    </section>
  );
}

export function BotanicalIdentityScreen({
  initialId,
  initialTab,
  startCreating = false,
}: { initialId?: string; initialTab?: string; startCreating?: boolean } = {}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [directory, setDirectory] = useState<DirectoryState>({
    status: "loading",
  });
  usePublishRecordIdentities(
    directory.status === "ready" ? directory.identities : undefined,
  );
  const view = useDirectoryView("botanical_identities");
  const filter = view.state.q;

  const setFilter = (value: string) => {
    view.update("q", value);
  };

  const directoryRef = useRef<HTMLUListElement>(null);
  const previousDetail = useRef(initialId);
  useEffect(() => {
    const previousId = previousDetail.current;
    previousDetail.current = initialId;
    if (!previousId || initialId) return;
    const frame = requestAnimationFrame(() => {
      if (
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement ||
        document.activeElement instanceof HTMLSelectElement
      )
        return;
      const trigger = Array.from(
        directoryRef.current?.querySelectorAll<HTMLButtonElement>(
          "[data-record-id]",
        ) ?? [],
      ).find((element) => element.dataset.recordId === previousId);
      trigger?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [initialId]);
  const [createState, setCreateState] = useState<CreateState>({
    status: "idle",
  });
  const [createErrors, setCreateErrors] = useState<FormError[]>([]);
  const [createNames, setCreateNames] = useState(blankIdentityNames);
  const resetCreation = useCallback(() => {
    setCreateState({ status: "idle" });
    setCreateErrors([]);
    setCreateNames(blankIdentityNames());
  }, []);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const {
    expanded: creationExpanded,
    triggerRef: creationTriggerRef,
    panelRef: creationPanelRef,
    open: openCreation,
    close: closeCreation,
    focusFirst: focusCreation,
  } = useCreationDisclosure();
  const dashboardCreationStarted = useRef(false);
  const previousCreateRoute = useRef(startCreating);
  useEffect(() => {
    if (previousCreateRoute.current && !startCreating && creationExpanded) {
      resetCreation();
      closeCreation();
    }
    previousCreateRoute.current = startCreating;
    if (!startCreating) dashboardCreationStarted.current = false;
  }, [startCreating, creationExpanded, closeCreation, resetCreation]);
  useEffect(() => {
    if (
      !startCreating ||
      directory.status !== "ready" ||
      dashboardCreationStarted.current
    )
      return;
    dashboardCreationStarted.current = true;
    resetCreation();
    openCreation();
  }, [directory.status, openCreation, startCreating, resetCreation]);
  const pending =
    createState.status === "submitting" ||
    createState.status === "loading-existing";
  const { dismiss: dismissCreation, discardDialog } = useFormDismissal({
    open: creationExpanded,
    busy: pending,
    isDirty: () =>
      JSON.stringify(createNames) !== JSON.stringify(blankIdentityNames()),
    onClose: () => {
      resetCreation();
      closeCreation();
    },
  });

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listBotanicalIdentities(capability, controller.signal)
      .then((value: unknown) => {
        if (!Array.isArray(value))
          throw new Error(
            t("botanicalIdentityScreen.invalidIdentityDirectoryResponse"),
          );
        const identities = value as BotanicalIdentityResponse[];
        setDirectory({ status: "ready", identities });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setDirectory(keepAfterFailedRead);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, loadAttempt]);

  const [fallbackDetail, setFallbackDetail] = useState<
    | { id: string; status: "ready"; identity: BotanicalIdentityResponse }
    | { id: string; status: "missing" }
    | { id: string; status: "error" }
    | null
  >(null);
  const [wcvpAvailable, setWcvpAvailable] = useState(false);

  const anyNeedsEnrichmentReview = useMemo(() => {
    if (
      directory.status === "ready" &&
      directory.identities.some((item) => item.needs_enrichment_review)
    ) {
      return true;
    }
    return (
      fallbackDetail?.status === "ready" &&
      Boolean(fallbackDetail.identity.needs_enrichment_review)
    );
  }, [directory, fallbackDetail]);

  const wcvpReady = authorized && anyNeedsEnrichmentReview && wcvpAvailable;

  useEffect(() => {
    if (!authorized || !anyNeedsEnrichmentReview) {
      return;
    }
    const controller = new AbortController();
    void getSystemReferences(capability, controller.signal)
      .then((references) => {
        if (!controller.signal.aborted) {
          setWcvpAvailable(references.wcvp_v16.available);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setWcvpAvailable(false);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, anyNeedsEnrichmentReview, capability]);

  useEffect(() => {
    if (
      !authorized ||
      !initialId ||
      directory.status !== "ready" ||
      directory.identities.some(({ id }) => id === initialId)
    ) {
      return;
    }
    const controller = new AbortController();
    void getBotanicalIdentity(initialId, capability, controller.signal)
      .then((identity) => {
        if (!controller.signal.aborted) {
          setFallbackDetail({ id: initialId, status: "ready", identity });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
        } else if (error instanceof ApiError && error.status === 404) {
          setFallbackDetail({ id: initialId, status: "missing" });
        } else {
          setFallbackDetail({ id: initialId, status: "error" });
        }
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    sessionExpired,
    directory,
    initialId,
    loadAttempt,
  ]);

  const [kewSynonymSearch, setKewSynonymSearch] = useState<{
    query: string;
    matches: Map<string, string>;
  }>(() => ({ query: "", matches: new Map() }));

  useEffect(() => {
    const trimmed = filter.trim();
    if (!authorized || trimmed.length < 2) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchKewSynonymMatches(trimmed, capability, controller.signal)
        .then((rows) => {
          if (!controller.signal.aborted) {
            setKewSynonymSearch({
              query: trimmed,
              matches: new Map(
                rows.map((row) => [row.identity_id, row.matched_name]),
              ),
            });
          }
        })
        .catch(() => {
          // Offline or failed lookup falls back cleanly to the client-side filter.
          if (!controller.signal.aborted) {
            setKewSynonymSearch({ query: trimmed, matches: new Map() });
          }
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [authorized, capability, filter]);

  const kewSynonymMatches = useMemo(() => {
    const trimmed = filter.trim();
    return trimmed.length >= 2 && kewSynonymSearch.query === trimmed
      ? kewSynonymSearch.matches
      : new Map<string, string>();
  }, [filter, kewSynonymSearch]);

  const { filteredIdentities, localMatchIds } = useMemo(() => {
    if (directory.status !== "ready") {
      return { filteredIdentities: [], localMatchIds: new Set<string>() };
    }
    const query = filter.trim().toLocaleLowerCase();
    if (!query) {
      return {
        filteredIdentities: directory.identities,
        localMatchIds: new Set(directory.identities.map((item) => item.id)),
      };
    }
    const localIds = new Set<string>();
    for (const identity of directory.identities) {
      const matched = [
        identity.display_label,
        identity.scientific_name,
        identity.cultivar_name,
        identity.cultivar_group,
        identity.trade_name,
        identity.common_name,
        ...(identity.common_names?.map((entry) => entry.name) ?? []),
        ...(identity.synonyms ?? []),
      ].some((value) => value?.toLocaleLowerCase().includes(query));
      if (matched) localIds.add(identity.id);
    }
    return {
      filteredIdentities: directory.identities.filter(
        (identity) =>
          localIds.has(identity.id) || kewSynonymMatches.has(identity.id),
      ),
      localMatchIds: localIds,
    };
  }, [directory, filter, kewSynonymMatches]);
  const orderedIdentities = sortDirectory(
    filteredIdentities,
    view.state.sort,
    (identity) => identity.display_label,
  );
  const pagination = useDirectoryPagination(
    orderedIdentities,
    JSON.stringify(view.state),
  );
  const { visible: pageIdentities } = pagination;

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);

  async function refreshAndSelect(
    identity: BotanicalIdentityResponse,
  ): Promise<void> {
    const identities = await listBotanicalIdentities(capability);
    setDirectory({
      status: "ready",
      identities: identities.some(({ id }) => id === identity.id)
        ? identities
        : [...identities, identity],
    });
  }

  async function removeSelected(): Promise<void> {
    const identities = await listBotanicalIdentities(capability);
    setDirectory({ status: "ready", identities });
    window.location.hash = "/identities";
  }

  async function submit(
    event: SyntheticEvent<HTMLFormElement, SubmitEvent>,
  ): Promise<void> {
    event.preventDefault();
    if (pending || !csrfToken) return;
    const found = collectErrors(event.currentTarget);
    setCreateErrors(found);
    if (found.length) {
      // The notice about an earlier duplicate no longer describes this attempt.
      setCreateState({ status: "idle" });
      return;
    }
    // The create request carries only what was filled in.
    const payload: BotanicalIdentityCreate = {
      scientific_name: createNames.scientific_name,
      ...Object.fromEntries(
        Object.entries(identityNamesPayload(createNames)).filter(([, value]) =>
          Array.isArray(value) ? value.length > 0 : value !== null,
        ),
      ),
    };
    setCreateState({ status: "submitting" });
    try {
      const identity = await createBotanicalIdentity(
        payload,
        csrfToken,
        capability,
      );
      setCreateNames(blankIdentityNames());
      await refreshAndSelect(identity);
      setFilter("");
      setCreateState({
        status: "created",
        message: t("botanicalIdentityScreen.wasCreatedAndSelected", {
          display_label: identity.display_label,
        }),
      });
      closeCreation();
      window.location.hash = `/identities/${identity.id}`;
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setCreateState({ status: "idle" });
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        setCreateState({ status: "idle" });
        sessionExpired();
      } else {
        setCreateState(
          error instanceof ApiError && error.status === 409
            ? { status: "duplicate", existingId: conflictExistingId(error) }
            : { status: "idle" },
        );
        setCreateErrors(formErrorsFrom(error, createErrorSpec));
      }
    }
  }

  async function selectExisting(existingId: string): Promise<void> {
    if (pending) return;
    const inDirectory =
      directory.status === "ready"
        ? directory.identities.find(({ id }) => id === existingId)
        : undefined;
    if (inDirectory) {
      setFilter("");
      setCreateState({ status: "idle" });
      closeCreation();
      window.location.hash = `/identities/${existingId}`;
      return;
    }
    setCreateState({ status: "loading-existing", existingId });
    try {
      const identity = await getBotanicalIdentity(existingId, capability);
      await refreshAndSelect(identity);
      setFilter("");
      setCreateState({ status: "idle" });
      closeCreation();
      window.location.hash = `/identities/${existingId}`;
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401)
        auth.sessionExpired();
      setCreateState({ status: "idle" });
      setCreateErrors([
        {
          field: null,
          message:
            error instanceof ApiError && error.status === 404
              ? t("botanicalIdentityScreen.theExistingBotanicalIdentityCould")
              : t("botanicalIdentityScreen.florabaseCouldNotLoadThe"),
        },
      ]);
    }
  }

  const directoryMatch =
    directory.status === "ready"
      ? directory.identities.find(({ id }) => id === initialId)
      : null;
  const matchedFallback =
    fallbackDetail !== null && initialId && fallbackDetail.id === initialId
      ? fallbackDetail
      : null;
  const detail =
    directoryMatch ??
    (matchedFallback?.status === "ready" ? matchedFallback.identity : null);
  const fallbackLoading = Boolean(
    initialId &&
    directory.status === "ready" &&
    !directoryMatch &&
    matchedFallback === null,
  );
  const fallbackError = Boolean(
    initialId &&
    directory.status === "ready" &&
    !directoryMatch &&
    matchedFallback?.status === "error",
  );
  if (initialId)
    return (
      <section
        className="workspace identity-reference-page"
        aria-label={t("botanicalIdentityScreen.botanicalIdentityDetail")}
      >
        {directory.status === "ready" && directory.failures && (
          <StaleNotice
            failures={directory.failures}
            onRetry={() => {
              setLoadAttempt((value) => value + 1);
            }}
          />
        )}
        {directory.status === "loading" || fallbackLoading ? (
          <DetailLoading
            eyebrow={t("botanicalIdentityScreen.botanicalIdentity")}
            label={t("botanicalIdentityScreen.loadingBotanicalIdentity")}
            parents={[
              {
                label: t("botanicalIdentityScreen.botanicalIdentities"),
                href: "#/identities",
              },
            ]}
            className="identity-detail-stack record-detail-shell"
          />
        ) : directory.status === "error" || fallbackError ? (
          <div role="alert">
            <p>
              {t("botanicalIdentityScreen.florabaseCouldNotLoadThisBotanical")}
            </p>
            <button
              type="button"
              onClick={() => {
                setDirectory({ status: "loading" });
                setFallbackDetail(null);
                setLoadAttempt((n) => n + 1);
              }}
            >
              {t("botanicalIdentityScreen.retry")}
            </button>
          </div>
        ) : detail ? (
          <IdentityDetails
            key={detail.id}
            identity={detail}
            directoryHref={`#/identities${filter ? `?q=${encodeURIComponent(filter)}` : ""}`}
            adjacent={
              directoryMatch
                ? {
                    previous:
                      directory.identities[
                        directory.identities.findIndex(
                          ({ id }) => id === detail.id,
                        ) - 1
                      ],
                    next: directory.identities[
                      directory.identities.findIndex(
                        ({ id }) => id === detail.id,
                      ) + 1
                    ],
                  }
                : {}
            }
            csrfToken={csrfToken}
            initialTab={initialTab}
            onSaved={refreshAndSelect}
            onDeleted={removeSelected}
            wcvpReady={wcvpReady}
          />
        ) : (
          <RecordNotFound
            kind="botanical_identity"
            directoryHref="#/identities"
            directoryLabel={t("botanicalIdentityScreen.botanicalIdentities")}
          />
        )}
      </section>
    );

  return (
    <section
      aria-labelledby="botanical-identities-title"
      className="workspace identity-reference-page"
    >
      <PageFrame
        title={t("botanicalIdentityScreen.botanicalIdentities")}
        titleId="botanical-identities-title"
        eyebrow={t("botanicalIdentityScreen.explore")}
        directory
        description={t(
          "botanicalIdentityScreen.namesThatConnectYourCollection",
        )}
        tools={
          <DirectoryTools
            name={t("botanicalIdentityScreen.botanicalIdentities")}
            search={
              <DirectorySearch
                hideLabel
                id="identity-filter"
                label={t("botanicalIdentityScreen.searchBotanicalIdentities")}
                placeholder={t(
                  "botanicalIdentityScreen.searchNamesCultivarsAndSynonyms",
                )}
                value={filter}
                onChange={setFilter}
                disabled={
                  directory.status !== "ready" ||
                  directory.identities.length === 0
                }
              />
            }
            sort={
              <DirectorySortSelect
                value={view.state.sort}
                onChange={(value) => {
                  view.update("sort", value);
                }}
              />
            }
            savedViews={
              <SavedViews
                surface="botanical_identities"
                state={view.savedState}
              />
            }
            actions={
              <>
                <ActionLink
                  className="button--secondary"
                  icon="refresh"
                  href="#/enrichment?status=never_checked"
                >
                  {t("botanicalIdentityScreen.enrichmentStatus")}
                </ActionLink>
                <ActionLink
                  className="button--secondary"
                  icon="search"
                  href="#/reference-catalog"
                >
                  {t("botanicalIdentityScreen.browseCatalogue")}
                </ActionLink>
                <WriteOnly>
                  <ActionButton
                    icon="add"
                    type="button"
                    ref={creationTriggerRef}
                    aria-expanded={creationExpanded}
                    aria-haspopup="dialog"
                    onClick={() => {
                      if (creationExpanded) {
                        focusCreation();
                        return;
                      }
                      resetCreation();
                      openCreation();
                    }}
                  >
                    {t("botanicalIdentityScreen.newBotanicalIdentity")}
                  </ActionButton>
                </WriteOnly>
              </>
            }
          />
        }
      />
      {createState.status === "created" && (
        <p role="status" className="notice notice--success">
          {createState.message}
        </p>
      )}
      <DirectoryWorkspace>
        {directory.status === "ready" && directory.failures && (
          <StaleNotice
            failures={directory.failures}
            onRetry={() => {
              setLoadAttempt((value) => value + 1);
            }}
          />
        )}
        {directory.status === "ready" && (
          <DirectoryResults
            count={filteredIdentities.length}
            total={directory.identities.length}
            pagination={filteredIdentities.length > 0 ? pagination : undefined}
          />
        )}
        <div className="directory-column">
          <section
            aria-labelledby="identity-directory-title"
            className="identity-directory"
          >
            <h3 className="sr-only" id="identity-directory-title">
              {t("botanicalIdentityScreen.identityDirectory")}
            </h3>

            {directory.status === "loading" && (
              <LoadingRegion
                label={t("botanicalIdentityScreen.loadingBotanicalIdentities")}
              >
                <DirectorySkeleton />
              </LoadingRegion>
            )}
            {directory.status === "error" && (
              <div className="notice notice--error" role="alert">
                <p>
                  {t(
                    "botanicalIdentityScreen.florabaseCouldNotLoadTheBotanical",
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setDirectory({ status: "loading" });
                    setLoadAttempt((attempt) => attempt + 1);
                  }}
                >
                  {t("botanicalIdentityScreen.retryDirectory")}
                </button>
              </div>
            )}
            {directory.status === "ready" &&
              directory.identities.length === 0 && (
                <EmptyState
                  action={{
                    label: t("botanicalIdentityScreen.addFirstIdentity"),
                    writes: true,
                    variant: "primary",
                    onClick: () => {
                      resetCreation();
                      openCreation();
                    },
                  }}
                >
                  {t("botanicalIdentityScreen.noBotanicalIdentitiesYet")}
                </EmptyState>
              )}
            {directory.status === "ready" &&
              directory.identities.length > 0 &&
              filteredIdentities.length === 0 && (
                <EmptyState
                  role="status"
                  action={{
                    label: tComponents("workspaceUI.clearSearchAndFilters"),
                    onClick: () => {
                      setFilter("");
                    },
                  }}
                >
                  {t("botanicalIdentityScreen.noBotanicalIdentitiesMatchThis")}
                </EmptyState>
              )}
            {filteredIdentities.length > 0 && (
              <ul
                className="identity-cards ui-directory-records ui-directory-records--list"
                ref={directoryRef}
                aria-label={t("botanicalIdentityScreen.botanicalIdentities")}
                tabIndex={0}
              >
                {pageIdentities.map((identity) => (
                  <li
                    className="identity-directory-item ui-directory-row ui-directory-row--composed"
                    key={identity.id}
                  >
                    <a
                      href={`#/identities/${identity.id}`}
                      className="identity-card ui-directory-trigger"
                      data-record-id={identity.id}
                    >
                      <DirectoryRecordContent
                        visual={
                          <IdentityImage
                            key={identity.id}
                            identity={identity}
                          />
                        }
                        name={
                          <span className="identity-name-with-badge">
                            <IdentityName identity={identity} />
                            {wcvpReady && identity.needs_enrichment_review && (
                              <span
                                className="identity-review-badge"
                                title={t(
                                  "botanicalIdentityScreen.needsEnrichmentReviewHint",
                                )}
                              >
                                {t("botanicalIdentityScreen.needsReview")}
                              </span>
                            )}
                          </span>
                        }
                        secondary={
                          [
                            preferredCommonName(identity, activeLocale()),
                            identity.trade_name,
                            !localMatchIds.has(identity.id) &&
                            kewSynonymMatches.has(identity.id)
                              ? t("names.kewSynonymMatch", {
                                  name:
                                    kewSynonymMatches.get(identity.id) ?? "",
                                })
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ") || null
                        }
                        summary={
                          <IdentityCardContext
                            identity={identity}
                            filterQuery={filter}
                          />
                        }
                      />
                    </a>
                    <WriteOnly>
                      <div className="ui-directory-record-actions">
                        <OverflowMenu
                          ariaLabel={t(
                            "botanicalIdentityScreen.createOrRecordFor",
                            { display_label: identity.display_label },
                          )}
                          keepMounted
                          closeOnAction={false}
                          popoverClassName="ui-directory-action-menu"
                        >
                          <IdentityTaskLink
                            className="control-icon-button button--secondary"
                            aria-label={t(
                              "botanicalIdentityScreen.addSeedLotFor",
                              { display_label: identity.display_label },
                            )}
                            title={t("botanicalIdentityScreen.addSeedLot")}
                            href={`#/seeds?action=create&identity=${identity.id}`}
                          >
                            <Icon name="seed" />
                            <span className="sr-only">
                              {t("botanicalIdentityScreen.addSeedLot")}
                            </span>
                          </IdentityTaskLink>
                          <IdentityTaskLink
                            className="ui-directory-quick-action"
                            aria-label={t(
                              "botanicalIdentityScreen.addPlantFor",
                              {
                                display_label: identity.display_label,
                              },
                            )}
                            title={t("botanicalIdentityScreen.addPlant")}
                            href={`#/plants?action=create&identity=${identity.id}&kind=plant`}
                          >
                            <Icon name="plant" />
                            <span className="sr-only">
                              {t("botanicalIdentityScreen.addPlant")}
                            </span>
                          </IdentityTaskLink>
                          <IdentitySourceAction
                            identityId={identity.id}
                            kind="sowing"
                            triggerIcon="sprout"
                            triggerLabel={t(
                              "botanicalIdentityScreen.startSowingFor",
                              { display_label: identity.display_label },
                            )}
                          />
                          <IdentitySourceAction
                            identityId={identity.id}
                            kind="harvest"
                            triggerIcon="harvest"
                            triggerLabel={t(
                              "botanicalIdentityScreen.recordHarvestFor",
                              { display_label: identity.display_label },
                            )}
                          />
                        </OverflowMenu>
                      </div>
                    </WriteOnly>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {creationExpanded && (
            <TaskDialog
              className="context-dialog identity-create-dialog"
              title={t("botanicalIdentityScreen.createABotanicalIdentity")}
              dismissOnBackdrop
              onClose={dismissCreation}
            >
              <div ref={creationPanelRef}>
                <FormLayout
                  errors={createErrors}
                  pending={pending}
                  onSubmit={(event) => void submit(event)}
                  header={
                    <>
                      <h2>
                        {t("botanicalIdentityScreen.createABotanicalIdentity")}
                      </h2>
                      <div aria-live="polite">
                        {createState.status === "submitting" && (
                          <p className="notice">
                            {t(
                              "botanicalIdentityScreen.savingTheBotanicalIdentity",
                            )}
                          </p>
                        )}
                        {createState.status === "loading-existing" && (
                          <p className="notice">
                            {t(
                              "botanicalIdentityScreen.loadingTheExistingBotanicalIdentity",
                            )}
                          </p>
                        )}
                      </div>
                      {createState.status === "duplicate" && (
                        <div className="notice notice--duplicate" role="status">
                          <h3>
                            {t(
                              "botanicalIdentityScreen.thisBotanicalIdentityAlreadyExists",
                            )}
                          </h3>
                          <p>
                            {t("botanicalIdentityScreen.noDuplicateWasCreated")}
                          </p>
                          {createState.existingId && (
                            <button
                              className="button--secondary"
                              type="button"
                              onClick={() => {
                                const existingId = createState.existingId;
                                if (existingId) void selectExisting(existingId);
                              }}
                            >
                              {t(
                                "botanicalIdentityScreen.selectExistingBotanicalIdentity",
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  }
                  cancel={
                    <button
                      type="button"
                      className="button--secondary"
                      disabled={pending}
                      onClick={dismissCreation}
                    >
                      {t("botanicalIdentityScreen.cancel")}
                    </button>
                  }
                  submit={
                    <button
                      type="submit"
                      className="button--primary"
                      disabled={pending}
                    >
                      {createState.status === "submitting"
                        ? t("botanicalIdentityScreen.creatingBotanicalIdentity")
                        : t("botanicalIdentityScreen.createBotanicalIdentity")}
                    </button>
                  }
                >
                  <FormSection
                    id="names"
                    title={t("botanicalIdentityScreen.botanicalName")}
                  >
                    <IdentityNameFields
                      values={createNames}
                      onChange={(patch) => {
                        setCreateNames((current) => ({ ...current, ...patch }));
                      }}
                      disabled={pending}
                      suggestWith={capability}
                    />
                  </FormSection>
                </FormLayout>
              </div>
            </TaskDialog>
          )}
          {discardDialog}
        </div>
      </DirectoryWorkspace>
    </section>
  );
}
