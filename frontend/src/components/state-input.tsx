import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

import { subdivisionsForCountry } from "@/lib/reference/countries"

interface StateInputProps {
  /** ISO 3166-1 alpha-2 code of the address's country: a country with a subdivision list
   *  (`lib/reference/subdivisions.json`) gets a picker, any other one a free-text field. */
  countryCode?: string | null
  value: string | null | undefined
  onChange: (value: string) => void
  onBlur?: () => void
  name?: string
  placeholder?: string
  "data-cy"?: string
  id?: string
  "aria-describedby"?: string
  "aria-invalid"?: boolean
}

/**
 * The state, province or region of an address. Meant to sit inside `FormControl`, which hands it the
 * `id` and `aria-*` props it forwards to the focusable element. A stored value the picker does not
 * list (free text typed before the list existed) stays selected rather than being dropped.
 */
export default function StateInput({
  countryCode,
  value,
  onChange,
  onBlur,
  name,
  placeholder,
  "data-cy": dataCy,
  ...aria
}: Readonly<StateInputProps>) {
  const subdivisions = subdivisionsForCountry(countryCode)

  if (!subdivisions) {
    return (
      <Input
        {...aria}
        name={name}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        data-cy={dataCy}
      />
    )
  }

  const unlisted = value && !subdivisions.some((entry) => entry.code === value) ? value : undefined

  return (
    <Select value={value ?? ""} onValueChange={onChange}>
      <SelectTrigger dataCy={dataCy} className="w-full" {...aria}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {unlisted && <SelectItem value={unlisted}>{unlisted}</SelectItem>}
        {subdivisions.map((entry) => (
          <SelectItem
            key={entry.code}
            value={entry.code}
            dataCy={dataCy ? `${dataCy}-${entry.code}` : undefined}
          >
            {entry.name} ({entry.code})
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
