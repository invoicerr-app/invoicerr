import type { TFunction } from "i18next"
import { z } from "zod"

import { ArticleType } from "@/types"

// Basic stock management ("gestion de stock basique") - `number | null` on BOTH sides (never
// `.optional()`, and no `z.preprocess`/`z.coerce`): the two inputs below convert an emptied box to
// `null` themselves (see their own `onChange`), so this schema's INPUT and OUTPUT types are
// identical, which is what keeps `useForm<ArticleForm>` a single, ordinary generic instead of
// needing react-hook-form's separate input/output type parameters. `null` (never `undefined`)
// matters at submit time too: unlike `undefined` (which JSON.stringify DROPS from the request body,
// read by the backend as "field omitted, leave whatever the article already had"), an explicit
// `null` is what EditArticleDto reads as "un-track stock" / "clear the alert threshold" - see
// articles.service.ts's `update` and its own `!== undefined` comment. So leaving either input blank
// on an EDIT is how a user turns stock tracking (or the alert) back off, not a no-op.
const nullableNonNegativeInt = (error: string) => z.number().int().min(0, { error }).nullable()

/** `unitPrice`/`vatRate` are, unlike stock's `quantity`/`lowStockThreshold` above, genuinely REQUIRED
 *  on the `Article` model (`unitPrice Float @default(0)`, `vatRate Float @default(0)` -
 *  backend/prisma/schema.prisma - neither column is nullable), so an emptied box here has to become a
 *  VALIDATION ERROR, never a stored value. `NaN`, not `undefined`, is the two inputs' own "the box is
 *  empty" sentinel below: `typeof NaN === "number"`, so it stays assignable through
 *  `Control<ArticleForm>`'s strictly-typed `onChange` without widening either field's inferred type to
 *  `number | undefined` (the generic document-field renderers can use `undefined` for exactly this
 *  reason instead - their `Control` is untyped `FieldValues`). `z.number()` treats `NaN` exactly like
 *  `undefined` (the same `invalid_type` issue) - the reason this used to slip
 *  through was `z.coerce.number()`, which reads `Number("") === 0` as a perfectly valid price. */
const requiredAmount = (requiredMessage: string, rangeMessage: string) =>
  z.number({ error: requiredMessage }).min(0, { error: rangeMessage })

/** The article type options, in display order; literal keys so `scripts/i18n-check.mjs` sees them. */
export function articleTypeOptions(t: TFunction) {
  return [
    [ArticleType.HOUR, t("articles.fields.type.hour")],
    [ArticleType.DAY, t("articles.fields.type.day")],
    [ArticleType.DEPOSIT, t("articles.fields.type.deposit")],
    [ArticleType.SERVICE, t("articles.fields.type.service")],
    [ArticleType.PRODUCT, t("articles.fields.type.product")],
  ] as const
}

export const buildArticleSchema = (t: TFunction, isSalesTax: boolean) =>
  z.object({
    name: z.string().min(1, { error: t("articles.upsert.errors.nameRequired") }),
    description: z.string().optional(),
    type: z.enum(ArticleType),
    unitPrice: requiredAmount(
      t("articles.upsert.errors.priceRequired"),
      t("articles.upsert.errors.priceMin"),
    ),
    vatRate: requiredAmount(
      t(
        isSalesTax ? "articles.upsert.errors.salesTaxRateRequired" : "articles.upsert.errors.vatRateRequired",
      ),
      t(isSalesTax ? "articles.upsert.errors.salesTaxRateMin" : "articles.upsert.errors.vatRateMin"),
    ),
    quantity: nullableNonNegativeInt(t("articles.upsert.errors.nonNegative")),
    lowStockThreshold: nullableNonNegativeInt(t("articles.upsert.errors.nonNegative")),
  })

export type ArticleForm = z.infer<ReturnType<typeof buildArticleSchema>>
