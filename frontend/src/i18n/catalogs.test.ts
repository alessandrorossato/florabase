import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { collectUsage, compareCatalogs } from "./catalogCheck";

const sourceRoot = path.resolve("src");
const localeRoot = path.join(sourceRoot, "i18n/locales/en");

function sourceFiles() {
  return readdirSync(sourceRoot, { recursive: true, encoding: "utf8" })
    .filter(
      (file) =>
        /\.tsx?$/.test(file) &&
        !/\.test\.tsx?$/.test(file) &&
        !file.endsWith(".d.ts"),
    )
    .map((file) => ({
      fileName: file,
      text: readFileSync(path.join(sourceRoot, file), "utf8"),
    }));
}

function englishCatalogs() {
  return new Map(
    readdirSync(localeRoot)
      .filter((file) => file.endsWith(".json"))
      .map((file) => [
        file.slice(0, -".json".length),
        JSON.parse(readFileSync(path.join(localeRoot, file), "utf8")) as Record<
          string,
          string
        >,
      ]),
  );
}

describe("English message catalogs", () => {
  it("match the keys the code uses: none missing, unused or dynamic", () => {
    const problems = compareCatalogs(
      collectUsage(sourceFiles()),
      englishCatalogs(),
    );
    expect(problems).toEqual({ missing: [], unused: [], dynamic: [] });
  });

  it("each have a catalog module with the same namespace", () => {
    for (const area of englishCatalogs().keys()) {
      const module = readFileSync(
        path.join(sourceRoot, "i18n/catalogs", `${area}.ts`),
        "utf8",
      );
      expect(module).toMatch(
        new RegExp(`defineCatalog\\(\\s*"${area}",\\s*source,?\\s*\\)`),
      );
      expect(module).toContain(`"../locales/en/${area}.json"`);
    }
  });

  it("use 'record' only as a verb, never as a noun (UX-COPY-001)", () => {
    // Every verb use is listed by file:key; any other "record(s)" is a noun and fails.
    // Noun uses name the concrete object, or "item" on truly mixed lists.
    const verbUses = new Set([
      "botanicalIdentities:botanicalIdentityScreen.createOrRecordFor",
      "botanicalIdentities:botanicalIdentityScreen.recordHarvest",
      "botanicalIdentities:botanicalIdentityScreen.recordHarvestFor",
      "botanicalIdentities:identityReconciliationPanel.recordManualAcceptedNameCorrection",
      "botanicalIdentities:identityReconciliationPanel.thisUpdatesTheBotanicalidentityIn",
      "botanicalIdentities:identitySourceAction.recordHarvest",
      "collection:dashboardScreen.record",
      "collection:dashboardScreen.recordChoices",
      "components:directoryPage.createOrRecordFor",
      "crosses:crossDialog.couldNotRecordTheCross",
      "crosses:crossDialog.recordACross",
      "crosses:crossDialog.recordCross",
      "crosses:crossesCard.recordACross",
      "events:eventJournal.entriesRecordObservationsCultivationWork",
      "events:eventJournal.recordObservationsNotesAndActions",
      "events:eventJournal.recordPhenology",
      "events:eventJournal.recordWhatYouSawFlorabase",
      "events:eventJournal.workflowRecordHarvest",
      "events:globalEventsScreen.noJournalEntriesYetChoose",
      "events:globalEventsScreen.record",
      "events:globalEventsScreen.recordCollectionWorkAndKeep",
      "events:phenologyHistory.noPhenologyObservationsRecordedYet",
      "events:phenologyHistory.recordPhenology",
      "fieldCapture:fieldCaptureOutbox.offlineBanner",
      "fieldCapture:fieldCaptureOutbox.offlineRouteUnavailable",
      "fieldCapture:fieldCaptureScreen.subtitle",
      "geography:geographyOverview.noProvenanceSitesRecordedRecord",
      "harvests:conversionDialog.recordACurrentMeasurementIn",
      "harvests:harvestForm.recordHarvestCapitalized",
      "harvests:harvestScreen.noHarvestsRecordedYetRecord",
      "harvests:harvestScreen.recordDisposition",
      "harvests:harvestScreen.recordFirstHarvest",
      "harvests:harvestScreen.recordHarvest",
      "harvests:harvestScreen.recordMaterialCollectedOnOne",
      "harvests:inventoryDialog.recordDisposition",
      "harvests:storedMaterial.createOrRecordFor",
      "harvests:storedMaterial.recordDisposition",
      "identifications:reidentifyDialog.recordANewBotanicalDetermination",
      "move:moveDialog.moveThisAndRecordIt",
      "orders:orderScreen.recordAPurchaseThenAdd",
      "orders:orderScreen.recordTheTransactionFirstPhysical",
      "plants:plantFormFields.currentCollectionPositionRecordMovements",
      "plants:plantScreen.aBotanicalIdentityIsRequired",
      "plants:plantScreen.recordACross",
      "plants:plantScreen.recordHarvest",
      "plants:plantScreen.recordHarvestFrom",
      "plants:plantScreen.recordPlant",
      "plants:plantScreen.recordPlantGroup",
      "plants:plantScreen.useNewPlantOrGroup",
      "propagation:seedLotSowingWizard.recordPartialUseQuantityStays",
      "propagation:seedLotSowingWizard.recordTheSowingThenChoose",
      "record:page.title",
      "record:page.eyebrow",
      "record:page.demoReadOnly",
      "record:choice.moved.description",
      "record:steps.saveAndAnother",
      "schedule:scheduleScreen.thisTargetOrActivityUses",
      "seedLots:seedLotScreen.recordAPhysicalSeedLot",
      "settings:helpScreen.onlyRelationshipsYouRecordSown",
      "shell:commandPalette.create",
      "shell:commandPalette.jumpToAnySectionOr",
      "shell:workbenchShell.record",
      "sowings:sowingFormFields.recordOnlyTheDateParts",
      "sowings:sowingScreen.aSeedlotIsRequiredBefore",
      "sowings:sowingScreen.record",
      "sowings:sowingScreen.recordGermination",
      "sowings:sowingScreen.recordGerminationFor",
      "sowings:sowingScreen.recordSowing",
      "sowings:sowingScreen.useNewSowingToRecord",
      "suppliers:supplierScreen.addASupplierToRecord",
      "workspaces:workspaceHome.recordHarvest",
    ]);
    const offenders: string[] = [];
    for (const [area, messages] of englishCatalogs()) {
      for (const [key, value] of Object.entries(messages)) {
        const text = value.replace(/\{[a-zA-Z0-9_]+\}/g, "");
        if (/\brecords?\b/i.test(text) && !verbUses.has(`${area}:${key}`))
          offenders.push(`${area}:${key}: ${value}`);
      }
    }
    expect(offenders).toEqual([]);
    // A stale allowlist entry would silently permit a future noun use under that key.
    const catalogs = englishCatalogs();
    const stale = [...verbUses].filter((entry) => {
      const [area, key] = entry.split(":", 2);
      const value = catalogs.get(area)?.[key];
      return (
        !value || !/\brecords?\b/i.test(value.replace(/\{[a-zA-Z0-9_]+\}/g, ""))
      );
    });
    expect(stale).toEqual([]);
  });
});

describe("catalog check", () => {
  const file = {
    fileName: "plants/Example.tsx",
    text: [
      'import { getT } from "../i18n";',
      'import { plantsCatalog } from "../i18n/catalogs/plants";',
      "const t = getT(plantsCatalog);",
      'export const a = t("used");',
      'export const b = t.rich("missing", {});',
      "export const c = (key: string) => t(key as never);",
      'export const d = (on: boolean) => t(on ? "used" : "missing2");',
    ].join("\n"),
  };

  it("reports missing, unused and dynamic keys", () => {
    const problems = compareCatalogs(
      collectUsage([file]),
      new Map([["plants", { used: "Used", unused: "Unused" }]]),
    );
    expect(problems).toEqual({
      missing: ["plants.missing", "plants.missing2"],
      unused: ["plants.unused"],
      dynamic: ["plants/Example.tsx:6"],
    });
  });
});
