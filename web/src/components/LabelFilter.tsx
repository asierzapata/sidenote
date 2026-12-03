// Inline tactile paper label filter strip for Home and Days.
// Lives in the URL (?label=work), so it survives reload and carries between Home and Days.

import { useLabels } from '../lib/queries'

export function LabelFilter({ label, onChange }: { label?: string; onChange: (label?: string) => void }) {
  const { data: labels } = useLabels()
  if (!labels?.length && !label) return null

  const names = labels?.map((l) => l.name) ?? []
  if (label && !names.includes(label)) names.unshift(label)

  return (
    <div className="label-strip" role="group" aria-label="Filter by label">
      <button
        type="button"
        className="filter-chip"
        data-active={!label || undefined}
        onClick={() => onChange(undefined)}
      >
        All
      </button>
      {names.map((name) => (
        <button
          key={name}
          type="button"
          className="filter-chip"
          data-active={label === name || undefined}
          onClick={() => onChange(label === name ? undefined : name)}
        >
          #{name}
        </button>
      ))}
    </div>
  )
}

/** Route search params for pages that take the label filter. */
export const labelSearch = (raw: Record<string, unknown>): { label?: string } =>
  typeof raw.label === 'string' && raw.label ? { label: raw.label } : {}
