import { getT } from "../../i18n";
import { shellCatalog } from "../../i18n/catalogs/shell";
import type { TourStep } from "./types";

const t = getT(shellCatalog);

export function buildFirstSignInTourSteps(): readonly TourStep[] {
  return [
    {
      id: "welcome",
      href: "#/dashboard",
      workspaceLabel: t("firstSignInTour.today"),
      title: t("firstSignInTour.welcomeTitle"),
      body: t("firstSignInTour.welcomeBody"),
      hint: t("firstSignInTour.welcomeHint"),
    },
    {
      id: "record",
      href: "#/dashboard",
      workspaceLabel: t("firstSignInTour.today"),
      title: t("firstSignInTour.recordTitle"),
      body: t("firstSignInTour.recordBody"),
      hint: t("firstSignInTour.recordHint"),
      target: "record-button",
    },
    {
      id: "workspaces",
      href: "#/collection",
      workspaceLabel: t("firstSignInTour.collection"),
      title: t("firstSignInTour.workspacesTitle"),
      body: t("firstSignInTour.workspacesBody"),
      hint: t("firstSignInTour.workspacesHint"),
      target: "workspace-nav",
    },
    {
      id: "data-sources",
      href: "#/data-sources",
      workspaceLabel: t("firstSignInTour.settingsDataSources"),
      title: t("firstSignInTour.dataSourcesTitle"),
      body: t("firstSignInTour.dataSourcesBody"),
      hint: t("firstSignInTour.dataSourcesHint"),
    },
    {
      id: "ready",
      href: "#/dashboard",
      workspaceLabel: t("firstSignInTour.today"),
      title: t("firstSignInTour.readyTitle"),
      body: t("firstSignInTour.readyBody"),
      hint: t("firstSignInTour.readyHint"),
      actions: [
        {
          kind: "navigate",
          label: t("firstSignInTour.addFirstSpecies"),
          href: "#/record?flow=add-species",
          variant: "primary",
        },
        {
          kind: "navigate",
          label: t("firstSignInTour.importSpreadsheet"),
          href: "#/import-export",
          variant: "secondary",
        },
        {
          kind: "close",
          label: t("firstSignInTour.close"),
          variant: "secondary",
        },
      ],
    },
  ];
}
