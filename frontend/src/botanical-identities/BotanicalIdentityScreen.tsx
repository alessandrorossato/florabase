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
import { EditWorkspace } from "../components/EditWorkspace";
import { FieldLabel } from "../components/FieldLabel";
import { FormSections } from "../components/FormSections";
import { Icon } from "../components/Icon";
import "../components/collection-directory.css";
import { usePublishRecordIdentities } from "../components/recordPresentation";
import { useDirectoryPagination } from "../components/useDirectoryPagination";
import { DirectorySortSelect } from "../components/DirectorySort";
import { sortDirectory } from "../components/directorySort";
import { useEditRoute } from "../components/useEditRoute";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { IdentityMaps } from "./IdentityMaps";
import { IdentityMedia } from "./IdentityMedia";
import { IdentitySourceAction } from "./IdentitySourceAction";
import { IdentityTaskLink } from "./IdentityTaskLink";
import { WfoNameInput } from "./WfoNameInput";
import "./botanical-identities.css";
import { identityDirectory } from "./identityNavigation";
import {
  identityAnchor,
  identityCollectionFilter,
  identityMapLayer,
  identitySection,
  type IdentityCollectionFilter,
  type IdentitySection,
} from "./identitySections";

import {
  ApiError,
  activeCsrfToken,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ConfirmDialog } from "../components/ConfirmDialog";
import {
  extractApiConflictDetail,
  type DeleteRefusalBlocker,
} from "../components/deleteRefusal";
import {
  FactsList,
  NotRecordedInline,
  RecordHeader,
  RecordTable,
  RecordTabs,
  type RecordStatItem,
} from "../components/detail";
import { BotanicalNativeRangeManager } from "../botanical-profiles/BotanicalNativeRangeManager";
import { BotanicalProfilePanel } from "../botanical-profiles/BotanicalProfilePanel";
import {
  getBotanicalProfile,
  listBotanicalNativeRanges,
} from "../botanical-profiles/api";
import {
  getIdentityCollection,
  type BotanicalIdentityCollectionResponse,
} from "../collection/api";
import { DetailLoading, DetailPage } from "../components/CollectionUI";
import { LifecycleStatus } from "../components/WorkspaceUI";
import { FieldHelp } from "../components/ContextualHelp";
import {
  DirectorySearch,
  FormActions,
  FormSection,
  OverflowMenu,
  PageHeader,
} from "../components/ReferenceUI";
import { useCreationDisclosure } from "../components/useCreationDisclosure";
import { EventFeed } from "../events/EventFeed";
import { identityLineageHref } from "../lineage/useRecordedLineage";
import { BotanicalIdentityCover } from "../photos/BotanicalIdentityCover";
import { PhotoDialog } from "../photos/PhotosSection";
import { getSystemReferences } from "../settings/api";
import { IdentityTaxonomyPanel } from "../taxonomy/IdentityTaxonomyPanel";
import { TaxonomyRecheckDialog } from "../taxonomy/TaxonomyRecheckDialog";
import { getIdentityTaxonomy, type IdentityTaxonomy } from "../taxonomy/api";
import { taxonomyReturnHash } from "../taxonomy/state";
import { CommonNamesField } from "./CommonNamesField";
import { IdentitySourcesPanel } from "../enrichment-sources/IdentitySourcesPanel";
import { ExternalBotanicalDataPanel } from "./ExternalBotanicalDataPanel";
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
  deleteBotanicalIdentity,
  deleteBotanicalIdentitySynonym,
  getBotanicalIdentity,
  listBotanicalIdentities,
  listBotanicalIdentitySynonyms,
  updateBotanicalIdentity,
  validationMessages,
  type BotanicalIdentityCreate,
  type BotanicalIdentityResponse,
  type IdentityHistoricalNameResponse,
} from "./api";
import {
  commonNamesFromIdentity,
  commonNamesToPayload,
  preferredCommonName,
  type CommonNameDraft,
} from "./names";
import { activeLocale, getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import { formatDateTime, formatPartialDate } from "../i18n/format";
const t = getT(botanicalIdentitiesCatalog);

function pushHash(hash: string) {
  window.location.hash = hash;
}

type DirectoryState =
  | { status: "loading" }
  | { status: "ready"; identities: BotanicalIdentityResponse[] }
  | { status: "error" };
type CreateState =
  | { status: "idle" }
  | { status: "submitting" }
  | { status: "validation"; messages: string[] }
  | { status: "duplicate"; existingId: string | null }
  | { status: "loading-existing"; existingId: string }
  | { status: "error"; message: string }
  | { status: "created"; message: string };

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
  const [editorSection, setEditorSection] = useState("identity");
  const [recheckOpen, setRecheckOpen] = useState(false);
  const recheckIdentityIds = useMemo(() => [identity.id], [identity.id]);
  const [taxonomyAttempt, setTaxonomyAttempt] = useState(0);
  const [overviewMeta, setOverviewMeta] = useState<{
    taxonomy: IdentityTaxonomy | null;
    description: string | null;
    nativeRangeCount: number | null;
  } | null>(null);
  const [collection, setCollection] = useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "ready"; value: BotanicalIdentityCollectionResponse }
    | { status: "error" }
  >({ status: "idle" });
  const loadedCollectionIdentity = useRef<string | null>(null);
  const [collectionAttempt, setCollectionAttempt] = useState(0);
  const [editing, setEditing] = useState(initialTab === "edit");
  const [saving, setSaving] = useState(false);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const editPanel = useRef<HTMLFormElement>(null);
  const editorContainer = useRef<HTMLElement>(null);
  const sectionStates = useRef<
    Record<string, { dirty: boolean; pending: boolean }>
  >({});
  const profileState = useCallback((dirty: boolean, pending: boolean) => {
    sectionStates.current.profile = { dirty, pending };
  }, []);
  const rangeState = useCallback((dirty: boolean, pending: boolean) => {
    sectionStates.current.range = { dirty, pending };
  }, []);
  const mediaState = useCallback((dirty: boolean, pending: boolean) => {
    sectionStates.current.media = { dirty, pending };
  }, []);
  const [sourceAction, setSourceAction] = useState<"sowing" | "harvest" | null>(
    null,
  );
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // Focus the title in the commit that mounts it: a passive effect ran a task later and
  // could take focus back from a control the user (or a test) had already reached.
  useLayoutEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, []);
  useEffect(() => {
    if (!editing) return;
    const frame = requestAnimationFrame(() => {
      if (
        editorContainer.current?.contains(document.activeElement) &&
        (document.activeElement instanceof HTMLInputElement ||
          document.activeElement instanceof HTMLTextAreaElement ||
          document.activeElement instanceof HTMLSelectElement)
      )
        return;
      (editorSection === "identity"
        ? editPanel.current?.querySelector<HTMLInputElement>("input")
        : editorContainer.current?.querySelector<HTMLElement>(
            `[data-form-panel="${editorSection}"] textarea, [data-form-panel="${editorSection}"] select, [data-form-panel="${editorSection}"] button`,
          )
      )?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [editing, editorSection]);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBlockers, setDeleteBlockers] = useState<DeleteRefusalBlocker[]>(
    [],
  );
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [editErrors, setEditErrors] = useState<string[]>([]);
  const editFieldError = (label: string) =>
    editErrors.find((message) => message.startsWith(label));
  const [editForm, setEditForm] = useState({
    scientific_name: identity.scientific_name,
    cultivar_name: identity.cultivar_name ?? "",
    cultivar_group: identity.cultivar_group ?? "",
    trade_name: identity.trade_name ?? "",
    authorship: identity.authorship ?? "",
  });
  const [editCommonNames, setEditCommonNames] = useState<CommonNameDraft[]>(
    () => commonNamesFromIdentity(identity),
  );
  const [synonymRows, setSynonymRows] = useState<
    IdentityHistoricalNameResponse[]
  >([]);
  const [addingSynonym, setAddingSynonym] = useState(false);
  const [newSynonymName, setNewSynonymName] = useState("");
  const [synonymBusy, setSynonymBusy] = useState(false);
  const [synonymError, setSynonymError] = useState<string | null>(null);
  if (lastRouteTab !== initialTab) {
    setLastRouteTab(initialTab);
    if (initialTab === "edit" && !editing) {
      setEditing(true);
      setEditForm({
        scientific_name: identity.scientific_name,
        cultivar_name: identity.cultivar_name ?? "",
        cultivar_group: identity.cultivar_group ?? "",
        trade_name: identity.trade_name ?? "",
        authorship: identity.authorship ?? "",
      });
      setEditCommonNames(commonNamesFromIdentity(identity));
    } else if (initialTab !== "edit") {
      setTab(identitySection(initialTab));
      const nextFilter = identityCollectionFilter(initialTab);
      if (nextFilter !== "all") setCollectionFilter(nextFilter);
      const nextMapLayer = identityMapLayer(initialTab);
      if (nextMapLayer) setMapLayer(nextMapLayer);
    }
  }

  const isDirty = () =>
    editForm.scientific_name !== identity.scientific_name ||
    editForm.cultivar_name !== (identity.cultivar_name ?? "") ||
    editForm.cultivar_group !== (identity.cultivar_group ?? "") ||
    editForm.trade_name !== (identity.trade_name ?? "") ||
    editForm.authorship !== (identity.authorship ?? "") ||
    JSON.stringify(commonNamesToPayload(editCommonNames)) !==
      JSON.stringify(commonNamesToPayload(commonNamesFromIdentity(identity))) ||
    Object.values(sectionStates.current).some((state) => state.dirty);
  const edit = useEditRoute({
    routeIsEdit: initialTab === "edit",
    canDismiss: () =>
      !saving &&
      !Object.values(sectionStates.current).some((state) => state.pending) &&
      (!isDirty() ||
        window.confirm(
          t("botanicalIdentityScreen.discardUnsavedBotanicalIdentityChanges"),
        )),
    onDismiss: () => {
      setEditing(false);
      sectionStates.current = {};
      setMutationError(null);
      if (!edit.modal) {
        const params = new URLSearchParams();
        if (tab !== "overview") params.set("tab", tab);
        if (taxonomyReturn) params.set("taxonomy_return", taxonomyReturn);
        const query = params.toString();
        pushHash(`#/identities/${identity.id}${query ? `?${query}` : ""}`);
      }
    },
  });
  useEffect(() => {
    if (!editing) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (
        saving ||
        isDirty() ||
        Object.values(sectionStates.current).some((state) => state.pending)
      )
        event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
    };
  });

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
        description:
          profile.status === "fulfilled"
            ? (profile.value.description ?? null)
            : null,
        nativeRangeCount:
          ranges.status === "fulfilled" ? ranges.value.length : null,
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
      setSavedMessage(t("names.synonymSaved"));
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
      setSavedMessage(t("names.synonymRemoved"));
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

  async function saveEdit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setEditErrors([]);
    setMutationError(null);
    try {
      const updated = await updateBotanicalIdentity(
        identity.id,
        {
          scientific_name: editForm.scientific_name,
          cultivar_name: editForm.cultivar_name || null,
          cultivar_group: editForm.cultivar_group || null,
          trade_name: editForm.trade_name || null,
          authorship: editForm.authorship || null,
          common_name: null,
          common_names: commonNamesToPayload(editCommonNames),
        },
        csrfToken,
        capability,
      );
      await onSaved(updated);
      setEditForm({
        scientific_name: updated.scientific_name,
        cultivar_name: updated.cultivar_name ?? "",
        cultivar_group: updated.cultivar_group ?? "",
        trade_name: updated.trade_name ?? "",
        authorship: updated.authorship ?? "",
      });
      setEditCommonNames(commonNamesFromIdentity(updated));
      setSavedMessage(t("botanicalIdentityScreen.botanicalIdentitySaved"));
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      if (error instanceof ApiError && error.status === 422)
        setEditErrors(validationMessages(error));
      setMutationError(
        error instanceof ApiError && error.status === 409
          ? t("botanicalIdentityScreen.anotherBotanicalIdentityAlreadyUses")
          : error instanceof ApiError && error.status === 422
            ? validationMessages(error).join(" ")
            : t("botanicalIdentityScreen.florabaseCouldNotSaveThis"),
      );
    } finally {
      setSaving(false);
    }
  }

  async function removeIdentity() {
    setDeleting(true);
    setDeleteError(null);
    setDeleteBlockers([]);
    setMutationError(null);
    try {
      await deleteBotanicalIdentity(identity.id, csrfToken, capability);
      await onDeleted();
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error) || isDemoReadOnlyError(error)) {
        setDeleting(false);
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        setDeleting(false);
        sessionExpired();
        return;
      }
      const conflict = extractApiConflictDetail(error);
      if (conflict?.code === "botanical_identity_has_cover") {
        setDeleteError(
          t("botanicalIdentityScreen.thisBotanicalIdentityHasCover"),
        );
        setDeleteBlockers([
          {
            label: t("botanicalIdentityScreen.removeCoverImageLink"),
            href: `#/identities/${identity.id}?tab=media`,
          },
        ]);
      } else if (conflict) {
        setDeleteError(
          t("botanicalIdentityScreen.thisBotanicalIdentityHasCollection"),
        );
      } else {
        setDeleteError(
          t("botanicalIdentityScreen.florabaseCouldNotDeleteThis"),
        );
      }
      setDeleting(false);
    }
  }

  const counts = collection.status === "ready" ? collection.value : null;
  useEffect(() => {
    const anchor = identityAnchor(initialTab);
    if (anchor)
      requestAnimationFrame(() =>
        document.getElementById(anchor)?.scrollIntoView({ block: "start" }),
      );
  }, [initialTab, counts]);

  const taxonomyReturn = taxonomyReturnHash();
  const taxonomyContext = taxonomyReturn
    ? `&taxonomy_return=${encodeURIComponent(taxonomyReturn)}`
    : "";
  const selectTab = (next: IdentityTab) => {
    setTab(next);
    const params = new URLSearchParams();
    if (next !== "overview") params.set("tab", next);
    if (taxonomyReturn) params.set("taxonomy_return", taxonomyReturn);
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `#/identities/${identity.id}${query ? `?${query}` : ""}`,
    );
  };
  const openCollectionFilter = (kind: IdentityCollectionFilter) => {
    setCollectionFilter(kind);
    selectTab("collection");
  };
  const openIdentityEditor = (
    section = "identity",
    trigger?: HTMLButtonElement | null,
  ) => {
    if (trigger) editTrigger.current = trigger;
    setEditorSection(section);
    setEditForm({
      scientific_name: identity.scientific_name,
      cultivar_name: identity.cultivar_name ?? "",
      cultivar_group: identity.cultivar_group ?? "",
      trade_name: identity.trade_name ?? "",
      authorship: identity.authorship ?? "",
    });
    setEditCommonNames(commonNamesFromIdentity(identity));
    setMutationError(null);
    setEditErrors([]);
    setSavedMessage(null);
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
  const taxonomyLink = overviewMeta?.taxonomy?.link ?? null;
  const taxonomyFamily = taxonomyLink?.evidence.classification.find(
    (taxon) => taxon.rank.toLowerCase() === "family",
  )?.scientific_name;
  const taxonomyAuthorship = taxonomyLink?.evidence.taxon.authorship ?? null;

  const headerPrimaryAction = hasActiveSeed ? (
    <button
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
    <DetailPage
      as="section"
      aria-labelledby="identity-summary-title"
      className={`identity-detail-stack record-detail-shell${editing ? " identity-detail-stack--editing" : ""}`}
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
      <RecordHeader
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
          !(editing && !edit.modal) ? (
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
          ) : undefined
        }
        kindLabel={t("botanicalIdentityScreen.botanicalIdentity")}
        title={<IdentityName identity={identity} />}
        titleId="identity-summary-title"
        headingRef={titleRef}
        collapsed={tab !== "overview" && !editing}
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
        primaryAction={
          !(editing && !edit.modal) ? headerPrimaryAction : undefined
        }
        actions={
          !(editing && !edit.modal)
            ? [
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
                {
                  id: "edit",
                  label: t("botanicalIdentityScreen.editBotanicalIdentity"),
                  icon: "edit",
                  onSelect: (trigger) => {
                    openIdentityEditor("identity", trigger);
                  },
                },
              ]
            : []
        }
        deleteAction={
          !(editing && !edit.modal)
            ? {
                id: "delete",
                label: t("botanicalIdentityScreen.deleteBotanicalIdentity"),
                danger: true,
                onSelect: () => {
                  setMutationError(null);
                  setDeleteError(null);
                  setDeleteBlockers([]);
                  setConfirmDelete(true);
                },
              }
            : null
        }
        stats={headerStats}
      />
      <div className="identity-detail-main">
        {identity.merged_into_id && (
          <div className="notice" role="status">
            <p>
              {t.rich("botanicalIdentityScreen.thisBotanicalIdentityHasBeen", {
                a: (chunks) => (
                  <a href={`#/identities/${identity.merged_into_id ?? ""}`}>
                    {chunks}
                  </a>
                ),
              })}
            </p>
          </div>
        )}
        {mutationError && !editing && (
          <div className="notice notice--error" role="alert">
            {mutationError}
          </div>
        )}
        {editing && (
          <EditWorkspace
            modal={edit.modal}
            title={t("botanicalIdentityScreen.editBotanicalIdentity")}
            onClose={() => {
              edit.close();
            }}
            returnFocusTo={editTrigger}
          >
            <section
              className="identity-editor"
              ref={editorContainer}
              aria-label={t(
                "botanicalIdentityScreen.editBotanicalIdentityDisplayLabel",
                { display_label: identity.display_label },
              )}
            >
              <div className="identity-editor-heading">
                <div>
                  <p
                    className="identity-editor-context"
                    title={identity.display_label}
                  >
                    {t("botanicalIdentityScreen.editing")}{" "}
                    <IdentityName identity={identity} />
                  </p>
                  <h3>{t("botanicalIdentityScreen.editBotanicalIdentity")}</h3>
                </div>
                <button
                  type="button"
                  className="button--secondary"
                  disabled={saving}
                  onClick={() => {
                    edit.close();
                  }}
                >
                  {t("botanicalIdentityScreen.closeEditor")}
                </button>
              </div>
              {mutationError && (
                <div className="notice notice--error" role="alert">
                  {mutationError}
                </div>
              )}
              {savedMessage && <p role="status">{savedMessage}</p>}
              <p className="field-help">
                {t("botanicalIdentityScreen.eachSectionKeepsItsOwn")}
              </p>
              <FormSections
                initialPanelId={editorSection}
                mode="edit"
                error={editErrors.length ? { messages: editErrors } : undefined}
                errorFields={[
                  {
                    match: /scientific name/i,
                    selector: "#edit-scientific-name",
                  },
                  { match: /cultivar/i, selector: "#edit-cultivar-name" },
                  { match: /common name/i, selector: "#edit-common-name" },
                ]}
                label={t(
                  "botanicalIdentityScreen.botanicalIdentityEditSections",
                )}
                disabled={saving}
                panels={[
                  {
                    id: "identity",
                    label: t("botanicalIdentityScreen.identity"),
                    content: (
                      <div className="field--full">
                        <form
                          className="identity-form"
                          ref={editPanel}
                          aria-busy={saving}
                          onSubmit={(event) => void saveEdit(event)}
                        >
                          <FormSection
                            title={t("botanicalIdentityScreen.botanicalName")}
                          >
                            <div className="field field--full">
                              <FieldLabel
                                required
                                htmlFor="edit-scientific-name"
                              >
                                {t("botanicalIdentityScreen.scientificName")}
                              </FieldLabel>
                              <input
                                aria-invalid={
                                  Boolean(editFieldError("Scientific name")) ||
                                  undefined
                                }
                                aria-describedby={
                                  editFieldError("Scientific name")
                                    ? "edit-identity-help edit-scientific-name-error"
                                    : "edit-identity-help"
                                }
                                id="edit-scientific-name"
                                disabled={saving}
                                required
                                maxLength={255}
                                value={editForm.scientific_name}
                                onChange={(event) => {
                                  const scientificName =
                                    event.currentTarget.value;
                                  setEditForm((value) => ({
                                    ...value,
                                    scientific_name: scientificName,
                                  }));
                                }}
                              />
                              <FieldHelp id="edit-identity-help">
                                {t(
                                  "botanicalIdentityScreen.thisStableCollectionLocalIdentity",
                                )}
                              </FieldHelp>
                              {editFieldError(
                                t("botanicalIdentityScreen.scientificName"),
                              ) && (
                                <p
                                  className="field-error"
                                  id="edit-scientific-name-error"
                                >
                                  {editFieldError(
                                    t("botanicalIdentityScreen.scientificName"),
                                  )}
                                </p>
                              )}
                            </div>
                            <div className="field">
                              <label htmlFor="edit-cultivar-name">
                                {t("botanicalIdentityScreen.cultivar")}
                              </label>
                              <input
                                id="edit-cultivar-name"
                                aria-invalid={
                                  Boolean(editFieldError("Cultivar")) ||
                                  undefined
                                }
                                aria-describedby={
                                  editFieldError("Cultivar")
                                    ? "edit-cultivar-name-error"
                                    : undefined
                                }
                                disabled={saving}
                                maxLength={120}
                                value={editForm.cultivar_name}
                                onChange={(event) => {
                                  const cultivarName =
                                    event.currentTarget.value;
                                  setEditForm((value) => ({
                                    ...value,
                                    cultivar_name: cultivarName,
                                  }));
                                }}
                              />
                              {editFieldError(
                                t("botanicalIdentityScreen.cultivar"),
                              ) && (
                                <p
                                  className="field-error"
                                  id="edit-cultivar-name-error"
                                >
                                  {editFieldError(
                                    t("botanicalIdentityScreen.cultivar"),
                                  )}
                                </p>
                              )}
                            </div>
                            <div className="field">
                              <label htmlFor="edit-cultivar-group">
                                {t("names.cultivarGroup")}
                              </label>
                              <input
                                id="edit-cultivar-group"
                                disabled={saving}
                                maxLength={120}
                                placeholder={t(
                                  "names.cultivarGroupPlaceholder",
                                )}
                                value={editForm.cultivar_group}
                                onChange={(event) => {
                                  const cultivarGroup =
                                    event.currentTarget.value;
                                  setEditForm((value) => ({
                                    ...value,
                                    cultivar_group: cultivarGroup,
                                  }));
                                }}
                              />
                            </div>
                            <div className="field">
                              <label htmlFor="edit-trade-name">
                                {t("names.tradeName")}
                              </label>
                              <input
                                id="edit-trade-name"
                                disabled={saving}
                                maxLength={120}
                                placeholder={t("names.tradeNamePlaceholder")}
                                value={editForm.trade_name}
                                onChange={(event) => {
                                  const tradeName = event.currentTarget.value;
                                  setEditForm((value) => ({
                                    ...value,
                                    trade_name: tradeName,
                                  }));
                                }}
                              />
                            </div>
                            <div className="field">
                              <label htmlFor="edit-authorship">
                                {t("names.authorship")}
                              </label>
                              <input
                                id="edit-authorship"
                                disabled={saving}
                                maxLength={255}
                                placeholder={t("names.authorshipPlaceholder")}
                                value={editForm.authorship}
                                onChange={(event) => {
                                  const authorship = event.currentTarget.value;
                                  setEditForm((value) => ({
                                    ...value,
                                    authorship,
                                  }));
                                }}
                              />
                            </div>
                            <CommonNamesField
                              idPrefix="edit-common-name"
                              value={editCommonNames}
                              onChange={setEditCommonNames}
                              disabled={saving}
                            />
                            {editFieldError(
                              t("botanicalIdentityScreen.commonName"),
                            ) && (
                              <p
                                className="field-error"
                                id="edit-common-name-error"
                              >
                                {editFieldError(
                                  t("botanicalIdentityScreen.commonName"),
                                )}
                              </p>
                            )}
                          </FormSection>
                          <FormActions>
                            <button
                              className="button--secondary"
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setEditForm({
                                  scientific_name: identity.scientific_name,
                                  cultivar_name: identity.cultivar_name ?? "",
                                  cultivar_group: identity.cultivar_group ?? "",
                                  trade_name: identity.trade_name ?? "",
                                  authorship: identity.authorship ?? "",
                                });
                                setEditCommonNames(
                                  commonNamesFromIdentity(identity),
                                );
                                setEditErrors([]);
                                setMutationError(null);
                              }}
                            >
                              {t(
                                "botanicalIdentityScreen.resetIdentityChanges",
                              )}
                            </button>
                            <button type="submit" disabled={saving}>
                              {saving
                                ? t("botanicalIdentityScreen.saving")
                                : t("botanicalIdentityScreen.saveChanges")}
                            </button>
                          </FormActions>
                        </form>
                      </div>
                    ),
                  },
                  {
                    id: "reference",
                    label: t("botanicalIdentityScreen.reference"),
                    content: (
                      <div className="field--full">
                        <BotanicalProfilePanel
                          identityId={identity.id}
                          includeNativeRange={false}
                          startEditing
                          onEditStateChange={profileState}
                        />
                      </div>
                    ),
                  },
                  {
                    id: "native-range",
                    label: t("botanicalIdentityScreen.nativeRange"),
                    content: (
                      <div className="field--full">
                        <BotanicalNativeRangeManager
                          identityId={identity.id}
                          onEditStateChange={rangeState}
                        />
                      </div>
                    ),
                  },
                  {
                    id: "media",
                    label: t("botanicalIdentityScreen.media"),
                    content: (
                      <div className="field--full">
                        <BotanicalIdentityCover
                          csrfToken={csrfToken}
                          onEditStateChange={mediaState}
                          identityId={identity.id}
                          identityLabel={identity.display_label}
                        />
                      </div>
                    ),
                  },
                ]}
                cancel={null}
                submit={null}
              />
            </section>
          </EditWorkspace>
        )}
        {confirmDelete && (
          <ConfirmDialog
            title={t("botanicalIdentityScreen.delete", {
              display_label: identity.display_label,
            })}
            description={t("botanicalIdentityScreen.onlyAnUnusedIdentityCan")}
            confirmLabel={t("botanicalIdentityScreen.deleteBotanicalIdentity")}
            pendingLabel={t("botanicalIdentityScreen.deleting")}
            cancelLabel={t("botanicalIdentityScreen.cancel")}
            pending={deleting}
            error={deleteError}
            blockers={deleteBlockers}
            onConfirm={() => {
              void removeIdentity();
            }}
            onClose={() => {
              setConfirmDelete(false);
            }}
          />
        )}
        {!editing && (
          <RecordTabs
            tabs={[
              {
                id: "overview" as const,
                label: t("botanicalIdentityScreen.tabOverview"),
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
            onSelect={selectTab}
          />
        )}
        {!editing && (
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
                                      csrfToken ? (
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
                              ) : (
                                <NotRecordedInline
                                  onAction={() => {
                                    setAddingSynonym(true);
                                  }}
                                />
                              )}
                              {csrfToken && !addingSynonym && (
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
                                selectTab("reference");
                              }}
                            />
                          ),
                        },
                        {
                          id: "native-range",
                          label: t("botanicalIdentityScreen.nativeRange"),
                          value:
                            overviewMeta?.nativeRangeCount &&
                            overviewMeta.nativeRangeCount > 0 ? (
                              <span>
                                {t(
                                  "botanicalIdentityScreen.recordedNativeAreasCount",
                                  {
                                    count: overviewMeta.nativeRangeCount,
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
                          value: overviewMeta?.description ? (
                            <span>
                              {overviewMeta.description.length > 220
                                ? `${overviewMeta.description.slice(0, 220)}…`
                                : overviewMeta.description}{" "}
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
                      className="identity-recent-history"
                      aria-labelledby="identity-recent-activity-heading"
                    >
                      <h2
                        id="identity-recent-activity-heading"
                        className="facts-section__heading"
                      >
                        {t("botanicalIdentityScreen.recentActivity")}
                      </h2>
                      {counts && counts.events.length > 0 ? (
                        <>
                          <EventFeed
                            compact
                            journal
                            identityContextId={identity.id}
                            events={counts.events.slice(0, 4)}
                          />
                          <button
                            type="button"
                            className="facts-list__inline-action"
                            onClick={() => {
                              selectTab("activity");
                            }}
                          >
                            {t("botanicalIdentityScreen.viewAllActivity")}
                          </button>
                        </>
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
                  key={`${identity.id}:${identity.updated_at}`}
                  identityId={identity.id}
                  csrfToken={csrfToken}
                  onChanged={() => {
                    setTaxonomyAttempt((n) => n + 1);
                  }}
                />
                <IdentityTaxonomyPanel
                  key={`${identity.id}:${identity.updated_at}:${String(taxonomyAttempt)}`}
                  identityId={identity.id}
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
                <BotanicalProfilePanel
                  key={`profile-${identity.id}:${String(taxonomyAttempt)}`}
                  identityId={identity.id}
                  includeNativeRange={false}
                  onEditRequest={() => {
                    openIdentityEditor("reference");
                  }}
                />
                <section id="identity-source">
                  <ExternalBotanicalDataPanel
                    key={`external-${identity.id}:${String(taxonomyAttempt)}`}
                    identityId={identity.id}
                    csrfToken={csrfToken}
                    scientificName={identity.scientific_name}
                    view="source"
                  />
                </section>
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
                    selectTab("reference");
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
                </div>
                {counts.events.length ? (
                  <EventFeed
                    journal
                    identityContextId={identity.id}
                    expandNotes
                    events={counts.events}
                  />
                ) : (
                  <div className="detail-empty-message">
                    <p>{t("botanicalIdentityScreen.noEventsBelongToPlants")}</p>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </DetailPage>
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
  const [selected, setSelected] = useState<BotanicalIdentityResponse | null>(
    null,
  );
  const view = useDirectoryView("botanical_identities", () => {
    setSelected(null);
  });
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
  const [loadAttempt, setLoadAttempt] = useState(0);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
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
      formRef.current?.reset();
      setCreateState({ status: "idle" });
      closeCreation();
    }
    previousCreateRoute.current = startCreating;
    if (!startCreating) dashboardCreationStarted.current = false;
  }, [startCreating, creationExpanded, closeCreation]);
  useEffect(() => {
    if (
      !startCreating ||
      directory.status !== "ready" ||
      dashboardCreationStarted.current
    )
      return;
    dashboardCreationStarted.current = true;
    formRef.current?.reset();
    setCreateState({ status: "idle" });
    openCreation();
  }, [directory.status, openCreation, startCreating]);
  const pending =
    createState.status === "submitting" ||
    createState.status === "loading-existing";
  const dismissCreation = () => {
    if (pending) return;
    formRef.current?.reset();
    setCreateState({ status: "idle" });
    closeCreation();
  };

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
        setSelected(
          (previous) =>
            identities.find(({ id }) => id === previous?.id) ?? null,
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setDirectory({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, loadAttempt]);

  useEffect(() => {
    if (["validation", "duplicate", "error"].includes(createState.status)) {
      feedbackRef.current?.focus();
    }
  }, [createState]);

  const fieldError = (label: string) =>
    createState.status === "validation"
      ? createState.messages.find((message) => message.startsWith(label))
      : undefined;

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

  const [createCommonNames, setCreateCommonNames] = useState<CommonNameDraft[]>(
    [],
  );
  const filteredIdentities = useMemo(() => {
    if (directory.status !== "ready") return [];
    const query = filter.trim().toLocaleLowerCase();
    if (!query) return directory.identities;
    return directory.identities.filter((identity) =>
      [
        identity.display_label,
        identity.scientific_name,
        identity.cultivar_name,
        identity.cultivar_group,
        identity.trade_name,
        identity.common_name,
        ...(identity.common_names?.map((entry) => entry.name) ?? []),
        ...(identity.synonyms ?? []),
      ].some((value) => value?.toLocaleLowerCase().includes(query)),
    );
  }, [directory, filter]);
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
    setSelected(identities.find(({ id }) => id === identity.id) ?? identity);
  }

  async function removeSelected(): Promise<void> {
    const identities = await listBotanicalIdentities(capability);
    setDirectory({ status: "ready", identities });
    setSelected(null);
    window.location.hash = "/identities";
  }

  async function submit(
    event: SyntheticEvent<HTMLFormElement, SubmitEvent>,
  ): Promise<void> {
    event.preventDefault();
    if (pending || !csrfToken) return;
    const form = new FormData(event.currentTarget);
    const scientificName = form.get("scientific_name");
    const cultivarName = form.get("cultivar_name");
    const cultivarGroup = form.get("cultivar_group");
    const tradeName = form.get("trade_name");
    const authorship = form.get("authorship");
    const structuredCommonNames = commonNamesToPayload(createCommonNames);
    const payload: BotanicalIdentityCreate = {
      scientific_name: typeof scientificName === "string" ? scientificName : "",
      ...(typeof cultivarName === "string" && cultivarName !== ""
        ? { cultivar_name: cultivarName }
        : {}),
      ...(typeof cultivarGroup === "string" && cultivarGroup !== ""
        ? { cultivar_group: cultivarGroup }
        : {}),
      ...(typeof tradeName === "string" && tradeName !== ""
        ? { trade_name: tradeName }
        : {}),
      ...(typeof authorship === "string" && authorship !== ""
        ? { authorship }
        : {}),
      ...(structuredCommonNames.length > 0
        ? { common_names: structuredCommonNames }
        : {}),
    };
    setCreateState({ status: "submitting" });
    try {
      const identity = await createBotanicalIdentity(
        payload,
        csrfToken,
        capability,
      );
      formRef.current?.reset();
      setCreateCommonNames([]);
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
      } else if (error instanceof ApiError && error.status === 422) {
        setCreateState({
          status: "validation",
          messages: validationMessages(error),
        });
      } else if (error instanceof ApiError && error.status === 409) {
        setCreateState({
          status: "duplicate",
          existingId: conflictExistingId(error),
        });
      } else if (error instanceof ApiError && error.status === 403) {
        setCreateState({
          status: "error",
          message: t("botanicalIdentityScreen.florabaseCouldNotAuthorizeThis"),
        });
      } else {
        setCreateState({
          status: "error",
          message: t("botanicalIdentityScreen.florabaseCouldNotSaveOr"),
        });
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
      setSelected(inDirectory);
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
      else if (error instanceof ApiError && error.status === 404) {
        setCreateState({
          status: "error",
          message: t(
            "botanicalIdentityScreen.theExistingBotanicalIdentityCould",
          ),
        });
      } else {
        setCreateState({
          status: "error",
          message: t("botanicalIdentityScreen.florabaseCouldNotLoadThe"),
        });
      }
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
            className="identity-detail-stack"
          />
        ) : directory.status === "error" || fallbackError ? (
          <div role="alert">
            <p>
              {t("botanicalIdentityScreen.florabaseCouldNotLoadThisBotanical")}
            </p>
            <button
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
          <div className="empty-state">
            <h1>{t("botanicalIdentityScreen.botanicalIdentityNotFound")}</h1>
            <ActionLink icon="back" href="#/identities">
              {t("botanicalIdentityScreen.backToBotanicalIdentities")}
            </ActionLink>
          </div>
        )}
      </section>
    );

  return (
    <section
      aria-labelledby="botanical-identities-title"
      className="workspace identity-reference-page"
    >
      <PageHeader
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
                presentation="dialog"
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
                    formRef.current?.reset();
                    setCreateState({ status: "idle" });
                    openCreation();
                  }}
                >
                  {t("botanicalIdentityScreen.newBotanicalIdentity")}
                </ActionButton>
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
              <p aria-live="polite" className="notice">
                {t("botanicalIdentityScreen.loadingBotanicalIdentities")}
              </p>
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
                <div className="empty-state">
                  <p>{t("botanicalIdentityScreen.noBotanicalIdentitiesYet")}</p>
                </div>
              )}
            {directory.status === "ready" &&
              directory.identities.length > 0 &&
              filteredIdentities.length === 0 && (
                <p className="notice" role="status">
                  {t("botanicalIdentityScreen.noBotanicalIdentitiesMatchThis")}
                </p>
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
                    data-selected={selected?.id === identity.id || undefined}
                    key={identity.id}
                  >
                    <button
                      type="button"
                      className="identity-card ui-directory-trigger"
                      data-record-id={identity.id}
                      aria-label={t("botanicalIdentityScreen.openDetails", {
                        display_label: identity.display_label,
                        value: identity.common_name
                          ? ` · ${identity.common_name}`
                          : "",
                      })}
                      aria-pressed={selected?.id === identity.id}
                      title={t("botanicalIdentityScreen.openDetailsPlain")}
                      onClick={() => {
                        window.location.hash = `#/identities/${identity.id}`;
                      }}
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
                    </button>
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
                          aria-label={t("botanicalIdentityScreen.addPlantFor", {
                            display_label: identity.display_label,
                          })}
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
                      <IdentityTaskLink
                        className="control-icon-button button--secondary"
                        aria-label={t(
                          "botanicalIdentityScreen.openDetailsDisplayLabel",
                          {
                            display_label: identity.display_label,
                          },
                        )}
                        title={t("botanicalIdentityScreen.openDetailsPlain")}
                        href={`#/identities/${identity.id}`}
                      >
                        <Icon name="document" />
                        <span className="sr-only">
                          {t("botanicalIdentityScreen.openDetailsPlain")}
                        </span>
                      </IdentityTaskLink>
                      <IdentityTaskLink
                        className="control-icon-button button--secondary"
                        aria-label={t(
                          "botanicalIdentityScreen.editDisplayLabel",
                          {
                            display_label: identity.display_label,
                          },
                        )}
                        title={t("botanicalIdentityScreen.edit")}
                        href={`#/identities/${identity.id}?tab=edit`}
                      >
                        <Icon name="edit" />
                        <span className="sr-only">
                          {t("botanicalIdentityScreen.edit")}
                        </span>
                      </IdentityTaskLink>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {creationExpanded && (
            <PhotoDialog
              className="identity-create-dialog"
              title={t("botanicalIdentityScreen.createABotanicalIdentity")}
              onClose={dismissCreation}
            >
              <div
                id="new-botanical-identity-panel"
                className="identity-create-dialog__body"
                ref={creationPanelRef}
              >
                <form
                  aria-busy={createState.status === "submitting"}
                  className="identity-form"
                  ref={formRef}
                  onSubmit={(event) => void submit(event)}
                >
                  <FormSection
                    title={t("botanicalIdentityScreen.botanicalName")}
                  >
                    <div className="field field--full">
                      <FieldLabel required htmlFor="scientific-name">
                        {t("botanicalIdentityScreen.scientificName")}
                      </FieldLabel>
                      <WfoNameInput
                        capability={capability}
                        aria-describedby={
                          fieldError("Scientific name")
                            ? "new-identity-help scientific-name-error"
                            : "new-identity-help"
                        }
                        id="scientific-name"
                        aria-invalid={
                          Boolean(fieldError("Scientific name")) || undefined
                        }
                        name="scientific_name"
                        required
                        maxLength={255}
                        disabled={pending}
                      />
                      <FieldHelp id="new-identity-help">
                        {t(
                          "botanicalIdentityScreen.thisStableCollectionLocalIdentity",
                        )}
                      </FieldHelp>
                      {fieldError(
                        t("botanicalIdentityScreen.scientificName"),
                      ) && (
                        <p id="scientific-name-error" className="field-error">
                          {fieldError(
                            t("botanicalIdentityScreen.scientificName"),
                          )}
                        </p>
                      )}
                    </div>
                    <div className="field">
                      <label htmlFor="cultivar-name">
                        {t("botanicalIdentityScreen.cultivar")}
                      </label>
                      <input
                        id="cultivar-name"
                        name="cultivar_name"
                        maxLength={120}
                        aria-invalid={
                          Boolean(fieldError("Cultivar")) || undefined
                        }
                        aria-describedby={
                          fieldError("Cultivar")
                            ? "cultivar-hint cultivar-name-error"
                            : "cultivar-hint"
                        }
                        disabled={pending}
                      />
                      <small id="cultivar-hint">
                        {t(
                          "botanicalIdentityScreen.enterTheCultivarWithoutQuotation",
                        )}
                      </small>
                      {fieldError(t("botanicalIdentityScreen.cultivar")) && (
                        <p id="cultivar-name-error" className="field-error">
                          {fieldError(t("botanicalIdentityScreen.cultivar"))}
                        </p>
                      )}
                    </div>
                    <div className="field">
                      <label htmlFor="create-cultivar-group">
                        {t("names.cultivarGroup")}
                      </label>
                      <input
                        id="create-cultivar-group"
                        name="cultivar_group"
                        maxLength={120}
                        placeholder={t("names.cultivarGroupPlaceholder")}
                        disabled={pending}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="create-trade-name">
                        {t("names.tradeName")}
                      </label>
                      <input
                        id="create-trade-name"
                        name="trade_name"
                        maxLength={120}
                        placeholder={t("names.tradeNamePlaceholder")}
                        disabled={pending}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="create-authorship">
                        {t("names.authorship")}
                      </label>
                      <input
                        id="create-authorship"
                        name="authorship"
                        maxLength={255}
                        placeholder={t("names.authorshipPlaceholder")}
                        disabled={pending}
                      />
                    </div>
                    <CommonNamesField
                      idPrefix="create-common-name"
                      value={createCommonNames}
                      onChange={setCreateCommonNames}
                      disabled={pending}
                    />
                    {fieldError(t("botanicalIdentityScreen.commonName")) && (
                      <p id="common-name-error" className="field-error">
                        {fieldError(t("botanicalIdentityScreen.commonName"))}
                      </p>
                    )}
                  </FormSection>
                  <FormActions>
                    <button
                      type="button"
                      className="button--secondary"
                      disabled={pending}
                      onClick={dismissCreation}
                    >
                      {t("botanicalIdentityScreen.cancel")}
                    </button>
                    <button type="submit" disabled={pending}>
                      {createState.status === "submitting"
                        ? t("botanicalIdentityScreen.creatingBotanicalIdentity")
                        : t("botanicalIdentityScreen.createBotanicalIdentity")}
                    </button>
                  </FormActions>
                </form>

                <div aria-live="polite">
                  {createState.status === "submitting" && (
                    <p className="notice">
                      {t("botanicalIdentityScreen.savingTheBotanicalIdentity")}
                    </p>
                  )}
                  {createState.status === "loading-existing" && (
                    <p className="notice">
                      {t(
                        "botanicalIdentityScreen.loadingTheExistingBotanicalIdentity",
                      )}
                    </p>
                  )}
                  {createState.status === "created" && (
                    <p className="notice notice--success">
                      {createState.message}
                    </p>
                  )}
                  {createState.status === "validation" && (
                    <div
                      className="notice notice--error"
                      role="alert"
                      ref={feedbackRef}
                      tabIndex={-1}
                    >
                      <h3>
                        {t("botanicalIdentityScreen.checkTheBotanicalIdentity")}
                      </h3>
                      <ul>
                        {createState.messages.map((message) => (
                          <li key={message}>{message}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {createState.status === "duplicate" && (
                    <div
                      className="notice notice--duplicate"
                      role="status"
                      ref={feedbackRef}
                      tabIndex={-1}
                    >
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
                  {createState.status === "error" && (
                    <div
                      className="notice notice--error"
                      role="alert"
                      ref={feedbackRef}
                      tabIndex={-1}
                    >
                      <p>{createState.message}</p>
                    </div>
                  )}
                </div>
              </div>
            </PhotoDialog>
          )}
        </div>
      </DirectoryWorkspace>
    </section>
  );
}
