import type { PhotoTarget } from "../photos/api";
import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
const t = getT(mediaCatalog);

export const mediaTargets: { id: PhotoTarget; label: string }[] = [
  { id: "seed_lot", label: t("targets.seedLot") },
  { id: "sowing", label: t("targets.sowing") },
  { id: "plant", label: t("targets.plant") },
  { id: "plant_group", label: t("targets.plantGroup") },
  { id: "event", label: t("targets.event") },
  { id: "harvest", label: t("targets.harvest") },
  { id: "supplier", label: t("targets.supplier") },
  { id: "vegetative_lot", label: t("targets.vegetativeLot") },
  { id: "propagation_attempt", label: t("targets.rootingAttempt") },
];
