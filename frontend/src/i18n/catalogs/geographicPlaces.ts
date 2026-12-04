import { defineCatalog } from "../core";
import source from "../locales/en/geographicPlaces.json";

export const geographicPlacesCatalog = defineCatalog(
  "geographicPlaces",
  source,
);
