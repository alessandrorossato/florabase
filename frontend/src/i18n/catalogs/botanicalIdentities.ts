import { defineCatalog } from "../core";
import source from "../locales/en/botanicalIdentities.json";

export const botanicalIdentitiesCatalog = defineCatalog(
  "botanicalIdentities",
  source,
);
