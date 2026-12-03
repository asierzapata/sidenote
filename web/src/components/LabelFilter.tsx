// The label filter on Home and Days. It lives in the URL (?label=work), so it survives a
// reload and carries over between the two.

import { useLabels } from '../lib/queries'

export function LabelFilter({ label, onChange }: { label?: string; onChange: (label?: string) => void }) {
  const { data: labels } = useLabels()
  if (!labels?.length && !label) return null
  return (
    <>
      <label className="visually-hidden" htmlFor="label-filter">Show only a label</label>
      <select
        id="label-filter"
        className="filter label-filter"
        data-active={label ? true : undefined}
        value={label ?? ''}
        onChange={(e) => onChange(e.target.value || undefined)}
      >
        <option value="">All labels</option>
        {labels?.map((l) => <option key={l.id} value={l.name}>#{l.name}</option>)}
        {label && !labels?.some((l) => l.name === label) && <option value={label}>#{label}</option>}
      </select>
    </>
  )
}

/** Route search params for pages that take the label filter. */
export const labelSearch = (raw: Record<string, unknown>): { label?: string } =>
  typeof raw.label === 'string' && raw.label ? { label: raw.label } : {}
