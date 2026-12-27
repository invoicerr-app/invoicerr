# Catalog revisions

One file per change to `countries/data/*.json`. The catalog revision is `BASE_REVISION` (`../catalog-revision.ts`) plus
the number of files here (this README excluded), so two pull requests adding their own file never conflict.

Add a file named `<short-description>.md` holding one line about the change, for example
`fr-retire-simplified-vat.md`. Never delete or rename one: the revision would go backwards,
and a database already at the higher number would ignore the catalog. To revert a change, add a new file.
