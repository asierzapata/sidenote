import { useId, type ComponentProps, type ReactNode } from 'react'
import { Eyebrow } from '../../primitives/Eyebrow/Eyebrow'
import { cx } from '../../lib/cx'
import './Section.css'

type Props = Omit<ComponentProps<'section'>, 'className' | 'title'> & {
  className?: string
  /** The sentence-case caption that names the section; it labels the section for screen readers. */
  title: ReactNode
  /** A count, a status or a link at the end of the title row. */
  meta?: ReactNode
  /** The heading level the title takes in the page's outline. */
  level?: 'h2' | 'h3'
}

/** A titled group of content in a side column or a pane: a caption row, then the content. */
export function Section({ className, title, meta, level = 'h2', children, ...props }: Props) {
  const id = useId()
  const Heading = level
  return (
    <section {...props} aria-labelledby={id} className={cx('section', className)}>
      <div className="section-head">
        <Eyebrow render={<Heading />} tone="secondary" id={id}>
          {title}
        </Eyebrow>
        {meta}
      </div>
      {children}
    </section>
  )
}

/** The quiet count or link that sits at the end of a section's title row. */
export function SectionMeta({ className, ...props }: ComponentProps<'span'>) {
  return <span {...props} className={cx('section-meta', className)} />
}
