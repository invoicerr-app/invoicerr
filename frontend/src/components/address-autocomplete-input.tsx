import * as React from "react"
import { useTranslation } from "react-i18next"

import { Input } from "@/components/ui/input"
import type { AddressSuggestion } from "@/hooks/use-address-autocomplete"
import { useAddressAutocomplete, useAddressAutocompleteCapability } from "@/hooks/use-address-autocomplete"

export interface AddressAutocompleteInputProps extends React.ComponentProps<"input"> {
  onSuggestionSelect?: (suggestion: AddressSuggestion) => void
  "data-cy"?: string
}

/**
 * A drop-in replacement for the plain address `<Input>` (#197): same controlled `value`/`onChange`,
 * same `name`/`ref` forwarding a react-hook-form `field` spread relies on, plus an optional
 * suggestion dropdown layered on top. Free typing always works - the dropdown is purely additive,
 * never a control the user must go through, and it renders nothing at all when:
 *   - `ADDRESS_AUTOCOMPLETE_URL` is unset on this instance (`useAddressAutocompleteCapability`
 *     resolves `enabled: false` - no search request is ever fired in this case, see that hook), or
 *   - fewer than 3 characters are typed, or the debounce (~300ms) hasn't settled yet, or
 *   - the configured Photon server timed out, errored, or simply found nothing.
 * In every one of those cases this is exactly a plain `<Input>` - the field never depends on the
 * service being up. Photon serves OpenStreetMap data, so the dropdown always credits it.
 */
export const AddressAutocompleteInput = React.forwardRef<HTMLInputElement, AddressAutocompleteInputProps>(
  function AddressAutocompleteInput(
    { className, value, onFocus, onBlur, onSuggestionSelect, "data-cy": dataCyValue, ...props },
    ref,
  ) {
    const { t } = useTranslation()
    const [focused, setFocused] = React.useState(false)

    const { data: capability } = useAddressAutocompleteCapability()
    const enabled = Boolean(capability?.enabled)
    const query = typeof value === "string" ? value : ""
    const { suggestions } = useAddressAutocomplete(query, enabled)

    const showDropdown = focused && suggestions.length > 0

    return (
      // The dropdown closes only once focus leaves the field AND the dropdown, so that Tab can
      // reach the attribution link.
      <div
        className="relative"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
        }}
      >
        <Input
          ref={ref}
          value={value}
          autoComplete="off"
          onFocus={(event) => {
            setFocused(true)
            onFocus?.(event)
          }}
          onBlur={onBlur}
          className={className}
          data-cy={dataCyValue}
          {...props}
        />
        {showDropdown && (
          <div
            className="absolute z-50 mt-1 w-full rounded-md border bg-popover shadow-md"
            data-cy={dataCyValue ? `${dataCyValue}-suggestions` : "address-autocomplete-suggestions"}
          >
            <div
              role="listbox"
              aria-label={t("component.address-autocomplete.suggestionsLabel")}
              className="max-h-60 overflow-auto"
            >
              {suggestions.map((suggestion, index) => (
                <button
                  // Photon returns candidates with no stable id of their own - the label is already
                  // unique within one response (two identical addresses would be the same suggestion).
                  key={suggestion.label}
                  type="button"
                  // Out of the tab order: Tab from the input goes to the attribution link.
                  tabIndex={-1}
                  role="option"
                  aria-selected={false}
                  // `onMouseDown` (not `onClick`) with `preventDefault`: a click on this button would
                  // otherwise blur the input FIRST (the browser's default mousedown focus handling),
                  // which closes this dropdown (`focused` -> false) before the click ever fires -
                  // preventing that default keeps the input focused so the selection always lands.
                  onMouseDown={(event) => {
                    event.preventDefault()
                    onSuggestionSelect?.(suggestion)
                    setFocused(false)
                  }}
                  className="block w-full px-3 py-2 text-start text-sm hover:bg-accent hover:text-accent-foreground"
                  data-cy={dataCyValue ? `${dataCyValue}-suggestion-${index}` : undefined}
                >
                  {suggestion.label}
                </button>
              ))}
            </div>
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noopener noreferrer"
              // Keeps the input focused on a mouse click, like the options above.
              onMouseDown={(event) => event.preventDefault()}
              className="block border-t px-3 py-2 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
              data-cy="address-autocomplete-attribution"
            >
              {t("component.address-autocomplete.attribution")}
            </a>
          </div>
        )}
      </div>
    )
  },
)
