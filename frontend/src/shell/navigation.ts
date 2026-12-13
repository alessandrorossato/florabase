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
  | "history"
  | "schedule"
  | "taxonomy"
  | "enrichment"
  | "lineage"
  | "identities"
  | "suppliers"
  | "orders"
  | "acquisitions"
  | "locations"
  | "geography"
  | "import-export"
  | "labels"
  | "account"
  | "settings"
  | "media-settings"
  | "help"
  | "data-sources"
  | "about"
  | "media"
  | "quick-add"
  | "field-capture"
  | "reference-catalog";

export type WorkspaceId =
  "today" | "collection" | "activity" | "explore" | "sourcing" | "settings";

/** Workspaces with their own home page (#/collection …); Today is its own page. */
export type WorkspaceHomeId =
  "collection" | "activity" | "explore" | "sourcing";
export const workspaceHomes: readonly WorkspaceHomeId[] = [
  "collection",
  "activity",
  "explore",
  "sourcing",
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
}

export interface Workspace {
  id: WorkspaceId;
  label: string;
  icon: IconName;
  summary: string;
  destinations: Destination[];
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
  section: Exclude<Section, WorkspaceHomeId>,
  label: string,
  children?: SubDestination[],
): Destination => ({
  section,
  label,
  icon: navigationIcons[section],
  children,
});

/**
 * Workbench information architecture: five workspaces from the frozen v0.1 IA
 * (Overview is presented as Today) plus Settings with its Tools. Every former
 * sidebar destination and every Settings tool appears exactly once.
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
    summary: t("navigation.physicalMaterialYouHoldAnd"),
    destinations: [
      overview("collection"),
      destination("seeds", t("navigation.seeds")),
      destination("sowings", t("navigation.sowings")),
      destination("cuttings", t("navigation.cuttings")),
      // Plant groups and Stored material are views of these pages (type filter, peer tab),
      // not separate destinations; the menu lists only the pages themselves.
      destination("plants", t("navigation.plants")),
      destination("harvests", t("navigation.harvests")),
      destination("locations", t("navigation.locations")),
    ],
  },
  {
    id: "activity",
    label: t("navigation.activity"),
    icon: "journal",
    summary: t("navigation.whatWasRecordedWhatHappened"),
    destinations: [
      overview("activity"),
      destination("events", t("navigation.journal")),
      destination("history", t("navigation.history")),
      destination("schedule", t("navigation.schedule"), [
        {
          label: t("navigation.calendar"),
          href: "#/schedule?view=calendar",
          matches: (hash) =>
            pathOf(hash) === "/schedule" && param(hash, "view") === "calendar",
        },
      ]),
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
      destination("geography", t("navigation.geography"), [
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
    id: "sourcing",
    label: t("navigation.sourcing"),
    icon: "store",
    summary: t("navigation.suppliersAndTheOrdersMaterial"),
    destinations: [
      overview("sourcing"),
      destination("suppliers", t("navigation.suppliers")),
      destination("orders", t("navigation.orders")),
      destination("acquisitions", t("navigation.acquisitions")),
    ],
  },
  {
    id: "settings",
    label: t("navigation.settings"),
    icon: "gear",
    summary: t("navigation.themeMediaDefaultsPrintedLabels"),
    destinations: [
      destination("account", t("navigation.account")),
      destination("settings", t("navigation.theme")),
      destination("media-settings", t("navigation.media")),
      destination("labels", t("navigation.labels")),
      destination("import-export", t("navigation.importExport")),
      destination("data-sources", t("navigation.dataSources")),
      destination("help", t("navigation.help")),
      destination("about", t("navigation.about")),
    ],
  },
];

export const primaryWorkspaces = workspaces.filter(
  (workspace) => workspace.id !== "settings",
);

/** MOBILE-UX-001 phone bottom bar: these sit in the bar, the rest behind More. */
export const phoneBarWorkspaces: readonly WorkspaceId[] = [
  "today",
  "collection",
  "activity",
];

/** Pages reached from a create action rather than a menu, with their owning workspace. */
const workspaceOfTask: Partial<Record<Section, WorkspaceId>> = {
  "reference-catalog": "explore",
  // MOBILE-UX-001 audit: these highlighted Today although their breadcrumb says Collection.
  "quick-add": "collection",
  "field-capture": "collection",
};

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

/** The single list of creation entry points; each is an existing create route. */
export const createActions = [
  [t("navigation.newSeedLot"), "#/seeds?action=create", "seed"],
  [t("navigation.newSowing"), "#/sowings?action=create", "sprout"],
  [t("navigation.newPlant"), "#/plants?action=create&kind=plant", "plant"],
  [
    t("navigation.newPlantGroup"),
    "#/plants?action=create&kind=group",
    "layers",
  ],
  [t("navigation.recordHarvest"), "#/harvests?action=create", "harvest"],
  [
    t("navigation.newBotanicalIdentity"),
    "#/identities?action=create",
    "flower",
  ],
  [t("navigation.newSupplier"), "#/suppliers?action=create", "store"],
  [t("navigation.newLocation"), "#/locations?action=create", "pin"],
  [t("navigation.newLocalPlace"), "#/geography?action=create", "globe"],
  [t("navigation.quickAddPlant"), "#/quick-add", "add"],
  [t("navigation.fieldCapture"), "#/field-capture", "camera"],
] as const satisfies readonly (readonly [string, string, IconName])[];

/** Flattened destinations, used by the command palette. */
export function allDestinations() {
  return workspaces.flatMap((workspace) =>
    workspace.destinations.flatMap((item) => [
      {
        label: item.label,
        href: `#/${item.section}`,
        icon: item.icon,
        workspace: workspace.label,
      },
      ...(item.children ?? []).map((child) => ({
        label: child.label,
        href: child.href,
        icon: item.icon,
        workspace: workspace.label,
      })),
    ]),
  );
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
  for (const workspace of workspaces)
    for (const item of workspace.destinations) {
      const child = item.children?.find((candidate) => candidate.matches(hash));
      if (child)
        return { label: child.label, href: child.href, icon: item.icon };
      const path = hash.split("?", 1)[0];
      if (path === `#/${item.section}`)
        return {
          // Every home is labelled "Overview" in its menu; elsewhere it names its workspace.
          label:
            item.section === workspace.id
              ? `${workspace.label} overview`
              : item.label,
          href: `#/${item.section}`,
          icon: item.icon,
        };
    }
  return undefined;
}
