import SearchSelect from "@/components/search-input"
import { currencies, retiredCurrencyCodes } from "@/lib/constants/currencies"
import { useEffect, useId } from "react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

interface CurrencySelectProps {
  value: string | null | undefined
  onChange: (value: string | string[]) => void
  "data-cy"?: string
  id?: string
  "aria-describedby"?: string
  "aria-invalid"?: boolean
}

export default function CurrencySelect({
  value,
  onChange,
  "data-cy": dataCyValue,
  ...aria
}: CurrencySelectProps) {
  const [currencySearch, setCurrencySearch] = useState("")
  const [searchedCurrencies, setSearchedCurrencies] = useState<
    {
      label: string
      value: string
    }[]
  >([])

  const { t } = useTranslation()
  const retired = value && retiredCurrencyCodes.includes(value) ? value : undefined
  const warningId = useId()
  const describedBy = [aria["aria-describedby"], retired && warningId].filter(Boolean).join(" ")

  useEffect(() => {
    if (currencies && currencySearch.length < 1) {
      setSearchedCurrencies(
        Object.entries(currencies).map(([code, { name, symbol }]) => ({
          label: `${name} (${symbol})`,
          value: code,
        })),
      )
    }
  }, [currencySearch])

  const handleSearchChange = (search: string) => {
    setCurrencySearch(search)
    if (search.length === 0) {
      setSearchedCurrencies(
        Object.entries(currencies).map(([code, { name, symbol }]) => ({
          label: `${name} (${symbol})`,
          value: code,
        })),
      )
      return
    }

    const filteredCurrencies = Object.entries(currencies)
      .filter(([code, { name, symbol, demonym }]) => {
        const label = `${name} (${symbol})`
        return (
          label.toLowerCase().includes(search.toLowerCase()) ||
          code.toLowerCase().includes(search.toLowerCase()) ||
          symbol.toLowerCase().includes(search.toLowerCase()) ||
          demonym.toLowerCase().includes(search.toLowerCase())
        )
      })
      .map(([code, { name, symbol }]) => ({
        label: `${name} (${symbol})`,
        value: code,
      }))

    setSearchedCurrencies(filteredCurrencies)
  }

  const allOptions = Object.entries(currencies).map(([code, { name, symbol }]) => ({
    label: `${name} (${symbol})`,
    value: code,
  }))

  return (
    <>
      <SearchSelect
        options={searchedCurrencies}
        allOptions={retired ? [...allOptions, { label: retired, value: retired }] : allOptions}
        value={value || undefined}
        multiple={false}
        onValueChange={onChange}
        onSearchChange={handleSearchChange}
        placeholder={t("component.currency-select.placeholder")}
        searchPlaceholder={t("component.currency-select.searchPlaceholder")}
        noResultsText={t("component.currency-select.noResults")}
        className="w-full"
        data-cy={dataCyValue}
        {...aria}
        aria-describedby={describedBy || undefined}
      />
      {retired && (
        <p id={warningId} className="text-sm text-destructive" data-cy="currency-select-retired">
          {t("component.currency-select.retired", { code: retired })}
        </p>
      )}
    </>
  )
}
