import { mergeProps, renderElement, type PartProps } from '@ui-sdk/react/primitive'
import './Eyebrow.css'

export type EyebrowProps = PartProps<'span'> & {
  /** Tertiary by default; `secondary` and `primary` for a label that leads a block the eye should find. */
  tone?: 'secondary' | 'primary'
}

/** The small uppercase label that names a section, field or group. Renders a span; give
 * `render={<h2 />}` when it is the section's heading. As the `render` of a ui-sdk part, pass
 * the part's own element on, or it becomes a span: `<PopoverTitle render={<Eyebrow render={<h2 />} />}>`. */
export function Eyebrow({ tone, render, ...props }: EyebrowProps) {
  return renderElement('span', mergeProps({ className: 'eyebrow', 'data-tone': tone }, props), render)
}
