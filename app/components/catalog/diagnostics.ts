// Catalog-source labels ("temporary catalog", "live supplier catalog") are a developer aid.
// They read as unfinished to customers, so they stay hidden unless
// NEXT_PUBLIC_SHOW_CATALOG_SOURCE=1 is set, and never show in a production build.
export const showCatalogDiagnostics =
  process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_SHOW_CATALOG_SOURCE === "1";
