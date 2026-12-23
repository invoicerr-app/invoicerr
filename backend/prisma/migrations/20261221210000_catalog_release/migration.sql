-- Revision of the country catalogs last written to this database, so that an older process never
-- overwrites the rows of a newer one.
CREATE TABLE "CatalogRelease" (
    "id" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,

    CONSTRAINT "CatalogRelease_pkey" PRIMARY KEY ("id")
);
