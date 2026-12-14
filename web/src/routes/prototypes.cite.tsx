import { createFileRoute } from '@tanstack/react-router'

import { Ink } from '../prototypes/cite/Ink'
import { Preview } from '../prototypes/cite/Preview'
import { Tab } from '../prototypes/cite/Tab'
import { Picker } from '../prototypes/Picker'
import '../prototypes/cite/cite.css'

export const Route = createFileRoute('/prototypes/cite')({ component: CitePrototype })

function CitePrototype() {
  return (
    <Picker
      variants={[
        { name: 'Ink', render: () => <Ink /> },
        { name: 'Ink Mono', render: () => <Ink mono /> },
        { name: 'Tab', render: () => <Tab /> },
        { name: 'Preview', render: () => <Preview /> },
      ]}
    />
  )
}
