import { createFileRoute } from '@tanstack/react-router'

import { Bubble } from '../prototypes/cite/Bubble'
import { Clippings } from '../prototypes/cite/Clippings'
import { Gutter } from '../prototypes/cite/Gutter'
import { Picker } from '../prototypes/Picker'
import '../prototypes/cite/cite.css'

export const Route = createFileRoute('/prototypes/cite')({ component: CitePrototype })

function CitePrototype() {
  return (
    <Picker
      variants={[
        { name: 'Bubble', render: () => <Bubble /> },
        { name: 'Gutter', render: () => <Gutter /> },
        { name: 'Clippings', render: () => <Clippings /> },
      ]}
    />
  )
}
