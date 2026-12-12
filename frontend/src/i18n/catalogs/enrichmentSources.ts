import { defineCatalog } from "../core";
import source from "../locales/en/enrichmentSources.json";

export const enrichmentSourcesCatalog = defineCatalog(
  "enrichmentSources",
  source,
);
