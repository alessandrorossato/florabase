import { getT } from "../i18n";
import { shellCatalog } from "../i18n/catalogs/shell";

const t = getT(shellCatalog);
/**
 * One line on what each destination holds, shared by the workspace homes and Help so both
 * describe a section the same way. A destination without an entry simply shows no line.
 */
export const sectionDescriptions: Partial<Record<string, string>> = {
  dashboard: t("sectionDescriptions.dueWorkWhatToReview"),
  collection: t("sectionDescriptions.everyCollectionSectionWithIts"),
  activity: t("sectionDescriptions.journalHistoryAndScheduleSide"),
  explore: t("sectionDescriptions.crossCollectionViewsOfSpecies"),
  sourcing: t("sectionDescriptions.suppliersAndOrdersAndThe"),
  seeds: t("sectionDescriptions.seedLotsYouHoldFrom"),
  sowings: t("sectionDescriptions.sowingsInProgressAndTheir"),
  cuttings: t("sectionDescriptions.vegetativeLotsAndTheirRooting"),
  plants: t("sectionDescriptions.individualPlantsAndPlantGroups"),
  harvests: t("sectionDescriptions.harvestsAndTheMaterialStored"),
  locations: t("sectionDescriptions.whereMaterialIsKeptBeds"),
  events: t("sectionDescriptions.careAndObservationsRecordedIn"),
  history: t("sectionDescriptions.whatHappenedToEachRecord"),
  schedule: t("sectionDescriptions.plannedWorkAndItsCalendar"),
  identities: t("sectionDescriptions.speciesAndCultivarsWithProfiles"),
  taxonomy: t("sectionDescriptions.familiesAndGeneraRepresentedIn"),
  enrichment: t("sectionDescriptions.enrichmentStatusAndReview"),
  lineage: t("sectionDescriptions.recordedAncestryFromSeedLot"),
  media: t("sectionDescriptions.photosAndReferenceImages"),
  geography: t("sectionDescriptions.whereMaterialComesFromAnd"),
  suppliers: t("sectionDescriptions.nurseriesSeedBanksAndPeople"),
  orders: t("sectionDescriptions.ordersAndTheSeedLots"),
  acquisitions: t("sectionDescriptions.accessionNumbersAndItf2Provenance"),
  account: t("sectionDescriptions.yourPasswordAndTheDevices"),
  settings: t("sectionDescriptions.paletteAndLightOrDark"),
  "media-settings": t("sectionDescriptions.photoSizeAndExternalImages"),
  "recording-defaults": t("sectionDescriptions.defaultCurrencyAndAccession"),
  "label-settings": t("sectionDescriptions.addressQrCodesOpen"),
  labels: t("sectionDescriptions.printedLabelsAndQrCodes"),
  "import-export": t("sectionDescriptions.bringRecordsInFromCsv"),
  "data-sources": t(
    "sectionDescriptions.externalReferencesFlorabaseCanConsult",
  ),
  help: t("sectionDescriptions.keyIdeasAndAMap"),
  about: t("sectionDescriptions.versionLicenceAndThirdParty"),
};
