import { createContext, useContext } from "react";

export const CatalogVisibility = createContext(true);

export function useCatalogVisible() {
  return useContext(CatalogVisibility);
}
