import { zodResolver } from "@hookform/resolvers/zod"
import { useEffect, useMemo, useRef } from "react"
import { type Control, type FieldValues, useForm, type UseFormReturn } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { useIsSalesTax } from "@/hooks/use-is-sales-tax"
import { toast } from "sonner"
import { useQueryClient } from "@tanstack/react-query"

import { BetterInput } from "@/components/better-input"
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  type SteppedDialogHandle,
  type SteppedDialogStep,
  SteppedDialog,
  stepForField,
} from "@/components/ui/stepped-dialog"
import { Textarea } from "@/components/ui/textarea"
import { useCompanyCurrencySymbol } from "@/hooks/queries"
import { usePatch, usePost } from "@/hooks/use-fetch"
import { queryKeys } from "@/lib/query-keys"
import { applyZodIssues } from "@/lib/form-errors"
import { type Article, ArticleType } from "@/types"

import { type ArticleForm, articleTypeOptions, buildArticleSchema } from "./article-schema"

interface ArticleUpsertProps {
  article?: Article | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Step 1 — the article's identity: what a line item shows once picked from the catalog. The
 *  `Article` model (backend/prisma/schema.prisma) has no separate "reference" or "unit" field of its
 *  own — the pricing/supply TYPE (hour/day/deposit/service/product) already plays that role, which
 *  is why it groups with price+VAT below rather than here, matching this form's own pre-wizard
 *  layout (type sat in the same grid row as unitPrice/vatRate). `data-cy="article-form"` is the same
 *  attribute every screen-driven e2e spec already reaches for — repeated on all three steps below is
 *  not a collision, since `SteppedDialog` only ever mounts the current one. */
function IdentityStep({ control }: { control: Control<ArticleForm> }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4" data-cy="article-form">
      <FormField
        name="name"
        control={control}
        render={({ field }) => (
          <FormItem>
            <FormLabel required>{t("articles.fields.name.label")}</FormLabel>
            <FormControl>
              <Input {...field} placeholder={t("articles.fields.name.placeholder") as string} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        name="description"
        control={control}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("articles.fields.description.label")}</FormLabel>
            <FormControl>
              <Textarea
                {...field}
                rows={3}
                placeholder={t("articles.fields.description.placeholder") as string}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </div>
  )
}

/** Step 2 — price, VAT and the pricing/supply type together, since the three jointly determine what
 *  a line ends up costing. */
function PricingStep({
  control,
  currencySymbol,
}: {
  control: Control<ArticleForm>
  currencySymbol?: string
}) {
  const { t } = useTranslation()
  const isSalesTax = useIsSalesTax()
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4" data-cy="article-form">
      <FormField
        name="type"
        control={control}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("articles.fields.type.label")}</FormLabel>
            <Select value={field.value} onValueChange={(val) => field.onChange(val as any)}>
              <FormControl>
                <SelectTrigger
                  className="w-full"
                  size="sm"
                  aria-label={t("articles.fields.type.label") as string}
                  dataCy="article-type-trigger"
                >
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent dataCy="article-type-content">
                {articleTypeOptions(t).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        name="unitPrice"
        control={control}
        render={({ field }) => (
          <FormItem>
            <FormLabel required>{t("articles.fields.unitPrice.label")}</FormLabel>
            <FormControl>
              <BetterInput
                name={field.name}
                onBlur={field.onBlur}
                ref={field.ref}
                // Never a bare `{...field}` — see `requiredAmount`'s own comment on why an emptied
                // box turns into `NaN` here, not the raw string a `{...field}` binding would leave in
                // react-hook-form's state (which `z.coerce.number()` used to read as a silent 0).
                value={Number.isNaN(field.value) ? "" : field.value}
                onChange={(e) => field.onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
                type="number"
                step="0.01"
                min="0"
                postAdornment={currencySymbol}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        name="vatRate"
        control={control}
        render={({ field }) => (
          <FormItem>
            <FormLabel required>
              {t(isSalesTax ? "articles.fields.salesTaxRate.label" : "articles.fields.vatRate.label")}
            </FormLabel>
            <FormControl>
              <BetterInput
                name={field.name}
                onBlur={field.onBlur}
                ref={field.ref}
                value={Number.isNaN(field.value) ? "" : field.value}
                onChange={(e) => field.onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
                type="number"
                step="0.01"
                min="0"
                postAdornment="%"
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </div>
  )
}

/** Step 3 — basic stock management ("gestion de stock basique"), both fields optional and blank by
 *  default: an article starts "not stock-tracked", the same rule Article.quantity's own schema
 *  comment (backend) documents. No "category" field exists on the model — this step stays the two
 *  stock facts it already was pre-wizard. */
function StockStep({ control }: { control: Control<ArticleForm> }) {
  const { t } = useTranslation()
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4" data-cy="article-form">
      <FormField
        name="quantity"
        control={control}
        render={({ field }) => (
          <FormItem>
            <FormLabel description={t("articles.fields.quantity.helpText")}>
              {t("articles.fields.quantity.label")}
            </FormLabel>
            <FormControl>
              <BetterInput
                name={field.name}
                onBlur={field.onBlur}
                ref={field.ref}
                value={field.value ?? ""}
                // Converts an emptied box to `null` right here — see `nullableNonNegativeInt`'s own
                // comment on why that keeps this schema's input/output types identical.
                onChange={(e) => field.onChange(e.target.value === "" ? null : Number(e.target.value))}
                type="number"
                step="1"
                min="0"
                placeholder={t("articles.fields.quantity.placeholder") as string}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        name="lowStockThreshold"
        control={control}
        render={({ field }) => (
          <FormItem>
            <FormLabel description={t("articles.fields.lowStockThreshold.helpText")}>
              {t("articles.fields.lowStockThreshold.label")}
            </FormLabel>
            <FormControl>
              <BetterInput
                name={field.name}
                onBlur={field.onBlur}
                ref={field.ref}
                value={field.value ?? ""}
                onChange={(e) => field.onChange(e.target.value === "" ? null : Number(e.target.value))}
                type="number"
                step="1"
                min="0"
                placeholder={t("articles.fields.lowStockThreshold.placeholder") as string}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </div>
  )
}

/**
 * A 3-step wizard (`components/ui/stepped-dialog.tsx`, owner decision 2026-09-16: every "big" dialog
 * moves to this shape) — Identity → Price & VAT → Stock, no separate recap step since the last one
 * (two optional fields) is already short. Create and edit share it; on edit every step opens already
 * clickable (`initialMaxReached`) since the record's own values are already valid — no reason to
 * force a re-walk through steps the user isn't touching.
 */
export function ArticleUpsert({ article, open, onOpenChange }: ArticleUpsertProps) {
  const { t } = useTranslation()
  const isSalesTax = useIsSalesTax()
  const articleSchema = useMemo(() => buildArticleSchema(t, isSalesTax), [t, isSalesTax])
  const isEdit = !!article
  const queryClient = useQueryClient()
  const currencySymbol = useCompanyCurrencySymbol()

  const { trigger: createTrigger, loading: creating } = usePost("/api/articles")
  const { trigger: updateTrigger, loading: updating } = usePatch(`/api/articles/${article?.id || ""}`)
  // Imperative handle onto `SteppedDialog` — see that component's own `SteppedDialogHandle` header:
  // used ONLY by `onSubmit`'s own `safeParse` fallback below, to jump to whichever step actually
  // shows the first field a stale, unrevalidated step let through.
  const dialogRef = useRef<SteppedDialogHandle>(null)

  const form = useForm<ArticleForm>({
    resolver: zodResolver(articleSchema),
    defaultValues: {
      name: "",
      description: "",
      type: ArticleType.SERVICE,
      unitPrice: 0,
      vatRate: 0,
      // null, not 0 or undefined — see `optionalNonNegativeInt`'s own comment: an article starts
      // "not stock-tracked" (no alert), never "tracked with zero stock".
      quantity: null,
      lowStockThreshold: null,
    },
  })

  useEffect(() => {
    if (article) {
      form.reset({
        name: article.name || "",
        description: article.description || "",
        type: article.type || ArticleType.SERVICE,
        unitPrice: article.unitPrice ?? 0,
        vatRate: article.vatRate ?? 0,
        quantity: article.quantity ?? null,
        lowStockThreshold: article.lowStockThreshold ?? null,
      })
    } else {
      form.reset({
        name: "",
        description: "",
        type: ArticleType.SERVICE,
        unitPrice: 0,
        vatRate: 0,
        quantity: null,
        lowStockThreshold: null,
      })
    }
  }, [article, open, form])

  const steps: SteppedDialogStep[] = [
    {
      id: "identity",
      label: t("articles.upsert.steps.identity"),
      fields: ["name", "description"],
      render: () => <IdentityStep control={form.control} />,
    },
    {
      id: "pricing",
      label: t(isSalesTax ? "articles.upsert.steps.pricingSalesTax" : "articles.upsert.steps.pricing"),
      fields: ["type", "unitPrice", "vatRate"],
      render: () => <PricingStep control={form.control} currencySymbol={currencySymbol} />,
    },
    {
      id: "stock",
      label: t("articles.upsert.steps.stock"),
      fields: ["quantity", "lowStockThreshold"],
      render: () => <StockStep control={form.control} />,
    },
  ]

  const onSubmit = async (raw: ArticleForm) => {
    // `SteppedDialog` hands back `form.getValues()` (whatever's currently in the DOM inputs) and only
    // ever validates the CURRENT step's own fields before calling this — `stepperJumpTo` lets an edit
    // (every chip clickable from the start, `initialMaxReached`) land on any step already reached
    // WITHOUT revalidating it, so a field cleared on a step the user then jumps away from — never
    // revisiting it before hitting the final "Save" — reaches this handler unvalidated. Re-parsing
    // through the same schema here is the actual last line of defense before the request leaves.
    //
    // `articleSchema.parse()` used to sit OUTSIDE this try/catch: a `ZodError` thrown from an `async`
    // function invoked by `onClick` (`SteppedDialog.handleContinue`, never itself `await`ed by its
    // caller) became an unhandled promise rejection — no toast, no field error, the dialog just sat
    // there with the button back to normal, exactly as invisible as the mismatched-type 500
    // `parse()`'s coercion was originally added to catch. `safeParse` turns that failure into DATA
    // instead of a throw: every issue is attached to its own field via `form.setError` so
    // `FormMessage` renders it, and (below) the wizard jumps to whichever step actually shows the
    // first one, so that message is never left sitting behind a step the user isn't even looking at.
    const parsed = articleSchema.safeParse(raw)
    if (!parsed.success) {
      const firstErrorField = applyZodIssues(form, parsed.error.issues)
      // Attaching the error to the field alone isn't enough — the step currently on screen (Stock,
      // in the exact scenario this guards) may not be the one that RENDERS it, so `FormMessage`
      // would sit invisible until the user happened to click back. Jump to whichever step actually
      // declares the first invalid field instead, the same way clicking that step's own header chip
      // would.
      if (firstErrorField) {
        const stepIndex = stepForField(steps, firstErrorField)
        if (stepIndex !== undefined) dialogRef.current?.goToStep(stepIndex)
      }
      toast.error(t("articles.upsert.messages.validationError"))
      return
    }
    const data = parsed.data
    try {
      // usePost/usePatch swallow request failures internally and resolve to
      // `null` instead of throwing, so the result must be checked explicitly
      // — awaiting alone does not tell us whether the request succeeded.
      if (isEdit) {
        const result = await updateTrigger({ ...data })
        if (!result) throw new Error("Update failed")
        toast.success(t("articles.upsert.messages.updateSuccess"))
      } else {
        const result = await createTrigger(data)
        if (!result) throw new Error("Create failed")
        toast.success(t("articles.upsert.messages.addSuccess"))
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.articles.list() })
      onOpenChange(false)
    } catch (err) {
      console.error(err)
      toast.error(isEdit ? t("articles.upsert.messages.updateError") : t("articles.upsert.messages.addError"))
    }
  }

  return (
    <SteppedDialog
      ref={dialogRef}
      steps={steps}
      form={form as unknown as UseFormReturn<FieldValues>}
      onSubmit={(values) => onSubmit(values as ArticleForm)}
      submitLabel={isEdit ? t("articles.actions.save") : t("articles.actions.add")}
      open={open}
      onOpenChange={onOpenChange}
      title={t(`articles.upsert.title.${isEdit ? "edit" : "create"}`)}
      submitting={creating || updating}
      dataCy="article-dialog"
      submitDataCy="article-submit"
      initialMaxReached={isEdit ? steps.length - 1 : 0}
    />
  )
}
