import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useTranslation } from "react-i18next"

import { DOCUMENT_LOCALES } from "@/lib/reference/countries"

// In-form sentinel for "no locale": the PDF keeps its plain amounts and dates. Mapped to "" on the way out.
const PLAIN = "__plain__"

const SAMPLE_AMOUNT = 1234.56
const SAMPLE_DATE = new Date(Date.UTC(2026, 11, 31))

function sampleFor(locale: string): string {
  const amount = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    SAMPLE_AMOUNT,
  )
  const date = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "UTC",
  }).format(SAMPLE_DATE)
  return `${amount} · ${date}`
}

interface DocumentLocaleSelectProps {
  value: string | null | undefined
  onChange: (value: string) => void
  "data-cy"?: string
  id?: string
  "aria-describedby"?: string
  "aria-invalid"?: boolean
}

export default function DocumentLocaleSelect({
  value,
  onChange,
  "data-cy": dataCy,
  ...aria
}: Readonly<DocumentLocaleSelectProps>) {
  const { t } = useTranslation()
  const locales = value && !DOCUMENT_LOCALES.includes(value) ? [value, ...DOCUMENT_LOCALES] : DOCUMENT_LOCALES

  return (
    <Select value={value || PLAIN} onValueChange={(next) => onChange(next === PLAIN ? "" : next)}>
      <SelectTrigger dataCy={dataCy} className="w-full" {...aria}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={PLAIN} dataCy={dataCy ? `${dataCy}-plain` : undefined}>
          {t("component.document-locale-select.plain")}
        </SelectItem>
        {locales.map((locale) => (
          <SelectItem key={locale} value={locale} dataCy={dataCy ? `${dataCy}-${locale}` : undefined}>
            {`${locale} (${sampleFor(locale)})`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
