import { createFileRoute, redirect } from '@tanstack/react-router'

import { labelSearch } from '../components/LabelFilter'
import { localDay } from '../lib/format'

/** Days opens on today. */
export const Route = createFileRoute('/days/')({
  validateSearch: labelSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/days/$date', params: { date: localDay(new Date()) }, search, replace: true })
  },
})
