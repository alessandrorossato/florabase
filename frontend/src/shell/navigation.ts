import type { IconName } from "../components/Icon";
import { navigationIcons } from "../components/navigationIcons";
import { getT } from "../i18n";
import { shellCatalog } from "../i18n/catalogs/shell";
const t = getT(shellCatalog);

/** Every routable section. Hash routes are unchanged from UI Foundation. */
export type Section =
  | "dashboard"
  | WorkspaceHomeId
  | "seeds"
  | "sowings"
  | "cuttings"
  | "plants"
  | "harvests"
  | "events"
  | "schedule"
  | "routines"
  | "taxonomy"
  | "enrichment"
  | "lineage"
  | "identities"
  | "suppliers"
  | "orders"
  | "acquisitions"
  /** Spending; the address keeps the name it had as a workspace (SHELL-NAV-001). */
  | "sourcing"
  | "locations"
  | "geography"
  | "import-export"
  | "labels"
  | "account"
  | "settings"
  | "settings-overview"
  | "media-settings"
  | "label-settings"
  | "recording-defaults"
  | "help"
  | "data-sources"
  | "about"
  | "media"
  | "record"
  | "quick-add"
  | "field-capture"
  | "reference-catalog"
  /** "You and this app": connection, appearance, settings and sign out (SHELL-NAV-001). */
  | "you"
  /** An address no route owns (SHELL-A11Y-001 UX-31). */
  | "not-found";

export type WorkspaceId =
  "today" | "collection" | "activity" | "explore" | "settings";

/** Workspaces with their own home page (#/collection …); Today is its own page. */
export type WorkspaceHomeId = "collection" | "activity" | "explore";
export const workspaceHomes: readonly WorkspaceHomeId[] = [
  "collection",
  "activity",
  "explore",
];
export function isWorkspaceHome(section: string): section is WorkspaceHomeId {
  return (workspaceHomes as readonly string[]).includes(section);
}

/** A deep link to an existing view inside a section (no new route is created). */
export interface SubDestination {
  label: string;
  href: string;
  /** True when the current hash is this view. */
  matches: (hash: string) => boolean;
}

export interface Destination {
  section: Section;
  label: string;
  icon: IconName;
  children?: SubDestination[];
  /**
   * Views reached from the section's own page. The command palette and Recent list them; the
   * side panel does not, and marks the section itself as current while one is open.
   */
  pages?: SubDestination[];
}

export interface DestinationGroup {
  id: string;
  label: string;
  destinations: Destination[];
}

export interface Workspace {
  id: WorkspaceId;
  label: string;
  icon: IconName;
  summary: string;
  destinations: Destination[];
  /** Collection and Settings: their destinations except the overview, by group. */
  groups?: DestinationGroup[];
}

function pathOf(hash: string) {
  return hash.replace(/^#/, "").split("?", 2)[0] ?? "";
}
function param(hash: string, name: string) {
  return new URLSearchParams(hash.split("?", 2)[1] ?? "").get(name);
}

/** A workspace's own home page; every home shares the overview pictogram. */
const overview = (section: WorkspaceHomeId): Destination => ({
  section,
  label: t("navigation.overview"),
  icon: "overview",
});

const destination = (
  section: keyof typeof navigationIcons,
  label: string,
  children?: SubDestination[],
  pages?: SubDestination[],
): Destination => ({
  section,
  label,
  icon: navigationIcons[section],
  children,
  pages,
});

/** What Collection holds, by group, on its page and in the side panel (SHELL-NAV-001). */
const collectionGroups: DestinationGroup[] = [
  {
    id: "what-you-have",
    label: t("collectionGroups.whatYouHave"),
    destinations: [
      destination("seeds", t("navigation.seeds")),
      destination("sowings", t("navigation.sowings")),
      destination("cuttings", t("navigation.cuttings")),
      // Plant groups and Stored material are views of these pages (type filter, peer tab),
      // not separate destinations; the menu lists only the pages themselves.
      destination("plants", t("navigation.plants")),
      destination("harvests", t("navigation.harvests")),
    ],
  },
  {
    id: "where-it-is",
    label: t("collectionGroups.whereItIs"),
    destinations: [
      destination("locations", t("navigation.locations")),
      destination("labels", t("navigation.printLabels")),
    ],
  },
  {
    id: "where-it-came-from",
    label: t("collectionGroups.whereItCameFrom"),
    destinations: [
      destination("suppliers", t("navigation.suppliers")),
      destination("orders", t("navigation.orders")),
      destination("acquisitions", t("navigation.acquisitions")),
      destination("sourcing", t("navigation.spending")),
    ],
  },
];

/** The Settings pages by group, on the overview and in the side panel (SETTINGS-UX-001). */
const settingsGroups: DestinationGroup[] = [
  {
    id: "account",
    label: t("settingsGroups.account"),
    destinations: [destination("account", t("navigation.account"))],
  },
  {
    id: "appearance",
    label: t("settingsGroups.appearance"),
    destinations: [destination("settings", t("navigation.appearance"))],
  },
  {
    id: "data-and-media",
    label: t("settingsGroups.dataAndMedia"),
    destinations: [
      destination("media-settings", t("navigation.photoStorage")),
      destination("recording-defaults", t("navigation.recordingDefaults")),
    ],
  },
  {
    id: "printing-and-labels",
    label: t("settingsGroups.printingAndLabels"),
    destinations: [
      destination("label-settings", t("navigation.qrDestination")),
    ],
  },
  {
    id: "import-and-export",
    label: t("settingsGroups.importAndExport"),
    destinations: [destination("import-export", t("navigation.importExport"))],
  },
  {
    id: "sources-and-help",
    label: t("settingsGroups.sourcesAndHelp"),
    destinations: [
      destination("data-sources", t("navigation.dataSources")),
      destination("help", t("navigation.help")),
      destination("about", t("navigation.about")),
    ],
  },
];

/**
 * Workbench information architecture: Today, Collection, Activity and Explore, plus Settings.
 * Every page appears exactly once.
 */
export const workspaces: Workspace[] = [
  {
    id: "today",
    label: t("navigation.today"),
    icon: "sun",
    summary: t("navigation.currentHoldingsDueWorkAnd"),
    destinations: [destination("dashboard", t("navigation.today"))],
  },
  {
    id: "collection",
    label: t("navigation.collection"),
    icon: "plant",
    summary: t("navigation.collectionSummary"),
    destinations: [
      overview("collection"),
      ...collectionGroups.flatMap((group) => group.destinations),
    ],
    groups: collectionGroups,
  },
  {
    id: "activity",
    label: t("navigation.activity"),
    icon: "journal",
    summary: t("navigation.whatWasRecordedWhatHappened"),
    destinations: [
      overview("activity"),
      destination("events", t("navigation.journal")),
      destination("schedule", t("navigation.schedule"), [
        {
          label: t("navigation.calendar"),
          href: "#/schedule?view=calendar",
          matches: (hash) =>
            pathOf(hash) === "/schedule" && param(hash, "view") === "calendar",
        },
      ]),
      destination("routines", t("navigation.routines")),
    ],
  },
  {
    id: "explore",
    label: t("navigation.explore"),
    icon: "globe",
    summary: t("navigation.speciesClassificationLineageMediaAnd"),
    destinations: [
      overview("explore"),
      destination("identities", t("navigation.botanicalIdentities")),
      destination("taxonomy", t("navigation.taxonomy")),
      destination("enrichment", t("navigation.enrichment")),
      destination("lineage", t("navigation.lineage")),
      destination("media", t("navigation.media")),
      destination("geography", t("navigation.geography"), undefined, [
        {
          label: t("navigation.collectionOrigins"),
          href: "#/map",
          matches: (hash) =>
            ["/map", "/geography/origins"].includes(pathOf(hash)),
        },
        {
          label: t("navigation.speciesDistribution"),
          href: "#/species-distribution",
          matches: (hash) =>
            [
              "/species-distribution",
              "/geography/species-distribution",
            ].includes(pathOf(hash)),
        },
        {
          label: t("navigation.nativeRanges"),
          href: "#/native-ranges",
          matches: (hash) =>
            ["/native-ranges", "/geography/native-ranges"].includes(
              pathOf(hash),
            ),
        },
      ]),
    ],
  },
  {
    id: "settings",
    label: t("navigation.settings"),
    icon: "gear",
    summary: t("navigation.settingsSummary"),
    destinations: [
      {
        section: "settings-overview",
        label: t("navigation.overview"),
        icon: "overview",
      },
      ...settingsGroups.flatMap((group) => group.destinations),
    ],
    groups: settingsGroups,
  },
];

/**
 * "You and this app": the person button of the phone header opens it. It belongs to Settings but
 * is not one of its pages, so no menu lists it; the command palette and Recent do.
 */
export const youPage = {
  label: t("navigation.youAndThisApp"),
  href: "#/you",
  icon: navigationIcons.account,
} as const;

/** Where each rail item leads: Today and Settings have their own pages, the rest their homes. */
export function workspaceHref(id: WorkspaceId): string {
  return id === "today"
    ? "#/dashboard"
    : id === "settings"
      ? "#/settings-overview"
      : `#/${id}`;
}

/** Settings sections a read-only demo visitor never sees. */
export const demoHiddenSettingsSections: ReadonlySet<Section> =
  new Set<Section>([
    "account",
    "media-settings",
    "recording-defaults",
    "label-settings",
    "import-export",
  ]);

/** A workspace as this visitor sees it: the demo leaves out hidden sections and empty groups. */
export function visibleWorkspace(
  workspace: Workspace,
  demoReadOnly: boolean,
): Workspace {
  if (!demoReadOnly) return workspace;
  const shown = (item: Destination) =>
    !demoHiddenSettingsSections.has(item.section);
  return {
    ...workspace,
    destinations: workspace.destinations.filter(shown),
    groups: workspace.groups
      ?.map((group) => ({
        ...group,
        destinations: group.destinations.filter(shown),
      }))
      .filter((group) => group.destinations.length > 0),
  };
}

export const primaryWorkspaces = workspaces.filter(
  (workspace) => workspace.id !== "settings",
);

/** The phone bottom bar; Settings is behind the header's person button (SHELL-NAV-001). */
export const phoneBarWorkspaces: readonly WorkspaceId[] = [
  "today",
  "collection",
  "activity",
  "explore",
];

/** Pages reached from a task entry rather than a menu, with their owning workspace. */
const workspaceOfTask: Partial<Record<Section, WorkspaceId>> = {
  "reference-catalog": "explore",
  "field-capture": "collection",
  you: "settings",
};

/** Sections owned by the "+ Record" action rather than a workspace tab (ENTRY-FLOW-001 R8). */
export function isRecordSection(section: Section): boolean {
  return section === "record" || section === "quick-add";
}

export function workspaceOf(section: Section): Workspace {
  const owner = workspaceOfTask[section];
  if (owner) {
    return (
      workspaces.find((workspace) => workspace.id === owner) ?? workspaces[0]
    );
  }
  return (
    workspaces.find((workspace) =>
      workspace.destinations.some((item) => item.section === section),
    ) ?? workspaces[0]
  );
}

/** Outside its own menu a workspace's home is named after the workspace. */
function destinationName(workspace: Workspace, item: Destination): string {
  return isWorkspaceHome(item.section) || item.section === "settings-overview"
    ? t("navigation.workspaceOverview", { workspace: workspace.label })
    : item.label;
}

/** Flattened destinations, used by the command palette. */
export function allDestinations(demoReadOnly = false) {
  const pages = workspaces.flatMap((workspace) =>
    visibleWorkspace(workspace, demoReadOnly).destinations.flatMap((item) => [
      {
        label: destinationName(workspace, item),
        href: `#/${item.section}`,
        icon: item.icon,
        workspace: workspace.label,
      },
      ...[...(item.children ?? []), ...(item.pages ?? [])].map((child) => ({
        label: child.label,
        href: child.href,
        icon: item.icon,
        workspace: workspace.label,
      })),
    ]),
  );
  return [...pages, { ...youPage, workspace: workspaceOf("you").label }];
}

/** Which link in a destination is the current page, honouring sub-destinations. */
export function currentLink(
  item: Destination,
  activeSection: Section,
  hash: string,
): { section: boolean; child?: SubDestination } {
  const child = item.children?.find((candidate) => candidate.matches(hash));
  if (child) return { section: false, child };
  return { section: item.section === activeSection };
}

/** The section that owns a hash route (ignoring record ids and query). */
export function sectionOfHash(hash: string): string {
  const first = hash.replace(/^#\/?/, "").split(/[/?]/, 1)[0];
  const alias: Partial<Record<string, Section>> = {
    "plant-groups": "plants",
    map: "geography",
    "species-distribution": "geography",
    "native-ranges": "geography",
  };
  return alias[first] ?? first;
}

/** The workspace whose sections own a hash route (ignoring record ids and query). */
export function workspaceOfHash(hash: string): Workspace | undefined {
  const section = sectionOfHash(hash);
  return workspaces.find((workspace) =>
    workspace.destinations.some((item) => item.section === section),
  );
}

/** A section-level destination (not a record) for a hash, used for Recent. */
export function destinationOfHash(
  hash: string,
): { label: string; href: string; icon: IconName } | undefined {
  if (hash.split("?", 1)[0] === youPage.href) return youPage;
  for (const workspace of workspaces)
    for (const item of workspace.destinations) {
      const child = [...(item.children ?? []), ...(item.pages ?? [])].find(
        (candidate) => candidate.matches(hash),
      );
      if (child)
        return { label: child.label, href: child.href, icon: item.icon };
      const path = hash.split("?", 1)[0];
      if (path === `#/${item.section}`)
        return {
          label: destinationName(workspace, item),
          href: `#/${item.section}`,
          icon: item.icon,
        };
    }
  return undefined;
}
